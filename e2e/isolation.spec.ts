import type { BrowserContext, Page, Worker } from '@playwright/test';
import { startFakeReddit, SESSION_COOKIE, type FakeReddit, type SavedChild } from './fake-reddit-server';
import { startFakeX, X_COOKIE, type FakeX } from './fake-x-server';
import { startFakeYouTube, YT_COOKIE, type FakeYouTube } from './fake-youtube-server';
import { expect, openApp, test as base } from './fixtures';

/**
 * ROADMAP SC4 (SYNC-04): one platform failing leaves the others syncing and searchable. Three fake servers
 * stand in for Reddit, YouTube and X (127.0.0.1, distinct cookie names, because cookies ignore ports). No
 * real platform is ever contacted.
 */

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

interface Fakes {
  reddit: FakeReddit;
  youtube: FakeYouTube;
  x: FakeX;
  redditSnapshot: SavedChild[];
}

const test = base.extend<{ fakes: Fakes }>({
  // eslint-disable-next-line no-empty-pattern
  fakes: async ({}, use) => {
    const reddit = await startFakeReddit({ count: 250 });
    const youtube = await startFakeYouTube();
    const x = await startFakeX();
    // The default X list is 3 pages of 20 tweets closed by an empty page: 60 bookmarks.
    x.setLayout({ pages: 3, emptyTail: true });
    const fakes: Fakes = { reddit, youtube, x, redditSnapshot: reddit.saved() };
    await use(fakes);
    // SYNC-07 / T-04-22: whatever the case did, only allowed reads reached any of the three platforms. The
    // snapshot is the list as the spec last left it (`saveOnReddit`), so Diggit changing it would still fail.
    reddit.assertReadOnly(fakes.redditSnapshot);
    youtube.assertReadOnly();
    x.assertReadOnly();
    await Promise.all([reddit.close(), youtube.close(), x.close()]);
  },
});

/** Saves a new item on the fake Reddit (the user's own action) and refreshes the unchanged-list snapshot. */
function saveOnReddit(fakes: Fakes): { name: string; word: string } {
  const [name] = fakes.reddit.add(1);
  fakes.redditSnapshot = fakes.reddit.saved();
  return { name: name!, word: fakes.reddit.uniqueWords().get(name!)! };
}

const COOKIE_EXPIRES = () => Math.floor(Date.now() / 1000) + 86_400;

/** Logs the profile in on all three fakes and points every connector at its fake with the given pacing. */
async function prepare(sw: Worker, context: BrowserContext, { reddit, youtube, x }: Fakes, pacingMs: number): Promise<void> {
  await context.addCookies([
    { name: SESSION_COOKIE, value: 'e2e-session', domain: reddit.host, path: '/', expires: COOKIE_EXPIRES() },
    { name: YT_COOKIE, value: 'e2e', domain: youtube.host, path: '/', expires: COOKIE_EXPIRES() },
    { name: X_COOKIE, value: 'e2e', domain: x.host, path: '/', expires: COOKIE_EXPIRES() },
  ]);
  await call(sw, 'setRedditOrigin', reddit.origin);
  await call(sw, 'setPlatformOrigin', 'youtube', youtube.origin);
  await call(sw, 'setPlatformOrigin', 'x', x.origin);
  await call(sw, 'setPacing', pacingMs);
}

async function openSheet(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Platforms/ }).click();
  await expect(page.getByTestId('platform-x')).toBeVisible();
}

const rowOf = (page: Page, platform: 'reddit' | 'youtube' | 'x') => page.getByTestId(`platform-${platform}`);

interface SyncRow {
  lastSyncedAt?: number;
  error?: { kind: string };
  consecutiveFailures?: number;
  lease?: unknown;
  session?: unknown;
  job?: unknown;
  firstImportDone?: boolean;
}
const stateOf = (sw: Worker, platform: string) => call<SyncRow | undefined>(sw, 'syncState', platform);
const itemCount = (sw: Worker, platform: string) => call<number>(sw, 'itemCount', platform);
const bookmarkRequests = (x: FakeX) => x.requests().filter((r) => /\/Bookmarks$/.test(r.path)).length;

/** Tabs open on an origin, read through the service worker. */
function tabsOn(sw: Worker, origin: string): Promise<number> {
  return sw.evaluate(async (prefix) => {
    const tabs = await (globalThis as unknown as { chrome: { tabs: { query(q: object): Promise<{ url?: string }[]> } } }).chrome.tabs.query({});
    return tabs.filter((tab) => (tab.url ?? '').startsWith(prefix)).length;
  }, origin);
}

