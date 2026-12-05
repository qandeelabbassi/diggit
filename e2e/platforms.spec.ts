import type { BrowserContext, Page, Worker } from '@playwright/test';
import { startFakeX, X_COOKIE } from './fake-x-server';
import { startFakeReddit, FAKE_ACCOUNT, SESSION_COOKIE, type FakeReddit, type SavedChild } from './fake-reddit-server';
import { expect, openApp, test as base } from './fixtures';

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
    // SYNC-07: nothing but allowed GETs reached the server, and its list is unchanged.
    reddit.assertReadOnly(snapshot);
  },
});

async function prepare(sw: Worker, context: BrowserContext, reddit: FakeReddit): Promise<void> {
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
  await hook(sw, 'setPacing', 100);
}

async function openSheet(page: Page) {
  await page.getByRole('button', { name: /^Platforms/ }).click();
  const row = page.getByTestId('platform-reddit');
  await expect(row).toBeVisible();
  return row;
}

test('connect from the sheet', async ({ sw, context, reddit, snapshot }) => {
  test.setTimeout(90_000);
  expect(snapshot).toHaveLength(250);
  await prepare(sw, context, reddit);
  const page = await openApp(sw, context);
  const row = await openSheet(page);
  await expect(row).toContainText('Not connected');

  // Park the second saved page: the 250-item import would otherwise be able to start and finish
  // between two polls of the Syncing… assertion.
  reddit.hold(1);
  await row.getByRole('button', { name: 'Connect Reddit' }).click();
  await expect(row).toContainText('Syncing…');
  reddit.release();
  await expect(row).toContainText('Synced just now · 250 items', { timeout: 60_000 });
  await expect(row).toContainText(`u/${FAKE_ACCOUNT}`);
  await expect(row.getByRole('button', { name: 'Sync now for Reddit' })).toBeEnabled();
});

test('declined prompt keeps Connect Reddit and says nothing was connected', async ({ sw, context, reddit, snapshot }) => {
  expect(snapshot).toHaveLength(250);
  await prepare(sw, context, reddit);
  const page = await openApp(sw, context);
  await page.evaluate(() =>
    (globalThis as unknown as { diggitPageHooks: Record<string, () => void> }).diggitPageHooks.denyPermission!(),
  );
  const row = await openSheet(page);
  await row.getByRole('button', { name: 'Connect Reddit' }).click();
  await expect(row).toContainText('Diggit needs access to reddit.com to read your saves. Nothing was connected.');
  await expect(row.getByRole('button', { name: 'Connect Reddit' })).toBeEnabled();
  expect(reddit.requests()).toHaveLength(0);
});

test('nothing connected: Sync all is disabled with its note, LinkedIn is Off with Turn on…', async ({
  sw,
  context,
  reddit,
  snapshot,
}) => {
  expect(snapshot).toHaveLength(250);
  await prepare(sw, context, reddit);
  const page = await openApp(sw, context);
  await openSheet(page);
  await expect(page.getByRole('button', { name: 'Sync all' })).toBeDisabled();
  await expect(page.getByText('Connect a platform to sync it.')).toBeVisible();
  // YouTube and X are live (Connect rows); LinkedIn is live as an opt-in row that reads Off.
  const youtube = page.getByTestId('platform-youtube');
  await expect(youtube).toContainText('Not connected');
  await expect(youtube.getByRole('button', { name: 'Connect YouTube' })).toBeEnabled();
  await expect(youtube).not.toContainText(/coming soon/i);
  const x = page.getByTestId('platform-x');
  await expect(x).toContainText('Not connected');
  await expect(x).toContainText('Diggit will ask Chrome for access to x.com. It only reads your bookmarks');
  await expect(x.getByRole('button', { name: 'Connect X' })).toBeEnabled();
  await expect(x).not.toContainText(/coming soon/i);
  const linkedin = page.getByTestId('platform-linkedin');
  await expect(linkedin).toContainText('Off');
  await expect(linkedin).toContainText("LinkedIn's terms don't allow automated access");
  await expect(linkedin.getByRole('button', { name: 'Turn on LinkedIn' })).toBeEnabled();
  await expect(linkedin).not.toContainText(/coming soon/i);
});

test('connecting X shows its toast, and the synced row carries the automatic-sync note', async ({ sw, context, reddit, snapshot }) => {
  test.setTimeout(120_000);
  expect(snapshot).toHaveLength(250);
  const fake = await startFakeX();
  fake.setLayout({ pages: 1, emptyTail: true });
  try {
    await prepare(sw, context, reddit);
    await context.addCookies([
      { name: X_COOKIE, value: 'e2e', domain: fake.host, path: '/', expires: Math.floor(Date.now() / 1000) + 86_400 },
    ]);
    await hook(sw, 'setPlatformOrigin', 'x', fake.origin);
    const page = await openApp(sw, context);
    await openSheet(page);
    const x = page.getByTestId('platform-x');
    await x.getByRole('button', { name: 'Connect X' }).click();
    await expect(page.getByText('X connected. Importing your bookmarks.')).toBeVisible();
    await expect(x).toContainText(/Synced just now · 20 items/, { timeout: 90_000 });
    await expect(x).toContainText('Automatic syncs check your newest bookmarks. Choose Sync now to read the whole list.');
    fake.assertReadOnly();
  } finally {
    await fake.close();
  }
});

