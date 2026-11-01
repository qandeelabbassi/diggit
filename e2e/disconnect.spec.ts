import type { BrowserContext, Page, Worker } from '@playwright/test';
import { startFakeReddit, SESSION_COOKIE, type FakeReddit, type SavedChild } from './fake-reddit-server';
import { expect, loadLibrary, openApp, test as base } from './fixtures';

type Hooks = Record<string, (...args: unknown[]) => Promise<unknown>>;

function hook<T = unknown>(sw: Worker, name: string, ...args: unknown[]): Promise<T> {
  return sw.evaluate(
    ([hookName, hookArgs]) =>
      (globalThis as unknown as { diggitTestHooks: Hooks }).diggitTestHooks[hookName as string]!(
        ...(hookArgs as unknown[]),
      ),
    [name, args] as const,
  ) as Promise<T>;
}

const test = base.extend<{ reddit: FakeReddit; snapshot: SavedChild[] }>({
  // eslint-disable-next-line no-empty-pattern
  reddit: async ({}, use) => {
    const server = await startFakeReddit({ count: 250 });
    await use(server);
    await server.close();
  },
  snapshot: async ({ reddit }, use) => {
    const snapshot = reddit.saved();
    await use(snapshot);
    // SYNC-07: disconnecting sends nothing to Reddit; only allowed GETs ever reached the server.
    reddit.assertReadOnly(snapshot);
  },
});

async function prepare(sw: Worker, context: BrowserContext, reddit: FakeReddit, pacingMs: number): Promise<void> {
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
  await hook(sw, 'setPacing', pacingMs);
}

/** Connects through the service worker and waits until the whole listing is stored. */
async function importAll(sw: Worker): Promise<void> {
  expect((await hook<{ ok: boolean }>(sw, 'connect', 'reddit')).ok).toBe(true);
  await expect.poll(() => hook(sw, 'itemCount', 'reddit'), { timeout: 30_000 }).toBe(250);
  await expect
    .poll(async () => (await hook<{ lastFullImport?: unknown }>(sw, 'syncState', 'reddit')).lastFullImport !== undefined)
    .toBe(true);
}

async function openSheet(page: Page) {
  await page.getByRole('button', { name: /^Platforms/ }).click();
  const row = page.getByTestId('platform-reddit');
  await expect(row).toBeVisible();
  return row;
}

/** Searches for a word and waits for the answer to settle on either side of the result. */
async function search(page: Page, word: string): Promise<void> {
  await page.getByLabel('Search saved items').fill(word);
}

test('disconnect and delete removes only the real Reddit items; demo items stay', async ({
  sw,
  context,
  reddit,
  snapshot,
}) => {
  test.setTimeout(120_000);
  expect(snapshot).toHaveLength(250);
  await prepare(sw, context, reddit, 0);
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  await importAll(sw);
  const demoBefore = await hook<number>(sw, 'demoCount');
  expect(demoBefore).toBe(40);

  const [, word] = [...reddit.uniqueWords()][20]!;
  await search(page, word);
  await expect(page.getByTestId('item-row').first()).toContainText(word);
  await page.getByLabel('Search saved items').fill('');

  const row = await openSheet(page);
  await expect(row).toContainText('Synced just now · 250 items', { timeout: 30_000 });
  await row.getByRole('button', { name: 'Disconnect Reddit' }).click();

  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByText('Disconnect Reddit?')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Keep Reddit connected' })).toBeFocused();
  const box = dialog.getByRole('checkbox', { name: "Also delete Reddit's 250 items from Diggit" });
  await expect(box).not.toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Disconnect Reddit', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Disconnect Reddit and delete items' })).toHaveCount(0);

  await box.click();
  await expect(dialog.getByText("This can't be undone.")).toBeVisible();
  await dialog.getByRole('button', { name: 'Disconnect Reddit and delete items' }).click();

  await expect(page.getByText('Reddit disconnected and 250 items deleted.')).toBeVisible();
  await expect(row).toContainText('Not connected');
  await expect(row).not.toContainText('u/diggit_tester');
  expect(await hook(sw, 'itemCount', 'reddit')).toBe(0);
  expect(await hook(sw, 'demoCount')).toBe(demoBefore);

  await page.keyboard.press('Escape');
  await search(page, word);
  await expect(page.getByText(`Nothing matches “${word}”`)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('item-row')).toHaveCount(0);
});