/** An automatic run of every platform through the alarm seam: age each last sync, then fire the resume alarm. */
async function alarmTick(sw: Worker): Promise<void> {
  for (const platform of ['reddit', 'youtube', 'x']) await call(sw, 'ageSync', platform, 26 * 60_000);
  await call(sw, 'fireAlarm', 'diggit-resume');
}

/** Waits until no platform holds a lease or a capture session, and no tab is left on the fake X origin. */
async function idle(sw: Worker, x: FakeX): Promise<void> {
  await expect
    .poll(
      async () => {
        for (const platform of ['reddit', 'youtube', 'x']) {
          const row = await stateOf(sw, platform);
          if (row?.lease || row?.session) return false;
        }
        return (await tabsOn(sw, x.origin)) === 0;
      },
      { timeout: 60_000 },
    )
    .toBe(true);
}

async function search(page: Page, query: string): Promise<void> {
  await page.getByLabel('Search saved items').fill(query);
}

/** A result row for a query contains the text (found, not necessarily first); used for new and earlier items. */
async function expectFound(page: Page, query: string, text: string): Promise<void> {
  await search(page, query);
  await expect(page.getByTestId('item-row').filter({ hasText: text }).first()).toBeVisible({ timeout: 30_000 });
}

test('X logged out: Reddit and YouTube keep syncing, three strikes pause only X, Try again resumes it', async ({ sw, context, fakes }) => {
  test.setTimeout(240_000);
  const { reddit, youtube, x } = fakes;
  await prepare(sw, context, fakes, 0);
  const page = await openApp(sw, context);
  await openSheet(page);

  // All three connect and finish their first import.
  await rowOf(page, 'reddit').getByRole('button', { name: 'Connect Reddit' }).click();
  await rowOf(page, 'youtube').getByRole('button', { name: 'Connect YouTube' }).click();
  await rowOf(page, 'x').getByRole('button', { name: 'Connect X' }).click();
  for (const platform of ['reddit', 'youtube', 'x'] as const) {
    await expect(rowOf(page, platform)).toContainText(/Synced just now · \d+ items/, { timeout: 90_000 });
  }
  await idle(sw, x);
  const redditWord = [...reddit.uniqueWords()][20]![1];
  await page.keyboard.press('Escape');
  await expectFound(page, redditWord, 'Reddit');
  await expectFound(page, 'retainers', 'How to price agency retainers');
  await expectFound(page, 'Saved fake tweet number 7', 'Saved fake tweet number 7');

  // X logs out (only its own cookie goes). New saves appear on Reddit and YouTube.
  await context.clearCookies({ name: X_COOKIE });
  const xRequestsAtLogout = x.requests().length;
  const syncedBefore = (await stateOf(sw, 'x'))?.lastSyncedAt ?? 0;

  for (let tick = 1; tick <= 3; tick += 1) {
    const redditFresh = saveOnReddit(fakes).word;
    const [freshTitle] = youtube.addNewOnTop(1);
    const youtubeWord = freshTitle!.split(' ')[3]!;
    const redditBefore = await itemCount(sw, 'reddit');
    const youtubeBefore = await itemCount(sw, 'youtube');

    await alarmTick(sw);
    // X records the failure; the others import their new save.
    await expect.poll(async () => (await stateOf(sw, 'x'))?.consecutiveFailures ?? 0, { timeout: 60_000 }).toBe(tick);
    await expect.poll(() => itemCount(sw, 'reddit'), { timeout: 60_000 }).toBe(redditBefore + 1);
    await expect.poll(() => itemCount(sw, 'youtube'), { timeout: 60_000 }).toBe(youtubeBefore + 1);
    await idle(sw, x);

    await expectFound(page, redditFresh, redditFresh);
    await expectFound(page, youtubeWord, freshTitle!);
    // Everything X had imported before it was logged out is still found.
    await expectFound(page, 'Saved fake tweet number 7', 'Saved fake tweet number 7');

    await openSheet(page);
    if (tick === 1) {
      await expect(rowOf(page, 'x').getByRole('button', { name: 'Log in to X' })).toBeVisible();
      await expect(rowOf(page, 'x')).not.toContainText('Paused after repeated errors');
    }
    await expect(rowOf(page, 'reddit')).toContainText('Synced');
    await expect(rowOf(page, 'youtube')).toContainText('Synced');
    await expect(rowOf(page, 'reddit')).not.toContainText(/Log in|Paused/);
    await expect(rowOf(page, 'youtube')).not.toContainText(/Log in|Paused/);
    await page.keyboard.press('Escape');
  }

  // After the third automatic failure only X is paused, and Try again is the way out.
  await openSheet(page);
  const xRow = rowOf(page, 'x');
  await expect(xRow).toContainText('Paused after repeated errors');
  await expect(xRow.getByRole('button', { name: 'Try again for X' })).toBeVisible();
  await expect(rowOf(page, 'reddit')).not.toContainText('Paused after repeated errors');
  await expect(rowOf(page, 'youtube')).not.toContainText('Paused after repeated errors');
  expect((await stateOf(sw, 'x'))?.consecutiveFailures).toBe(3);
  // No automatic run succeeded for X (the helper ages the last sync, so it can only have moved back).
  expect((await stateOf(sw, 'x'))?.lastSyncedAt ?? 0).toBeLessThanOrEqual(syncedBefore);

  // The three automatic runs did reach X's page (and were sent to its login); a fourth tick makes no request to
  // X at all, Bookmarks included (paused), while the others keep syncing.
  const xRequestsPaused = x.requests().length;
  const xBookmarksPaused = bookmarkRequests(x);
  expect(xRequestsPaused).toBeGreaterThan(xRequestsAtLogout);
  const lateWord = saveOnReddit(fakes).word;
  const redditBeforeFourth = await itemCount(sw, 'reddit');
  await alarmTick(sw);
  await expect.poll(() => itemCount(sw, 'reddit'), { timeout: 60_000 }).toBe(redditBeforeFourth + 1);
  await idle(sw, x);
  expect(bookmarkRequests(x)).toBe(xBookmarksPaused);
  expect(x.requests().length).toBe(xRequestsPaused);
  await page.keyboard.press('Escape');
  await expectFound(page, lateWord, lateWord);

  // X is logged back in; Try again resumes X and clears the pause.
  await context.addCookies([{ name: X_COOKIE, value: 'e2e', domain: x.host, path: '/', expires: COOKIE_EXPIRES() }]);
  await openSheet(page);
  await xRow.getByRole('button', { name: 'Try again for X' }).click();
  await expect(xRow).toContainText(/Synced just now · \d+ items/, { timeout: 90_000 });
  await expect(xRow).not.toContainText('Paused after repeated errors');
  await idle(sw, x);
  const resumed = await stateOf(sw, 'x');
  expect(resumed?.consecutiveFailures ?? 0).toBe(0);
  expect(resumed?.error).toBeUndefined();
  expect(resumed?.lastSyncedAt ?? 0).toBeGreaterThan(syncedBefore);
  // The Reddit and YouTube rows were never touched by any of it.
  await expect(rowOf(page, 'reddit')).toContainText('Synced');
  await expect(rowOf(page, 'youtube')).toContainText('Synced');
});

