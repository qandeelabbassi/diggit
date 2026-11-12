import type { BrowserContext, Page, Worker } from '@playwright/test';
import { startFakeYouTube, YT_COOKIE, type FakeYouTube } from './fake-youtube-server';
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

const test = base.extend<{ youtube: FakeYouTube }>({
  // eslint-disable-next-line no-empty-pattern
  youtube: async ({}, use) => {
    const server = await startFakeYouTube();
    await use(server);
    // SYNC-07: whatever the case did, only GETs and the allow-listed continuation POST reached the server.
    server.assertReadOnly();
    await server.close();
  },
});

async function setCookie(context: BrowserContext, youtube: FakeYouTube): Promise<void> {
  await context.addCookies([
    { name: YT_COOKIE, value: 'e2e', domain: youtube.host, path: '/', expires: Math.floor(Date.now() / 1000) + 86_400 },
  ]);
}

/** Points the YouTube connector at the fake server with instant pacing. */
async function prepare(sw: Worker, context: BrowserContext, youtube: FakeYouTube): Promise<void> {
  await setCookie(context, youtube);
  await call(sw, 'setPlatformOrigin', 'youtube', youtube.origin);
  await call(sw, 'setPacing', 0);
}

async function openRow(page: Page) {
  await page.getByRole('button', { name: /^Platforms/ }).click();
  const row = page.getByTestId('platform-youtube');
  await expect(row).toBeVisible();
  return row;
}

async function search(page: Page, query: string) {
  await page.getByLabel('Search saved items').fill(query);
}

test('connect YouTube from the sheet: a Watch Later video is found in search', async ({ sw, context, youtube }) => {
  test.setTimeout(90_000);
  await prepare(sw, context, youtube);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await expect(row).toContainText('Not connected');

  await row.getByRole('button', { name: 'Connect YouTube' }).click();
  await expect(page.getByText('YouTube connected. Importing your Watch Later and Liked videos.')).toBeVisible();
  await expect(row).toContainText(/Synced just now · \d+ items/, { timeout: 60_000 });

  await page.keyboard.press('Escape');
  await search(page, 'retainers');
  const result = page.getByTestId('item-row').first();
  await expect(result).toBeVisible();
  await expect(result).toContainText('How to price agency retainers');
  await expect(result).toContainText('YouTube');
  expect(await result.getAttribute('href')).toBe('https://www.youtube.com/watch?v=SynWL000001');
});

/**
 * Whether the continuation is expected to work against the live site. 04-11 flips this to false together with
 * YOUTUBE_CONTINUATION ('off') if live spike S1 shows YouTube refuses a continuation from the page; the full
 * import case then expects the first pages only and no POST.
 */
const EXPECT_FULL_CONTINUATION = true;

const FIRST_PAGE_IDS = ['youtube:SynLL000001', 'youtube:SynSh000003', 'youtube:SynWL000001', 'youtube:SynWL000002'];
const PAGE_TWO_IDS = ['youtube:SynWL000004', 'youtube:SynWL000005'];
const ALL_IDS = [...FIRST_PAGE_IDS, ...PAGE_TWO_IDS].sort();

/** Reads one stored item with a raw IndexedDB lookup from an extension page. */
function readItem(page: Page, id: string): Promise<{ lists?: string[]; title?: string } | undefined> {
  return page.evaluate(
    (itemId) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('diggit');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction('items').objectStore('items').get(itemId);
          get.onerror = () => reject(get.error);
          get.onsuccess = () => {
            open.result.close();
            resolve(get.result);
          };
        };
      }),
    id,
  );
}

const posts = (youtube: FakeYouTube) => youtube.requests().filter((r) => r.method === 'POST');

/** Connects from the sheet and waits for the row to settle on a synced sentence. */
async function connectAndSettle(page: Page, itemCount: number) {
  const row = await openRow(page);
  await row.getByRole('button', { name: 'Connect YouTube' }).click();
  await expect(row).toContainText(`Synced just now · ${itemCount} items`, { timeout: 60_000 });
  return row;
}

