import type { BrowserContext, Worker } from '@playwright/test';
import { startFakeReddit, SESSION_COOKIE, type FakeReddit, type SavedChild } from './fake-reddit-server';
import { expect, openApp, test as base } from './fixtures';

type Hooks = Record<string, (...args: unknown[]) => Promise<unknown>>;

/** Calls a service worker test hook with JSON-serialisable arguments. */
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
    for (const request of reddit.requests()) expect(request.cookiePresent).toBe(true);
  },
});

/** Connects Reddit with the given pacing and returns as soon as `connect` has resolved. */
async function connect(sw: Worker, context: BrowserContext, reddit: FakeReddit, pacingMs: number): Promise<void> {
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
  expect(((await hook(sw, 'connect', 'reddit')) as { ok: boolean }).ok).toBe(true);
}

/** Connects with instant pacing and waits until the whole first import has finished. */
async function importAll(sw: Worker, context: BrowserContext, reddit: FakeReddit, total: number): Promise<void> {
  await connect(sw, context, reddit, 0);
  await expect.poll(() => hook<number>(sw, 'itemCount', 'reddit'), { timeout: 30_000 }).toBe(total);
  await expect
    .poll(async () => (await hook<{ lastFullImport?: unknown }>(sw, 'syncState', 'reddit')).lastFullImport !== undefined)
    .toBe(true);
}

test('a saved comment reads as "Comment on {post title}" and a link post has no snippet', async ({
  sw,
  context,
  reddit,
  snapshot,
}) => {
  test.setTimeout(90_000);
  expect(snapshot).toHaveLength(250);
  await importAll(sw, context, reddit, 250);
  const page = await openApp(sw, context);

  // Browse order is newest first, which is the fake list's own order: 0 post with text, 1 link post, 2 comment.
  const rows = page.getByTestId('item-row');
  await expect(rows.nth(1)).toContainText('Saved post number 1');
  const linkPost = rows.nth(1);
  await expect(linkPost).not.toContainText('undefined');
  await expect(linkPost.locator('p')).toHaveCount(0);
  await expect(linkPost.locator('img')).toHaveCount(0);
  expect((await linkPost.boundingBox())?.height).toBe(128);
  await expect(linkPost).toContainText('u/poster1');
  await expect(linkPost).toContainText('r/sub1');
  await expect(linkPost).toContainText('Posted');

  // A comment found by a word only its body contains.
  const [, word] = [...reddit.uniqueWords()][0]!;
  await page.getByLabel('Search saved items').fill(word);
  const comment = rows.first();
  await expect(comment).toBeVisible();
  const prefix = comment.getByText('Comment on', { exact: true });
  await expect(prefix).toBeVisible();
  await expect(comment).toContainText('Comment on Thread about topic 2');
  await expect(comment).toContainText('u/commenter2');
  await expect(comment).toContainText('r/sub2');
  await expect(comment).toContainText('Posted');
  await expect(comment.locator('img')).toHaveCount(0);
  expect((await comment.boundingBox())?.height).toBe(128);
  await expect(prefix).toHaveClass(/text-muted-foreground/);

  // The prefix is not searchable and never highlighted: "Comment" matches the body, not the prefix.
  await page.getByLabel('Search saved items').fill('Comment');
  const commentRow = rows.filter({ hasText: 'Comment on' }).first();
  await expect(commentRow).toBeVisible();
  await expect(commentRow.locator('mark').first()).toBeVisible();
  await expect(commentRow.getByText('Comment on', { exact: true }).locator('mark')).toHaveCount(0);
  await expect(commentRow.getByText('Comment on', { exact: true })).not.toHaveClass(/highlight/);
});
