import type { Page } from '@playwright/test';
import { expect, loadLibrary, openApp, test } from './fixtures';

interface RowDate {
  pos: number;
  id: string;
  sortDate: number;
}

/**
 * The rendered rows in list order with their stored sortDate, read from IndexedDB behind the app's
 * back (a row only shows a relative label, which is too coarse to prove the order).
 */
function renderedDates(page: Page): Promise<RowDate[]> {
  return page.evaluate(async () => {
    const rows = [...document.querySelectorAll('[role="option"]')]
      .map((element) => ({
        pos: Number(element.getAttribute('aria-posinset')),
        id: decodeURIComponent((element.getAttribute('href') ?? '').split('#/sample/')[1] ?? ''),
      }))
      .sort((a, b) => a.pos - b.pos);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('diggit');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => resolve(open.result);
    });
    const dates = await Promise.all(
      rows.map(
        (row) =>
          new Promise<number>((resolve, reject) => {
            const get = db.transaction('items').objectStore('items').get(row.id);
            get.onsuccess = () => resolve((get.result as { sortDate: number }).sortDate);
            get.onerror = () => reject(get.error);
          }),
      ),
    );
    db.close();
    return rows.map((row, index) => ({ ...row, sortDate: dates[index]! }));
  });
}

function expectNewestFirst(rows: RowDate[]): void {
  expect(rows.length).toBeGreaterThan(0);
  for (let i = 1; i < rows.length; i++) {
    expect(rows[i]!.sortDate, `row ${rows[i]!.pos} is not older than row ${rows[i - 1]!.pos}`).toBeLessThanOrEqual(
      rows[i - 1]!.sortDate,
    );
    expect(rows[i]!.pos).toBeGreaterThan(rows[i - 1]!.pos);
  }
}

test('perf: 10k newest-first scroll', async ({ sw, context }, testInfo) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'large');
  // Seeding is finished and the list is on screen: let two frames settle before observing.
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(page.getByTestId('item-row').first()).toBeVisible();

  const before = await renderedDates(page);
  expect(before[0]!.pos).toBe(1);
  expectNewestFirst(before);

  // A NON-buffered observer, started after seeding settled, so the seed's own long task is not counted.
  const trace = await page.evaluate(
    () =>
      new Promise<{ long: { start: number; duration: number }[]; frames: number[]; domRows: number; scrolled: number }>(
        (resolve) => {
          const long: { start: number; duration: number }[] = [];
          const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) long.push({ start: entry.startTime, duration: entry.duration });
          });
          observer.observe({ type: 'longtask' });
          const frames: number[] = [];
          let last = performance.now();
          let step = 0;
          const tick = (now: number) => {
            frames.push(now - last);
            last = now;
            if (step++ < 600) {
              window.scrollBy(0, 90);
              requestAnimationFrame(tick);
              return;
            }
            setTimeout(() => {
              observer.disconnect();
              resolve({
                long,
                frames,
                domRows: document.querySelectorAll('[role="option"]').length,
                scrolled: window.scrollY,
              });
            }, 300);
          };
          requestAnimationFrame(tick);
        },
      ),
  );

  const sorted = [...trace.frames].sort((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)]!;
  const summary = { longTasks: trace.long, frameCount: trace.frames.length, p95FrameMs: p95, domRows: trace.domRows, scrolledPx: trace.scrolled };
  await testInfo.attach('scroll-trace.json', { body: JSON.stringify(summary, null, 2), contentType: 'application/json' });
  console.log(`scroll trace: ${JSON.stringify(summary)}`);

  expect(trace.scrolled).toBeGreaterThan(40_000);
  expect(trace.long).toEqual([]);
  expect(trace.domRows).toBeLessThan(40);
  expect(p95).toBeLessThan(20);

  const after = await renderedDates(page);
  expect(after[0]!.pos).toBeGreaterThan(100);
  expectNewestFirst(after);
});

// ---------------------------------------------------------------------------------------------------------------------
// SRCH-04 at 10k in the real pipeline (page -> offscreen -> search Worker -> page), and spike S5.
// ---------------------------------------------------------------------------------------------------------------------

interface SwHooks {
  diggitTestHooks: {
    searchStatus(): Promise<{ indexed: number; vectors: number }>;
    embedDebug(d: unknown): Promise<{ queryTimings: Array<{ ms: number; backfilling: boolean }>; backend: string | null }>;
  };
}
interface PageHooks {
  diggitPageHooks: { seedVectors(count: number): Promise<number> };
}

const QUERY_WORDS = [
  'agency pricing', 'retainer budget', 'invoice client', 'proposal scope', 'deadline roadmap', 'sprint backlog',
  'launch feature', 'rollback deploy', 'pipeline cluster', 'database index', 'schema migration', 'cache latency',
  'queue worker', 'memory cursor', 'socket packet', 'gateway router', 'token session', 'webhook endpoint',
  'vendor supplier', 'margin revenue',
];

const quantile = (values: number[], q: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
};