test('logged out: sentence, Log in button, account line and header attention', async ({
  sw,
  context,
  reddit,
  snapshot,
}) => {
  test.setTimeout(60_000);
  expect(snapshot).toHaveLength(250);
  reddit.logout(1);
  await prepare(sw, context, reddit);
  const page = await openApp(sw, context);
  const row = await openSheet(page);
  await row.getByRole('button', { name: 'Connect Reddit' }).click();

  await expect(row).toContainText("You're logged out of Reddit. Log in, then choose Sync now.", { timeout: 30_000 });
  await expect(row.getByRole('button', { name: 'Log in to Reddit' })).toBeVisible();
  await expect(row).toContainText(`u/${FAKE_ACCOUNT}`);
  await expect(page.getByRole('status').filter({ hasText: 'Reddit needs attention' })).toBeVisible();
  await expect(page.getByTestId('attention-icon')).toBeVisible();
});

test('schema change: Check for updates shows one of the two update toasts', async ({ sw, context, reddit, snapshot }) => {
  test.setTimeout(60_000);
  expect(snapshot).toHaveLength(250);
  reddit.schemaChange(1);
  await prepare(sw, context, reddit);
  const page = await openApp(sw, context);
  const row = await openSheet(page);
  await row.getByRole('button', { name: 'Connect Reddit' }).click();

  await expect(row).toContainText('Diggit needs an update for Reddit.', { timeout: 30_000 });
  const check = row.getByRole('button', { name: 'Check for updates' });
  await check.click();
  await expect(check).toBeDisabled();
  await expect(
    page.getByText(/Update found\. Diggit will apply it shortly\.|Diggit is up to date\. A fix for Reddit isn't released yet\./),
  ).toBeVisible();
});

test('rate limited: Sync now is disabled and the row names the retry time', async ({ sw, context, reddit, snapshot }) => {
  test.setTimeout(60_000);
  expect(snapshot).toHaveLength(250);
  reddit.rateLimit(120, 1);
  await prepare(sw, context, reddit);
  const page = await openApp(sw, context);
  const row = await openSheet(page);
  await row.getByRole('button', { name: 'Connect Reddit' }).click();

  await expect(row).toContainText('Retrying at', { timeout: 30_000 });
  await expect(row.getByRole('button', { name: 'Sync now for Reddit' })).toBeDisabled();
  // A rate limit heals on its own, so the header stays quiet.
  await expect(page.getByTestId('attention-icon')).toHaveCount(0);
});

test('header: Syncing… during import, nothing after, finish toast exactly once', async ({
  sw,
  context,
  reddit,
  snapshot,
}) => {
  test.setTimeout(90_000);
  expect(snapshot).toHaveLength(250);
  await prepare(sw, context, reddit);
  const page = await openApp(sw, context);
  const indicator = page.getByRole('status').filter({ hasText: /Syncing…/ });
  const row = await openSheet(page);
  // The import is parked on its second page until the indicator has been seen, so the check
  // cannot race an import that starts and ends between two polls (the indicator itself keeps
  // Syncing… for about 500 ms, then is gone for good).
  reddit.hold(1);
  await row.getByRole('button', { name: 'Connect Reddit' }).click();
  await expect(indicator).toBeVisible();
  await expect(row).toContainText('Syncing…');
  reddit.release();
  await expect(row).toContainText('Synced just now · 250 items', { timeout: 60_000 });
  await expect(page.getByText('Reddit import finished. 250 items are searchable.')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /Syncing…|needs attention/ })).toHaveCount(0);
  await expect(page.getByTestId('attention-icon')).toHaveCount(0);

  // A later sync does not repeat the toast.
  await page.getByText('Reddit import finished. 250 items are searchable.').waitFor({ state: 'detached', timeout: 15_000 });
  await row.getByRole('button', { name: 'Sync now for Reddit' }).click();
  await expect(row).toContainText('Synced just now · 250 items');
  await expect(page.getByText('Reddit import finished.')).toHaveCount(0);
});

test('three automatic failures pause the row; Try again resumes it', async ({ sw, context, reddit, snapshot }) => {
  test.setTimeout(90_000);
  expect(snapshot).toHaveLength(250);
  // The first page lands, then Reddit answers every request as a logged-out session (auth_required).
  reddit.logout(1);
  await prepare(sw, context, reddit);
  expect(((await hook(sw, 'connect', 'reddit')) as { ok: boolean }).ok).toBe(true);
  const failures = async () =>
    (await hook<{ consecutiveFailures?: number }>(sw, 'syncState', 'reddit')).consecutiveFailures;
  await expect.poll(failures, { timeout: 30_000 }).toBe(1);

  // Two more automatic (not user-started) runs fail the same way and reach the pause.
  await hook(sw, 'runSync', 'reddit');
  await hook(sw, 'runSync', 'reddit');
  await expect.poll(failures).toBe(3);

  const page = await openApp(sw, context);
  const row = await openSheet(page);
  await expect(row).toContainText('Paused after repeated errors');
  const tryAgain = row.getByRole('button', { name: 'Try again for Reddit' });
  await expect(tryAgain).toBeVisible();
  await expect(tryAgain).toHaveText('Try again');
  // A paused platform counts toward the header attention.
  await expect(page.getByRole('status').filter({ hasText: 'Reddit needs attention' })).toBeVisible();

  // Reddit recovers; a user-started run bypasses the pause and finishes the import.
  reddit.restore();
  await tryAgain.click();
  await expect(row).toContainText('Synced just now · 250 items', { timeout: 60_000 });
  await expect(row).not.toContainText('Paused after repeated errors');
  await expect(page.getByTestId('attention-icon')).toHaveCount(0);
});
