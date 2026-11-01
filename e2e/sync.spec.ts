import { startFakeReddit, SESSION_COOKIE, type FakeReddit, type SavedChild } from './fake-reddit-server';
import { expect, openApp, test as base } from './fixtures';
import type { BrowserContext } from '@playwright/test';
import type { Page, Worker } from '@playwright/test';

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

/** Calls any service worker test hook with JSON-serialisable arguments. */
function call<T = unknown>(sw: Worker, name: string, ...args: unknown[]): Promise<T> {
  return sw.evaluate(
    ([hookName, hookArgs]) =>
      (globalThis as unknown as { diggitTestHooks: Record<string, (...a: unknown[]) => Promise<unknown>> })
        .diggitTestHooks[hookName as string]!(...(hookArgs as unknown[])),
    [name, args] as const,
  ) as Promise<T>;
}

/** Sends the `sync.run` message the way the UI does, from an extension page. */
async function syncRun(page: Page, platform: string): Promise<string[]> {
  const reply = await page.evaluate(
    (target) =>
      new Promise<{ res?: { started: string[] }; err?: unknown }>((resolve) =>
        (
          globalThis as unknown as {
            chrome: { runtime: { sendMessage(m: unknown, cb: (r: never) => void): void } };
          }
        ).chrome.runtime.sendMessage(
          { id: 1, type: 'sync.run', data: { platform: target }, timestamp: Date.now() },
          resolve,
        ),
      ),
    platform,
  );
  expect(reply.err).toBeUndefined();
  return reply.res!.started;
}

/** Reads one stored item with a raw IndexedDB lookup from an extension page (no SW hook needed). */
function readItem(page: Page, id: string): Promise<{ stillListed?: boolean; text: string } | undefined> {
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

const savedRequests = (reddit: FakeReddit) => reddit.requests().filter((r) => r.path.endsWith('/saved.json')).length;

/** Connects with an instant pacing override and waits until the first import has finished. */
async function importAll(sw: Worker, context: BrowserContext, reddit: FakeReddit, total: number): Promise<void> {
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
  await call(sw, 'setPacing', 0);
  expect(((await hook(sw, 'connect', 'reddit')) as { ok: boolean }).ok).toBe(true);
  await expect.poll(() => hook(sw, 'itemCount', 'reddit'), { timeout: 30_000 }).toBe(total);
  await expect
    .poll(async () => (await call<{ lastFullImport?: unknown; job?: unknown }>(sw, 'syncState', 'reddit')).lastFullImport !== undefined)
    .toBe(true);
}

/** SYNC-07 for specs that change the list themselves: only GETs, the list as the spec left it. */
function expectReadOnly(reddit: FakeReddit, snapshot: SavedChild[]): void {
  reddit.assertReadOnly(snapshot);
  for (const request of reddit.requests()) expect(request.cookiePresent).toBe(true);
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

test('dropped saves stay searchable after a full re-walk and are marked no longer listed', async ({
  sw,
  context,
  reddit,
}) => {
  test.setTimeout(90_000);
  await importAll(sw, context, reddit, 250);

  const words = [...reddit.uniqueWords()];
  const dropped = words.slice(0, 10);
  reddit.drop(dropped.map(([name]) => name));
  const snapshot = reddit.saved();
  expect(snapshot).toHaveLength(240);

  expect(await call<string>(sw, 'runSync', 'reddit', { forceBackfill: true })).toBe('done');

  // Nothing is deleted because Reddit stopped listing it.
  expect(await hook(sw, 'itemCount', 'reddit')).toBe(250);
  const page = await openApp(sw, context);
  const [droppedName, droppedWord] = dropped[3]!;
  const stored = await readItem(page, `reddit:${droppedName}`);
  expect(stored?.stillListed).toBe(false);
  for (const [name] of dropped) expect((await readItem(page, `reddit:${name}`))?.stillListed).toBe(false);
  expect((await readItem(page, `reddit:${words[15]![0]}`))?.stillListed).toBe(true);

  await page.getByLabel('Search saved items').fill(droppedWord);
  const row = page.getByTestId('item-row').first();
  await expect(row).toBeVisible();
  await expect(row).toContainText(droppedWord);

  expectReadOnly(reddit, snapshot);
});

test('new saves arrive through sync.run as an incremental job of at most two pages', async ({
  sw,
  context,
  reddit,
}) => {
  test.setTimeout(90_000);
  await importAll(sw, context, reddit, 250);

  const fresh = reddit.add(5);
  const snapshot = reddit.saved();
  expect(snapshot).toHaveLength(255);
  const before = savedRequests(reddit);

  const page = await openApp(sw, context);
  expect(await syncRun(page, 'reddit')).toEqual(['reddit']);
  await expect.poll(() => hook(sw, 'itemCount', 'reddit'), { timeout: 30_000 }).toBe(255);
  await expect
    .poll(async () => (await call<{ job?: unknown }>(sw, 'syncState', 'reddit')).job === undefined)
    .toBe(true);

  expect(savedRequests(reddit) - before).toBeLessThanOrEqual(2);
  const ids = new Set(await hook(sw, 'itemIds', 'reddit'));
  for (const name of fresh) expect(ids.has(`reddit:${name}`)).toBe(true);

  expectReadOnly(reddit, snapshot);
});
