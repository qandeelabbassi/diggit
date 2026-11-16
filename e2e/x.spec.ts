import type { BrowserContext, Page, Worker } from '@playwright/test';
import { startFakeX, X_COOKIE, type FakeX } from './fake-x-server';
import { expect, openApp, test as base } from './fixtures';

/** Calls a service worker test hook with JSON-serialisable arguments. */
function call<T = unknown>(sw: Worker, name: string, ...args: unknown[]): Promise<T> {
  return sw.evaluate(
    ([hookName, hookArgs]) =>
      (globalThis as unknown as { diggitTestHooks: Record<string, (...a: unknown[]) => Promise<unknown>> }).diggitTestHooks[
        hookName as string
      ]!(...(hookArgs as unknown[])),
    [name, args] as const,
  ) as Promise<T>;
}

/**
 * Mirrors X_PAGING in src/sync/registry.ts ('scroll-last' pairs with true, 'newest-only' with false). The
 * cases that need the visible-window walk skip when it is false, and one case runs only then.
 */
const EXPECT_X_PAGING = true;

const test = base.extend<{ x: FakeX }>({
  // eslint-disable-next-line no-empty-pattern
  x: async ({}, use) => {
    const server = await startFakeX();
    // The default list is 3 pages of 20 tweets closed by an empty page: 60 bookmarks.
    server.setLayout({ pages: 3, emptyTail: true });
    await use(server);
    // Diggit issues no request of its own: the server only ever sees the page's own GETs.
    server.assertReadOnly();
    await server.close();
  },
});

async function setCookie(context: BrowserContext, x: FakeX): Promise<void> {
  await context.addCookies([
    { name: X_COOKIE, value: 'e2e', domain: x.host, path: '/', expires: Math.floor(Date.now() / 1000) + 86_400 },
  ]);
}

/** Points the X connector at the fake server with instant pacing. */
async function prepare(sw: Worker, context: BrowserContext, x: FakeX): Promise<void> {
  await setCookie(context, x);
  await call(sw, 'setPlatformOrigin', 'x', x.origin);
  await call(sw, 'setPacing', 0);
}

async function openRow(page: Page) {
  await page.getByRole('button', { name: /^Platforms/ }).click();
  const row = page.getByTestId('platform-x');
  await expect(row).toBeVisible();
  return row;
}

test('connect X from the sheet: a bookmarked tweet is found in search', async ({ sw, context, x }) => {
  test.setTimeout(120_000);
  await prepare(sw, context, x);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await expect(row).toContainText('Not connected');

  await row.getByRole('button', { name: 'Connect X' }).click();
  await expect(page.getByText('X connected. Importing your bookmarks.')).toBeVisible();
  await expect(row).toContainText(/Synced just now · \d+ items/, { timeout: 90_000 });

  await page.keyboard.press('Escape');
  await page.getByLabel('Search saved items').fill('number 7 about topic');
  const result = page.getByTestId('item-row').first();
  await expect(result).toBeVisible();
  await expect(result).toContainText('Saved fake tweet number 7');
  await expect(result).toContainText('X');
});

test('the X row shows the @handle read from the profile link', async ({ sw, context, x }) => {
  test.setTimeout(120_000);
  await prepare(sw, context, x);
  const page = await openApp(sw, context);
  const row = await openRow(page);

  await row.getByRole('button', { name: 'Connect X' }).click();
  await expect(row).toContainText(/Synced just now · \d+ items/, { timeout: 90_000 });
  // The default fake renders only the side-nav profile link, whose href is /diggit_fake.
  await expect(row).toContainText('@diggit_fake');
  await expect(row).not.toContainText('X account');
});

test('the X row keeps the fixed X account label when the page offers no handle', async ({ sw, context, x }) => {
  test.setTimeout(120_000);
  x.accountNav('none');
  await prepare(sw, context, x);
  const page = await openApp(sw, context);
  const row = await openRow(page);

  await row.getByRole('button', { name: 'Connect X' }).click();
  await expect(row).toContainText(/Synced just now · \d+ items/, { timeout: 90_000 });
  await expect(row).toContainText('X account');
});

