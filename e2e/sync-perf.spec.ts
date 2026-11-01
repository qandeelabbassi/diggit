import type { Worker } from '@playwright/test';
import { startFakeReddit, SESSION_COOKIE, type FakeReddit, type SavedChild } from './fake-reddit-server';
import { expect, openApp, test as base } from './fixtures';

const TOTAL = 1_000;

/** Calls a service worker test hook with JSON-serialisable arguments. */
function hook<T = unknown>(sw: Worker, name: string, ...args: unknown[]): Promise<T> {
  return sw.evaluate(
    ([hookName, hookArgs]) =>
      (globalThis as unknown as { diggitTestHooks: Record<string, (...a: unknown[]) => Promise<unknown>> })
        .diggitTestHooks[hookName as string]!(...(hookArgs as unknown[])),
    [name, args] as const,
  ) as Promise<T>;
}

const test = base.extend<{ reddit: FakeReddit; snapshot: SavedChild[] }>({
  // eslint-disable-next-line no-empty-pattern
  reddit: async ({}, use) => {
    const server = await startFakeReddit({ count: TOTAL });
    await use(server);
    await server.close();
  },
  snapshot: async ({ reddit }, use) => {
    const snapshot = reddit.saved();
    await use(snapshot);
    // SYNC-07: nothing but allowed GETs reached the server, and its list is unchanged.
    reddit.assertReadOnly(snapshot);
    const requests = reddit.requests();
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) expect(request.cookiePresent, `${request.path} carried the cookie`).toBe(true);
  },
});

interface Trace {
  long: { start: number; duration: number }[];
  frames: number[];
  domRows: number;
  scrolled: number;
}

/**
 * UI-SPEC "real 1,000-item import" backstop, made a required measurement: the app is open on an
 * empty library while 1,000 fake Reddit saves import (so live reconciliation, the first-run to list
 * switch and the status line are all inside the window), then the finished list is scrolled. A
 * non-buffered long-task observer runs for the whole window; the longtask API only reports tasks
 * over 50 ms, so any entry is a failure.
 */
test('1,000-item import then scroll: no long task over 50 ms and the count reads 1,000', async ({
  sw,
  context,
  reddit,
  snapshot,
}, testInfo) => {
  test.setTimeout(180_000);
  expect(snapshot).toHaveLength(TOTAL);

  await context.addCookies([
    {
      name: SESSION_COOKIE,
      value: 'e2e-session',
      domain: reddit.host,
      path: '/',
      expires: Math.floor(Date.now() / 1000) + 86_400,
    },
  ]);
  await hook(sw, 'setRedditOrigin', reddit.origin);
  // Pacing lowered so the whole import runs inside a few seconds instead of minutes.
  await hook(sw, 'setPacing', 0);

  const page = await openApp(sw, context);
  await expect(page.getByRole('button', { name: 'Connect a platform' })).toBeVisible();
  // Let the first paint settle so startup work is not counted.
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

  // A NON-buffered observer for the import and the scroll that follows it.
  await page.evaluate(() => {
    const long: { start: number; duration: number }[] = [];
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) long.push({ start: entry.startTime, duration: entry.duration });
    });
    observer.observe({ type: 'longtask' });
    (window as unknown as { __long: typeof long; __observer: PerformanceObserver }).__long = long;
    (window as unknown as { __observer: PerformanceObserver }).__observer = observer;
  });

  // Calibration: a deliberate 120 ms block must be reported, so an empty result below is evidence, not a dead observer.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        setTimeout(() => {
          const start = performance.now();
          while (performance.now() - start < 120);
          resolve();
        }, 0),
      ),
  );
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __long: unknown[] }).__long.length), { timeout: 5_000 })
    .toBeGreaterThan(0);
  await page.evaluate(() => {
    (window as unknown as { __long: unknown[] }).__long.length = 0;
  });

  expect(((await hook(sw, 'connect', 'reddit')) as { ok: boolean }).ok).toBe(true);
  await expect.poll(() => hook<number>(sw, 'itemCount', 'reddit'), { timeout: 60_000 }).toBe(TOTAL);
  await expect
    .poll(async () => (await hook<{ lastFullImport?: unknown; job?: unknown }>(sw, 'syncState', 'reddit')).lastFullImport !== undefined, {
      timeout: 30_000,
    })
    .toBe(true);

  // The finished import: the status line counts every item.
  await expect(page.getByText('1,000 saved items, newest first')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('item-row').first()).toBeVisible();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

  // Scroll the whole list with the observer still running.
  const trace = await page.evaluate(
    () =>
      new Promise<Trace>((resolve) => {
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
            const holder = window as unknown as {
              __long: Trace['long'];
              __observer: PerformanceObserver;
            };
            holder.__observer.disconnect();
            resolve({
              long: holder.__long,
              frames,
              domRows: document.querySelectorAll('[role="option"]').length,
              scrolled: window.scrollY,
            });
          }, 300);
        };
        requestAnimationFrame(tick);
      }),
  );

  const sorted = [...trace.frames].sort((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)]!;
  const summary = { longTasks: trace.long, frameCount: trace.frames.length, p95FrameMs: p95, domRows: trace.domRows, scrolledPx: trace.scrolled };
  await testInfo.attach('sync-scroll-trace.json', { body: JSON.stringify(summary, null, 2), contentType: 'application/json' });
  console.log(`sync-perf trace: ${JSON.stringify(summary)}`);

  // 1,000 rows of 128px: the scroll really travelled a long way and the list stayed virtualised.
  expect(trace.scrolled).toBeGreaterThan(40_000);
  expect(trace.domRows).toBeLessThan(40);
  expect(trace.long).toEqual([]);
  expect(p95).toBeLessThan(20);

  // The count is still right after the scroll (nothing was lost or duplicated by live reconciliation).
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.getByText('1,000 saved items, newest first')).toBeVisible();
  expect(new Set(await hook<string[]>(sw, 'itemIds', 'reddit')).size).toBe(TOTAL);
});