test('Reddit, YouTube and X importing at once: the sheet stays responsive and the status names every running platform', async ({
  sw,
  context,
  fakes,
}) => {
  test.setTimeout(240_000);
  const { x } = fakes;
  // The e2e pacing override holds each first import open for several seconds. The demo library is off (a fresh profile).
  await prepare(sw, context, fakes, 5000);
  const page = await openApp(sw, context);
  await expect(page.getByText('Nothing saved here yet')).toBeVisible();
  await openSheet(page);

  await rowOf(page, 'reddit').getByRole('button', { name: 'Connect Reddit' }).click();
  await rowOf(page, 'youtube').getByRole('button', { name: 'Connect YouTube' }).click();
  await rowOf(page, 'x').getByRole('button', { name: 'Connect X' }).click();
  await page.keyboard.press('Escape');

  // While all three first imports run, the status names every running platform through the list format. (The
  // placeholder form only shows while the library is still empty, which Reddit's first page ends at once.)
  const names = 'Reddit, X, and YouTube';
  await expect(page.getByRole('status').filter({ hasText: ` · Still importing from ${names}` })).toBeVisible({ timeout: 60_000 });

  // The sheet opens and closes while the imports run (it responds), and still shows the rows.
  for (let i = 0; i < 2; i += 1) {
    await openSheet(page);
    await expect(rowOf(page, 'reddit')).toBeVisible();
    await expect(rowOf(page, 'youtube')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('platform-x')).toHaveCount(0);
  }
  // The search field still takes typing mid-import.
  await search(page, 'retainers');
  await expect(page.getByLabel('Search saved items')).toHaveValue('retainers');
  await search(page, '');

  // Everything finishes: no platform was starved or broken by the others.
  await call(sw, 'setPacing', 0);
  await expect.poll(() => itemCount(sw, 'reddit'), { timeout: 120_000 }).toBe(250);
  await expect.poll(() => itemCount(sw, 'x'), { timeout: 120_000 }).toBe(60);
  await expect.poll(() => itemCount(sw, 'youtube'), { timeout: 120_000 }).toBeGreaterThan(0);
  await idle(sw, x);
});