test('disconnect keeping data leaves every item searchable and the row Not connected; reconnect adds no duplicates', async ({
  sw,
  context,
  reddit,
  snapshot,
}) => {
  test.setTimeout(120_000);
  expect(snapshot).toHaveLength(250);
  await prepare(sw, context, reddit, 0);
  const page = await openApp(sw, context);
  await importAll(sw);

  const row = await openSheet(page);
  await expect(row).toContainText('Synced just now · 250 items', { timeout: 30_000 });
  await row.getByRole('button', { name: 'Disconnect Reddit' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('button', { name: 'Keep Reddit connected' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Disconnect Reddit', exact: true }).click();

  await expect(page.getByText('Reddit disconnected. Your items are still here.')).toBeVisible();
  await expect(row).toContainText('Not connected');
  await expect(row).not.toContainText('u/diggit_tester');
  expect(await hook(sw, 'itemCount', 'reddit')).toBe(250);
  const state = await hook<{ connected: boolean; job?: unknown; lease?: unknown; backoff?: unknown }>(
    sw,
    'syncState',
    'reddit',
  );
  expect(state.connected).toBe(false);
  expect(state.job).toBeUndefined();
  expect(state.lease).toBeUndefined();
  expect(state.backoff).toBeUndefined();

  const [, word] = [...reddit.uniqueWords()][20]!;
  await page.keyboard.press('Escape');
  await search(page, word);
  await expect(page.getByTestId('item-row').first()).toContainText(word);

  // Connecting again re-walks the listing into the same rows.
  await page.getByLabel('Search saved items').fill('');
  await openSheet(page);
  await row.getByRole('button', { name: 'Connect Reddit' }).click();
  await expect(row).toContainText('Synced just now · 250 items', { timeout: 60_000 });
  expect(await hook(sw, 'itemCount', 'reddit')).toBe(250);
});

test('disconnect during the first import stops it quietly: no error row, no item written afterwards', async ({
  sw,
  context,
  reddit,
  snapshot,
}) => {
  test.setTimeout(90_000);
  expect(snapshot).toHaveLength(250);
  await prepare(sw, context, reddit, 1500);
  const page = await openApp(sw, context);
  expect((await hook<{ ok: boolean }>(sw, 'connect', 'reddit')).ok).toBe(true);
  await expect.poll(() => hook<number>(sw, 'itemCount', 'reddit'), { timeout: 30_000 }).toBeGreaterThan(0);
  expect(await hook<number>(sw, 'itemCount', 'reddit')).toBeLessThan(250);

  const row = await openSheet(page);
  await expect(row).toContainText('Syncing…');
  await row.getByRole('button', { name: 'Disconnect Reddit' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('The current sync will stop.');
  await dialog.getByRole('checkbox').click();
  await dialog.getByRole('button', { name: 'Disconnect Reddit and delete items' }).click();

  await expect(page.getByText(/^Reddit disconnected and \d+ items? deleted\.$/)).toBeVisible();
  await expect(row).toContainText('Not connected');

  // Longer than the pacing gap: a slice that kept going would write another page by now.
  await page.waitForTimeout(3_000);
  expect(await hook<number>(sw, 'itemCount', 'reddit')).toBe(0);
  const state = await hook<{ connected: boolean; error?: unknown; job?: unknown; lease?: unknown }>(
    sw,
    'syncState',
    'reddit',
  );
  expect(state.connected).toBe(false);
  expect(state.error).toBeUndefined();
  expect(state.job).toBeUndefined();
  expect(state.lease).toBeUndefined();
  await expect(row).toContainText('Not connected');
  await expect(page.getByTestId('attention-icon')).toHaveCount(0);
});

test('a failed disconnect shows the toast and leaves the row and items as they were', async ({
  sw,
  context,
  reddit,
  snapshot,
}) => {
  test.setTimeout(90_000);
  expect(snapshot).toHaveLength(250);
  await prepare(sw, context, reddit, 0);
  const page = await openApp(sw, context);
  await importAll(sw);
  await hook(sw, 'failAt', 'disconnect');

  const row = await openSheet(page);
  await expect(row).toContainText('Synced just now · 250 items', { timeout: 30_000 });
  await row.getByRole('button', { name: 'Disconnect Reddit' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('checkbox').click();
  await dialog.getByRole('button', { name: 'Disconnect Reddit and delete items' }).click();

  await expect(page.getByText("Couldn't finish disconnecting Reddit. Try again.")).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText('Synced just now · 250 items');
  await expect(row).toContainText('u/diggit_tester');
  expect(await hook<number>(sw, 'itemCount', 'reddit')).toBe(250);
  expect((await hook<{ connected: boolean }>(sw, 'syncState', 'reddit')).connected).toBe(true);
});