// --- helpers for the tier, closed-window and failure cases ---------------------------------------

interface XState {
  connected: boolean;
  firstImportDone: boolean;
  lastSyncedAt?: number;
  lastFullImport?: { at: number; outcome: string };
  error?: { kind: string };
  consecutiveFailures?: number;
  session?: { mode: string; tabId: number };
  partialImport?: { at: number; lists: string[]; reason?: string };
  job?: unknown;
  lease?: unknown;
}

const stateOf = (sw: Worker) => call<XState | undefined>(sw, 'syncState', 'x');
const bookmarkRequests = (x: FakeX) => x.requests().filter((r) => /\/Bookmarks$/.test(r.path)).length;

/** Tabs open on the fake X origin, read through the service worker. */
function tabsOn(sw: Worker, origin: string): Promise<number> {
  return sw.evaluate(async (prefix) => {
    const tabs = await (globalThis as unknown as { chrome: { tabs: { query(q: object): Promise<{ url?: string }[]> } } }).chrome.tabs.query({});
    return tabs.filter((tab) => (tab.url ?? '').startsWith(prefix)).length;
  }, origin);
}

/** Starts counting windows created from now on; read the total with `windowsCreated`. */
async function watchWindows(sw: Worker): Promise<void> {
  await sw.evaluate(() => {
    const g = globalThis as unknown as { __created?: number; chrome: { windows: { onCreated: { addListener(f: () => void): void } } } };
    if (g.__created === undefined) {
      g.__created = 0;
      g.chrome.windows.onCreated.addListener(() => {
        g.__created = (g.__created ?? 0) + 1;
      });
    }
    g.__created = 0;
  });
}
const windowsCreated = (sw: Worker) => sw.evaluate(() => (globalThis as unknown as { __created?: number }).__created ?? 0);

/** Closes the window that holds the capture tab (the user closing the import window). */
function closeCaptureWindow(sw: Worker, origin: string): Promise<void> {
  return sw.evaluate(async (prefix) => {
    const api = (globalThis as unknown as {
      chrome: { tabs: { query(q: object): Promise<{ url?: string; windowId: number }[]> }; windows: { remove(id: number): Promise<void> } };
    }).chrome;
    const tab = (await api.tabs.query({})).find((t) => (t.url ?? '').startsWith(prefix));
    if (tab) await api.windows.remove(tab.windowId);
  }, origin);
}

/** An automatic run through the alarm seam: age the last sync, then fire the resume alarm. */
async function automaticRun(sw: Worker): Promise<void> {
  await call(sw, 'ageSync', 'x', 26 * 60_000);
  await call(sw, 'fireAlarm', 'diggit-resume');
}

/** Waits until a run has finished: no lease, no capture session, no tab on the fake origin. */
async function settled(sw: Worker, x: FakeX): Promise<void> {
  await expect
    .poll(
      async () => {
        const s = await stateOf(sw);
        return !s?.lease && !s?.session && (await tabsOn(sw, x.origin)) === 0;
      },
      { timeout: 60_000 },
    )
    .toBe(true);
}

async function connectAndSettle(sw: Worker, page: Page, x: FakeX) {
  const row = await openRow(page);
  await row.getByRole('button', { name: 'Connect X' }).click();
  await expect(row).toContainText(/Synced just now · \d+ items/, { timeout: 90_000 });
  await settled(sw, x);
  return row;
}

test('first import walks the whole list in a visible window and imports all 60', async ({ sw, context, x }) => {
  test.skip(!EXPECT_X_PAGING, 'needs the visible-window walk (X_PAGING scroll-last)');
  test.setTimeout(120_000);
  await prepare(sw, context, x);
  const page = await openApp(sw, context);
  await watchWindows(sw);
  const row = await connectAndSettle(sw, page, x);
  await expect(row).toContainText('60 items');
  expect(await call(sw, 'itemCount', 'x')).toBe(60);
  const state = await stateOf(sw);
  expect(state?.firstImportDone).toBe(true);
  expect(state?.lastFullImport?.outcome).toBe('reachedEnd');
  // A user-started first import is the one case that opens a window.
  expect(await windowsCreated(sw)).toBeGreaterThanOrEqual(1);
});