test('both lists import through the one continuation POST, and a shared video is one row', async ({ sw, context, youtube }) => {
  test.setTimeout(90_000);
  await prepare(sw, context, youtube);
  const page = await openApp(sw, context);
  const expectedIds = EXPECT_FULL_CONTINUATION ? ALL_IDS : [...FIRST_PAGE_IDS].sort();
  const row = await connectAndSettle(page, expectedIds.length);

  // The row names the account and the lists actually seen; a video in both lists is one search row.
  await expect(row).toContainText('Synthetic Viewer');
  await expect(row).toContainText('Lists: Watch Later, Liked');

  expect([...(await call<string[]>(sw, 'itemIds', 'youtube'))].sort()).toEqual(expectedIds);
  // The video saved in both lists is stored once, tagged with both.
  expect((await readItem(page, 'youtube:SynSh000003'))?.lists).toEqual(['watch_later', 'liked']);

  await page.keyboard.press('Escape');
  await search(page, 'Sourdough');
  await expect(page.getByTestId('item-row')).toHaveCount(1);
  await expect(page.getByTestId('item-row').first()).toContainText('Sourdough starter basics');

  if (EXPECT_FULL_CONTINUATION) {
    await search(page, 'Zero downtime');
    await expect(page.getByTestId('item-row').first()).toContainText('Zero downtime database migrations');
    // Watch Later has a second page; Liked has one. The only POST is the allow-listed browse call.
    expect(posts(youtube)).toHaveLength(1);
    expect(posts(youtube)[0]).toMatchObject({ path: '/youtubei/v1/browse', authScheme: 'SAPISIDHASH' });
    expect([...(posts(youtube)[0]!.bodyKeys ?? [])].sort()).toEqual(['context', 'continuation']);
  } else {
    expect(posts(youtube)).toHaveLength(0);
  }
  for (const request of youtube.requests()) expect(request.cookiePresent, `${request.path} carried the cookie`).toBe(true);
});

