import { startFakeReddit, SESSION_COOKIE, type FakeReddit, type SavedChild } from './fake-reddit-server';
import { expect, openApp, test as base } from './fixtures';
import type { Worker } from '@playwright/test';

type Hooks = {
  setRedditOrigin(url: string): Promise<void>;
  connect(platform: string): Promise<{ ok: boolean }>;
  itemCount(platform: string): Promise<number>;
  itemIds(platform: string): Promise<string[]>;
};

const hook = <K extends keyof Hooks>(sw: Worker, name: K, arg: string) =>
  sw.evaluate(
    ([hookName, value]) =>
      (globalThis as unknown as { diggitTestHooks: Record<string, (v: string) => Promise<unknown>> }).diggitTestHooks[
        hookName!
      ]!(value!),
    [name, arg],
  ) as Promise<Awaited<ReturnType<Hooks[K]>>>;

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
    const requests = reddit.requests();
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) expect(request.cookiePresent, `${request.path} carried the cookie`).toBe(true);
  },
});

test('connect imports saves and they are searchable', async ({ sw, context, reddit, snapshot }) => {
  test.setTimeout(90_000);
  expect(snapshot).toHaveLength(250);

  // The session cookie, with an expiry one day ahead, is all the fake server needs.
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
  const connected = await hook(sw, 'connect', 'reddit');
  expect(connected.ok).toBe(true);

  await expect.poll(() => hook(sw, 'itemCount', 'reddit'), { timeout: 30_000 }).toBe(250);

  const ids = await hook(sw, 'itemIds', 'reddit');
  expect(new Set(ids).size).toBe(250);
  const expected = snapshot.map((child) => `reddit:${child.data.name as string}`).sort();
  expect([...ids].sort()).toEqual(expected);
  expect(ids.filter((id) => id.startsWith('reddit:t1_')).length).toBeGreaterThan(0);
  expect(ids.filter((id) => id.startsWith('reddit:t3_')).length).toBeGreaterThan(0);

  const [commentName, word] = [...reddit.uniqueWords()][20]!;
  const page = await openApp(sw, context);
  await page.getByLabel('Search saved items').fill(word);
  const row = page.getByTestId('item-row').first();
  await expect(row).toBeVisible();
  await expect(row).toContainText('Reddit');
  await expect(row).toContainText(word);
  const href = await row.getAttribute('href');
  expect(href?.startsWith('https://www.reddit.com/')).toBe(true);
  expect(href).toContain(commentName.replace('t1_', ''));
});