test('perf: 10k keyword render p50 and merged arrival through the real pipeline', async ({ sw, context }, testInfo) => {
  test.setTimeout(180_000);
  const page = await openApp(sw, context);
  await loadLibrary(page, 'large');
  await expect
    .poll(async () => (await sw.evaluate(() => (globalThis as unknown as SwHooks).diggitTestHooks.searchStatus())).indexed, {
      timeout: 120_000,
    })
    .toBeGreaterThanOrEqual(10_000);
  // Pseudo-random vectors for all 10,000 items, queries get a synthetic vector: the meaning leg's scan, fusion and
  // hops are real, only the model inference is not (that is measured by the S5 case below).
  expect(await page.evaluate(() => (globalThis as unknown as PageHooks).diggitPageHooks.seedVectors(10_000))).toBe(10_000);

  const result = await page.evaluate(async (queries) => {
    const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const signature = () =>
      [...document.querySelectorAll('[role="option"]')]
        .slice(0, 5)
        .map((row) => row.getAttribute('href'))
        .join('|');
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const type = (text: string) => {
      setter.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const keyword: number[] = [];
    const merged: number[] = [];
    for (const query of queries) {
      type('');
      await new Promise((resolve) => setTimeout(resolve, 150));
      const before = signature();
      const t0 = performance.now();
      type(query);
      // The first frame in which the list shows a different set of rows: the keyword results are on screen.
      for (let i = 0; i < 400 && signature() === before; i++) await frame();
      keyword.push(performance.now() - t0);
      // The merged reply reaches the page (a mark made when it arrives).
      let at: number | undefined;
      for (let i = 0; i < 600 && at === undefined; i++) {
        const mark = performance.getEntriesByName('diggit:merged').find((e) => (e as PerformanceMark).detail === query && e.startTime >= t0);
        if (mark) at = mark.startTime - t0;
        else await new Promise((resolve) => setTimeout(resolve, 5));
      }
      merged.push(at ?? Number.NaN);
    }
    return { keyword, merged };
  }, QUERY_WORDS);

  const merged = result.merged.filter((v) => Number.isFinite(v));
  const summary = {
    queries: QUERY_WORDS.length,
    keywordP50: quantile(result.keyword, 0.5),
    keywordP95: quantile(result.keyword, 0.95),
    mergedP50: quantile(merged, 0.5),
    mergedP95: quantile(merged, 0.95),
    mergedSamples: merged.length,
  };
  console.log(
    `10k pipeline: keyword p50 ${summary.keywordP50.toFixed(0)} ms p95 ${summary.keywordP95.toFixed(0)} ms | ` +
      `merged p50 ${summary.mergedP50.toFixed(0)} ms p95 ${summary.mergedP95.toFixed(0)} ms (n=${merged.length}, synthetic query vector)`,
  );
  await testInfo.attach('pipeline.json', { body: JSON.stringify(summary, null, 2), contentType: 'application/json' });
  expect(merged.length).toBeGreaterThanOrEqual(QUERY_WORDS.length - 2);
  expect(summary.keywordP50).toBeLessThanOrEqual(100); // SRCH-04
});

test('perf: query embedding and long tasks while a WASM backfill runs (spike S5)', async ({ sw, context }, testInfo) => {
  test.setTimeout(240_000);
  const page = await openApp(sw, context);
  await loadLibrary(page, 'large');
  const debug = (keep: boolean) =>
    sw.evaluate(
      (payload) => (globalThis as unknown as SwHooks).diggitTestHooks.embedDebug(payload),
      { texts: ['warm up'], device: 'wasm', keep },
    );
  expect((await debug(false)).backend).toBe('wasm');
  await expect
    .poll(async () => (await sw.evaluate(() => (globalThis as unknown as SwHooks).diggitTestHooks.searchStatus())).vectors, {
      timeout: 90_000,
    })
    .toBeGreaterThan(0);

  // Long tasks (over 50 ms) on the page while the user types and the status line ticks with the build.
  await page.evaluate(() => {
    const w = window as unknown as { __long: number[] };
    w.__long = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) w.__long.push(entry.duration);
    }).observe({ type: 'longtask' });
  });
  const search = page.getByLabel('Search saved items');
  for (let i = 0; i < 20; i++) {
    await search.fill(`${QUERY_WORDS[i % QUERY_WORDS.length]!} ${i}`);
    await page.waitForTimeout(700);
  }
  const long = await page.evaluate(() => (window as unknown as { __long: number[] }).__long);
  const timings = (await debug(true)).queryTimings.filter((t) => t.backfilling).map((t) => t.ms);
  const vectors = (await sw.evaluate(() => (globalThis as unknown as SwHooks).diggitTestHooks.searchStatus())).vectors;
  const p95 = quantile(timings, 0.95);
  console.log(
    `S5 query-embed p50 ${quantile(timings, 0.5).toFixed(0)} ms p95 ${p95.toFixed(0)} ms max ${quantile(timings, 1).toFixed(0)} ms ` +
      `(n=${timings.length}, backfill at ${vectors} / 10000 vectors) | page long tasks over 50 ms while typing: ${JSON.stringify(long)}`,
  );
  await testInfo.attach('s5.json', { body: JSON.stringify({ timings, long, vectors }, null, 2), contentType: 'application/json' });
  // The measurement only counts if the queries overlapped the backfill.
  expect(timings.length).toBeGreaterThanOrEqual(10);
  expect(vectors).toBeLessThan(10_000);
  // S5 remedy threshold. Over 150 ms would need a second, query-only embed Worker; the measured values do not.
  expect(p95).toBeLessThanOrEqual(150);
  expect(long, 'no long task over 50 ms while typing during a build').toEqual([]);
});