test('a refused continuation imports the first part, stays Synced, never pauses and recovers', async ({ sw, context, youtube }) => {
  test.setTimeout(120_000);
  youtube.continuation('reject');
  await prepare(sw, context, youtube);
  const page = await openApp(sw, context);
  const row = await connectAndSettle(page, FIRST_PAGE_IDS.length);

  // The first-page videos of both lists are searchable; the page-2-only video is not.
  expect([...(await call<string[]>(sw, 'itemIds', 'youtube'))].sort()).toEqual([...FIRST_PAGE_IDS].sort());
  await expect(row).toContainText('Imported the first part of Watch Later');
  // The Lists line comes first, then the state note.
  const rowText = (await row.innerText()).replace(/\s+/g, ' ');
  expect(rowText.indexOf('Lists: Watch Later, Liked')).toBeGreaterThan(-1);
  expect(rowText.indexOf('Lists: Watch Later, Liked')).toBeLessThan(rowText.indexOf('Imported the first part'));
  await expect(row).not.toContainText('Log in to YouTube');
  await expect(row).not.toContainText('The first import can take');
  await expect(page.getByText(/importing (your saves )?from YouTube/i)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await search(page, 'Sourdough');
  await expect(page.getByTestId('item-row').first()).toContainText('Sourdough starter basics');
  await search(page, 'Zero downtime');
  await expect(page.getByTestId('item-row')).toHaveCount(0);

  // Three automatic runs (the alarm path, each made due by aging the last sync): each retries the refused
  // continuation once, and none counts toward the pause.
  const before = posts(youtube).length;
  expect(before).toBe(1);
  for (let run = 1; run <= 3; run++) {
    await call(sw, 'ageSync', 'youtube', 26 * 60_000);
    await call(sw, 'fireAlarm', 'diggit-resume');
    await expect.poll(() => posts(youtube).length, { timeout: 30_000 }).toBe(before + run);
    await expect
      .poll(async () => (await call<{ lease?: unknown }>(sw, 'syncState', 'youtube')).lease === undefined, { timeout: 30_000 })
      .toBe(true);
  }
  const state = await call<{ consecutiveFailures?: number; partialImport?: { lists: string[] }; error?: unknown; lastFullImport?: unknown }>(
    sw,
    'syncState',
    'youtube',
  );
  expect(state.consecutiveFailures).toBeUndefined();
  expect(state.partialImport?.lists).toEqual(['watch_later']);
  expect(state.lastFullImport).toBeUndefined();
  expect(state.error).toBeUndefined();
  const sheetRow = await openRow(page);
  await expect(sheetRow).not.toContainText('Paused after repeated errors');
  await expect(sheetRow).toContainText('Imported the first part of Watch Later');
  await expect(sheetRow).not.toContainText('Log in to YouTube');

  // YouTube accepts again: Sync now loads the rest and the note goes away.
  youtube.continuation('accept');
  await sheetRow.getByRole('button', { name: 'Sync now for YouTube' }).click();
  await expect(sheetRow).toContainText(`Synced just now · ${ALL_IDS.length} items`, { timeout: 60_000 });
  await expect(sheetRow).not.toContainText('Imported the first part');
  await page.keyboard.press('Escape');
  await search(page, 'Zero downtime');
  await expect(page.getByTestId('item-row').first()).toContainText('Zero downtime database migrations');
});

test('logged out of YouTube: only the YouTube row asks to log in, with the terms-aware sentence', async ({ sw, context, youtube }) => {
  test.setTimeout(90_000);
  await prepare(sw, context, youtube);
  const page = await openApp(sw, context);
  const row = await connectAndSettle(page, ALL_IDS.length);
  await expect(page.getByTestId('platform-reddit')).toContainText('Not connected');

  // The session ends (or YouTube redirects to its consent page): the list page now bounces.
  await context.clearCookies();
  await row.getByRole('button', { name: 'Sync now for YouTube' }).click();

  await expect(row).toContainText(
    "You're logged out of YouTube, or it's asking you to accept its terms. Open YouTube, sort that out, then choose Sync now.",
    { timeout: 30_000 },
  );
  await expect(row.getByRole('button', { name: 'Log in to YouTube' })).toBeVisible();
  // Reddit is a different platform with its own state.
  await expect(page.getByTestId('platform-reddit')).toContainText('Not connected');
  await expect(page.getByTestId('platform-reddit')).not.toContainText('logged out');
  // Items already imported are still searchable.
  await page.keyboard.press('Escape');
  await search(page, 'Sourdough');
  await expect(page.getByTestId('item-row').first()).toContainText('Sourdough starter basics');
});

test('YouTube syncs on the alarm path like Reddit: a due alarm runs a second sync', async ({ sw, context, youtube }) => {
  test.setTimeout(90_000);
  await prepare(sw, context, youtube);
  const page = await openApp(sw, context);
  await connectAndSettle(page, ALL_IDS.length);
  const listGets = () => youtube.requests().filter((r) => r.method === 'GET' && r.path === '/playlist').length;
  const before = listGets();
  const firstSync = (await call<{ lastSyncedAt: number }>(sw, 'syncState', 'youtube')).lastSyncedAt;

  // The last sync is now 26 minutes old, so the platform is due; the real onAlarm listener starts the run.
  await call(sw, 'ageSync', 'youtube', 26 * 60_000);
  await call(sw, 'fireAlarm', 'diggit-resume');
  await expect.poll(listGets, { timeout: 30_000 }).toBe(before + 2);
  await expect
    .poll(async () => (await call<{ lastSyncedAt: number }>(sw, 'syncState', 'youtube')).lastSyncedAt, { timeout: 30_000 })
    .toBeGreaterThan(firstSync - 26 * 60_000 + 60_000);
  // Nothing new on either list: the incremental walk stops on a first page it already knows, so no second POST.
  expect(posts(youtube)).toHaveLength(1);
});

test('a session cookie the page cannot read makes no POST at all and the same honest note shows', async ({ sw, context, youtube }) => {
  test.setTimeout(90_000);
  youtube.continuation('httponly');
  await prepare(sw, context, youtube);
  const page = await openApp(sw, context);
  const row = await connectAndSettle(page, FIRST_PAGE_IDS.length);

  await expect(row).toContainText('Imported the first part of Watch Later');
  await expect(row).not.toContainText('Log in to YouTube');
  expect(posts(youtube)).toHaveLength(0);
  expect([...(await call<string[]>(sw, 'itemIds', 'youtube'))].sort()).toEqual([...FIRST_PAGE_IDS].sort());
  const state = await call<{ consecutiveFailures?: number; error?: unknown }>(sw, 'syncState', 'youtube');
  expect(state.consecutiveFailures).toBeUndefined();
  expect(state.error).toBeUndefined();
});