test('an automatic run reads one response in an inactive tab, never claims the list ended and opens no window', async ({
  sw,
  context,
  x,
}) => {
  test.skip(!EXPECT_X_PAGING, 'needs the visible-window walk (X_PAGING scroll-last)');
  test.setTimeout(150_000);
  await prepare(sw, context, x);
  const page = await openApp(sw, context);
  await connectAndSettle(sw, page, x);
  const before = await stateOf(sw);
  const requestsBefore = bookmarkRequests(x);
  await watchWindows(sw);

  x.addNewOnTop(3);
  await automaticRun(sw);
  await expect.poll(() => call(sw, 'itemCount', 'x'), { timeout: 60_000 }).toBe(63);
  await settled(sw, x);

  // Exactly one Bookmarks request for the run: no scrolling.
  expect(bookmarkRequests(x) - requestsBefore).toBe(1);
  const after = await stateOf(sw);
  expect(after?.lastFullImport).toEqual(before?.lastFullImport);
  expect(after?.firstImportDone).toBe(true);
  expect(await windowsCreated(sw)).toBe(0);
  expect(await tabsOn(sw, x.origin)).toBe(0);
});

test('logged out of X shows Log in to X on the X row only', async ({ sw, context, x }) => {
  test.setTimeout(90_000);
  // No fake X cookie: the page redirects to the login flow.
  await call(sw, 'setPlatformOrigin', 'x', x.origin);
  await call(sw, 'setPacing', 0);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await row.getByRole('button', { name: 'Connect X' }).click();
  await expect(row.getByRole('button', { name: 'Log in to X' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('platform-reddit').getByRole('button', { name: /^Log in to/ })).toHaveCount(0);
  await expect(page.getByTestId('platform-youtube').getByRole('button', { name: /^Log in to/ })).toHaveCount(0);
});

test('a 429 shows the back-off state on the X row', async ({ sw, context, x }) => {
  test.setTimeout(90_000);
  await prepare(sw, context, x);
  x.rateLimit(true);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await row.getByRole('button', { name: 'Connect X' }).click();
  await expect(row).toContainText('X asked Diggit to slow down. Retrying at', { timeout: 60_000 });
  expect((await stateOf(sw))?.error?.kind).toBe('rate_limited');
});

test('no Bookmarks request on automatic runs: not synced, and the X row alone says Diggit needs an update', async ({
  sw,
  context,
  x,
}) => {
  test.setTimeout(180_000);
  await prepare(sw, context, x);
  const page = await openApp(sw, context);
  const row = await connectAndSettle(sw, page, x);
  const synced = (await stateOf(sw))?.lastSyncedAt;
  await sw.evaluate(() =>
    (globalThis as unknown as { chrome: { storage: { local: { set(v: object): Promise<void> } } } }).chrome.storage.local.set({
      'e2e.captureStallMs': 1500,
    }),
  );
  x.noBookmarksRequest(true);

  for (let run = 0; run < 3; run += 1) await call(sw, 'runSync', 'x');
  const after = await stateOf(sw);
  expect(after?.lastSyncedAt).toBe(synced);
  expect(after?.error?.kind).toBe('schema_changed');
  await expect(row).toContainText('Diggit needs an update for X');
  await expect(row).not.toContainText(/Synced just now/);
  // The same format failure under the same extension version is one event (04-01), so this kind shows
  // the update state rather than the three-strike pause; the pause itself is proven by the logged-out case.
  await expect(page.getByTestId('platform-reddit')).not.toContainText('needs an update');
  await expect(page.getByTestId('platform-youtube')).not.toContainText('needs an update');
});

test('three automatic runs that find X logged out show Paused after repeated errors on the X row only', async ({
  sw,
  context,
  x,
}) => {
  test.setTimeout(180_000);
  await prepare(sw, context, x);
  const page = await openApp(sw, context);
  const row = await connectAndSettle(sw, page, x);
  await sw.evaluate(() =>
    (globalThis as unknown as { chrome: { storage: { local: { set(v: object): Promise<void> } } } }).chrome.storage.local.set({
      'e2e.captureStallMs': 1500,
    }),
  );
  await context.clearCookies();

  for (let run = 0; run < 3; run += 1) await call(sw, 'runSync', 'x');
  expect((await stateOf(sw))?.consecutiveFailures).toBe(3);
  await expect(row).toContainText('Paused after repeated errors');
  await expect(page.getByTestId('platform-reddit')).not.toContainText('Paused after repeated errors');
  await expect(page.getByTestId('platform-youtube')).not.toContainText('Paused after repeated errors');
});

test('closing the import window mid-walk leaves the window-closed note; automatic runs keep it and open no window', async ({
  sw,
  context,
  x,
}) => {
  test.skip(!EXPECT_X_PAGING, 'needs the visible-window walk (X_PAGING scroll-last)');
  test.setTimeout(150_000);
  await prepare(sw, context, x);
  await call(sw, 'setPacing', 4000);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await row.getByRole('button', { name: 'Connect X' }).click();
  await expect(row).toContainText('Diggit opened a small window on x.com.', { timeout: 60_000 });
  await expect(row).toContainText('until the import finishes');
  await expect.poll(() => tabsOn(sw, x.origin), { timeout: 30_000 }).toBe(1);
  // Close only after the first page is stored, so the note counts what was imported.
  await expect.poll(() => call(sw, 'itemCount', 'x'), { timeout: 60_000 }).toBeGreaterThan(0);

  await closeCaptureWindow(sw, x.origin);
  await expect(row).toContainText('the window was closed. Sync now to continue', { timeout: 60_000 });
  await expect(row).not.toContainText(/error|slow down|Log in|Paused|blocking|format/i);
  expect((await stateOf(sw))?.error).toBeUndefined();
  await settled(sw, x);

  await watchWindows(sw);
  for (let run = 0; run < 2; run += 1) {
    const requestsBefore = bookmarkRequests(x);
    const syncedBefore = (await stateOf(sw))?.lastSyncedAt ?? 0;
    await automaticRun(sw);
    await expect.poll(async () => ((await stateOf(sw))?.lastSyncedAt ?? 0) > syncedBefore, { timeout: 60_000 }).toBe(true);
    await settled(sw, x);
    expect(bookmarkRequests(x) - requestsBefore).toBeLessThanOrEqual(1);
  }
  expect(await windowsCreated(sw)).toBe(0);
  // Automatic runs never clear the note and never claim the import is complete.
  await expect(row).toContainText('the window was closed. Sync now to continue');
  const after = await stateOf(sw);
  expect(after?.partialImport?.reason).toBe('window_closed');
  expect(after?.firstImportDone).toBe(false);
});

test('while the first import runs the page names X, never Reddit', async ({ sw, context, x }) => {
  test.skip(!EXPECT_X_PAGING, 'needs the visible-window walk (X_PAGING scroll-last)');
  test.setTimeout(120_000);
  await prepare(sw, context, x);
  await call(sw, 'setPacing', 4000);
  const page = await openApp(sw, context);
  await expect(page.getByText('Nothing saved here yet')).toBeVisible();
  const row = await openRow(page);
  await row.getByRole('button', { name: 'Connect X' }).click();
  await page.keyboard.press('Escape');

  const search = page.getByLabel('Search saved items');
  await expect(search).toHaveAttribute('placeholder', 'Importing from X…', { timeout: 30_000 });
  await expect(page.getByRole('status').filter({ hasText: ' · Still importing from X' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/importing[^.]*Reddit/i)).toHaveCount(0);
});

test('disconnecting X during a walk closes its capture window', async ({ sw, context, x }) => {
  test.skip(!EXPECT_X_PAGING, 'needs the visible-window walk (X_PAGING scroll-last)');
  test.setTimeout(120_000);
  await prepare(sw, context, x);
  await call(sw, 'setPacing', 4000);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await row.getByRole('button', { name: 'Connect X' }).click();
  await expect(row).toContainText('Diggit opened a small window on x.com', { timeout: 60_000 });
  await expect.poll(() => tabsOn(sw, x.origin), { timeout: 30_000 }).toBe(1);

  await row.getByRole('button', { name: 'Disconnect X' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect X', exact: true }).click();
  await expect(row).toContainText('Not connected', { timeout: 30_000 });
  await expect.poll(() => tabsOn(sw, x.origin), { timeout: 30_000 }).toBe(0);
});

test('Sync now reads past the first 20 bookmarks by scrolling the last post into view', async ({ sw, context, x }) => {
  test.skip(!EXPECT_X_PAGING, 'needs the visible-window walk (X_PAGING scroll-last)');
  test.setTimeout(150_000);
  // 3 pages of 20 tweets in 400px rows: one viewport step can never reach the page's load threshold.
  await prepare(sw, context, x);
  const page = await openApp(sw, context);
  await connectAndSettle(sw, page, x);
  await expect.poll(() => call(sw, 'itemCount', 'x'), { timeout: 60_000 }).toBe(60);
  expect(bookmarkRequests(x)).toBeGreaterThanOrEqual(3);
  x.assertReadOnly();
});

test('a stall after the first batch shows a partial import, not a network error', async ({ sw, context, x }) => {
  test.skip(!EXPECT_X_PAGING, 'needs the visible-window walk (X_PAGING scroll-last)');
  test.setTimeout(150_000);
  await prepare(sw, context, x);
  // A short capture stall, and a page that stops requesting after its first batch and never shows an end.
  await sw.evaluate(() =>
    (globalThis as unknown as { chrome: { storage: { local: { set(v: object): Promise<void> } } } }).chrome.storage.local.set({
      'e2e.captureStallMs': 3000,
    }),
  );
  x.stopPagingAfter(1);
  const page = await openApp(sw, context);
  const row = await connectAndSettle(sw, page, x);

  expect(await call(sw, 'itemCount', 'x')).toBe(20);
  await expect(row).toContainText("didn't load more");
  await expect(row).not.toContainText("couldn't reach");
  const state = await stateOf(sw);
  expect(state?.error).toBeUndefined();
  expect(state?.consecutiveFailures ?? 0).toBe(0);
  expect(state?.firstImportDone).toBe(false);
  expect(state?.lastFullImport).toBeUndefined();
});

test('bookmarks under /i/history are captured', async ({ sw, context, x }) => {
  test.skip(!EXPECT_X_PAGING, 'needs the visible-window walk (X_PAGING scroll-last)');
  test.setTimeout(150_000);
  x.historyRedirect(true);
  await prepare(sw, context, x);
  const page = await openApp(sw, context);
  await connectAndSettle(sw, page, x);
  await expect.poll(() => call(sw, 'itemCount', 'x'), { timeout: 60_000 }).toBe(60);
  expect(bookmarkRequests(x)).toBeGreaterThanOrEqual(3);
  expect(x.requests().some((r) => r.path === '/i/history/bookmarks')).toBe(true);
  x.assertReadOnly();
});

test('interrupted at 50: an automatic run adds 5 and keeps the note, Sync now skips the known 50 fast and resumes at 51, then stops at the first known item', async ({
  sw,
  context,
  x,
}) => {
  test.skip(!EXPECT_X_PAGING, 'needs the visible-window walk (X_PAGING scroll-last)');
  test.setTimeout(240_000);
  // 100 bookmarks, 10 per page, closed by an empty page; the page-5 request is never answered, so the first import stops at 50.
  x.setLayout({ pages: 10, perPage: 10, emptyTail: true });
  x.holdFrom(5);
  await prepare(sw, context, x);
  await call(sw, 'setPacing', 4000);
  const page = await openApp(sw, context);
  const row = await openRow(page);

  // First import: interrupted at 50 when the user closes the window.
  await row.getByRole('button', { name: 'Connect X' }).click();
  await expect.poll(() => call(sw, 'itemCount', 'x'), { timeout: 90_000 }).toBe(50);
  await closeCaptureWindow(sw, x.origin);
  await expect(row).toContainText('Imported 50 items; the window was closed. Sync now to continue', { timeout: 60_000 });
  x.release();
  await settled(sw, x);

  // 5 saved since: an automatic run imports them in one request, opens no window and keeps the note.
  x.addNewOnTop(5);
  await watchWindows(sw);
  const beforeAutomatic = bookmarkRequests(x);
  await automaticRun(sw);
  await expect.poll(() => call(sw, 'itemCount', 'x'), { timeout: 60_000 }).toBe(55);
  await settled(sw, x);
  expect(bookmarkRequests(x) - beforeAutomatic).toBe(1);
  expect(await windowsCreated(sw)).toBe(0);
  await expect(row).toContainText('the window was closed. Sync now to continue');
  expect((await stateOf(sw))?.firstImportDone).toBe(false);

  // Sync now: the known pages go by quickly, normal pacing returns at the first page with a new item, the walk reaches the end.
  const resumeStart = x.requests().length;
  await row.getByRole('button', { name: 'Sync now' }).click();
  await expect.poll(() => call(sw, 'itemCount', 'x'), { timeout: 150_000 }).toBe(105);
  await settled(sw, x);
  const at = x
    .requests()
    .slice(resumeStart)
    .filter((request) => /\/Bookmarks$/.test(request.path))
    .map((request) => request.at);
  // Requests 1 to 5 follow a fully known page; request 5 holds the first unseen items (51 to 55 of the first walk).
  const gaps = at.slice(1).map((t, i) => t - at[i]!);
  expect(gaps.slice(0, 5).every((gap) => gap < 2500), `gaps between Bookmarks requests: ${JSON.stringify(gaps)}`).toBe(true);
  expect(gaps[5]!, `gaps between Bookmarks requests: ${JSON.stringify(gaps)}`).toBeGreaterThanOrEqual(3500);
  const finished = await stateOf(sw);
  expect(finished?.firstImportDone).toBe(true);
  expect(finished?.partialImport).toBeUndefined();
  await expect(row).not.toContainText('the window was closed');

  // From now on a Sync now stops at the first known item: one Bookmarks request for 2 new saves.
  x.addNewOnTop(2);
  const stopStart = x.requests().length;
  await row.getByRole('button', { name: 'Sync now' }).click();
  await expect.poll(() => call(sw, 'itemCount', 'x'), { timeout: 60_000 }).toBe(107);
  await settled(sw, x);
  expect(
    x
      .requests()
      .slice(stopStart)
      .filter((request) => /\/Bookmarks$/.test(request.path)),
  ).toHaveLength(1);
  x.assertReadOnly();
});

test('newest-only: Sync now reads the newest page in an inactive tab and opens no window', async ({ sw, context, x }) => {
  test.skip(EXPECT_X_PAGING, 'only when X_PAGING is newest-only');
  test.setTimeout(150_000);
  await prepare(sw, context, x);
  const page = await openApp(sw, context);
  await watchWindows(sw);
  const row = await connectAndSettle(sw, page, x);
  const afterConnect = bookmarkRequests(x);
  await row.getByRole('button', { name: 'Sync now' }).click();
  await expect.poll(() => bookmarkRequests(x) - afterConnect, { timeout: 60_000 }).toBe(1);
  await settled(sw, x);
  expect(bookmarkRequests(x) - afterConnect).toBe(1);
  expect(await windowsCreated(sw)).toBe(0);
  await expect(row).toContainText("Diggit reads your newest bookmarks each time it syncs. X doesn't let it load older ones yet.");
});
