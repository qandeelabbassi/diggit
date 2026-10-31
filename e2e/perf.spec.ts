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
