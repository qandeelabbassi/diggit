import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BrowserContext, Page, Worker } from '@playwright/test';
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

/**
 * A forwarding proxy in front of the fake Reddit that holds every `saved.json` request until
 * `release()`, which makes "the first page has not landed yet" deterministic. Reddit's own
 * requests are untouched: they all still reach the fake server, so the read-only check applies.
 */
async function startGate(
  target: FakeReddit,
): Promise<{ origin: string; host: string; release(): void; close(): Promise<void> }> {
  let release!: () => void;
  const open = new Promise<void>((resolve) => {
    release = resolve;
  });
  const upstream = new URL(target.origin);
  const server = http.createServer((req, res) => {
    const forward = () => {
      const up = http.request(
        {
          host: upstream.hostname,
          port: upstream.port,
          path: req.url,
          method: req.method,
          headers: { ...req.headers, host: upstream.host },
        },
        (reply) => {
          res.writeHead(reply.statusCode ?? 502, reply.headers);
          reply.pipe(res);
        },
      );
      up.on('error', () => {
        res.writeHead(502);
        res.end();
      });
      req.pipe(up);
    };
    if ((req.url ?? '').includes('/saved.json')) void open.then(forward);
    else forward();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    origin: `http://127.0.0.1:${port}`,
    host: '127.0.0.1',
    release,
    close: () =>
      new Promise<void>((resolve) => {
        release();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** Connects Reddit with the given pacing and returns as soon as `connect` has resolved. */
async function connect(
  sw: Worker,
  context: BrowserContext,
  reddit: { origin: string; host: string },
  pacingMs: number,
): Promise<void> {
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

const SEARCH = 'Search saved items';

/** Row count of this platform's real items, read behind the app's back. */
function realRedditCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('diggit');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const count = db.transaction('items').objectStore('items').index('[platform+isDemo]').count(['reddit', 0]);
          count.onsuccess = () => {
            db.close();
            resolve(count.result);
          };
          count.onerror = () => reject(count.error);
        };
      }),
  );
}

test('first import with an empty library: importing states, then the field enables and focuses', async ({
  sw,
  context,
  reddit,
  snapshot,
}) => {
  test.setTimeout(90_000);
  expect(snapshot).toHaveLength(250);
  const gate = await startGate(reddit);
  try {
    const page = await openApp(sw, context);
    await expect(page.getByText('Nothing saved here yet')).toBeVisible();

    // Slow pacing: after the first page the import is still running, so the suffix can be seen.
    await connect(sw, context, gate, 1500);
    const search = page.getByLabel(SEARCH);
    await expect(search).toBeDisabled();
    await expect(search).toHaveAttribute('placeholder', 'Importing from Reddit…');
    await expect(page.getByRole('status').filter({ hasText: 'Importing your Reddit saves' })).toBeVisible();
    await expect(page.locator('[data-row="skeleton"]')).toHaveCount(5);
    await expect(page.getByText('Nothing saved here yet')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Load sample library' })).toHaveCount(0);

    gate.release();
    await expect(search).toBeEnabled();
    await expect(search).toBeFocused();
    await expect(page.getByTestId('item-row').first()).toBeVisible();
    await expect(page.getByText('Nothing saved here yet')).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: ' · Still importing from Reddit' })).toBeVisible();

    // Focus is given once: the user moves it elsewhere and later pages do not take it back.
    await page.getByRole('button', { name: /^Platforms/ }).focus();
    await expect.poll(() => hookCount(sw), { timeout: 30_000 }).toBe(250);
    await expect(page.getByRole('button', { name: /^Platforms/ })).toBeFocused();
    await expect(page.getByRole('status').filter({ hasText: 'Still importing' })).toHaveCount(0);
  } finally {
    await gate.close();
  }
});

function hookCount(sw: Worker): Promise<number> {
  return hook<number>(sw, 'itemCount', 'reddit');
}

test('Connect a platform opens the Platforms sheet and focus returns to it on close', async ({
  sw,
  context,
  reddit,
  snapshot,
}) => {
  expect(snapshot).toHaveLength(250);
  expect(reddit.requests()).toHaveLength(0);
  const page = await openApp(sw, context);
  const button = page.getByRole('button', { name: 'Connect a platform' });
  await expect(button).toBeVisible();
  await button.click();
  await expect(page.getByTestId('platform-reddit')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('platform-reddit')).toBeHidden();
  await expect(button).toBeFocused();
});

test('connected with an empty Reddit list keeps "Nothing saved here yet" and reads 0 items', async ({ sw, context }) => {
  test.setTimeout(60_000);
  const empty = await startFakeReddit({ count: 0 });
  try {
    await connect(sw, context, empty, 0);
    await expect
      .poll(async () => (await hook<{ lastFullImport?: unknown }>(sw, 'syncState', 'reddit')).lastFullImport !== undefined, {
        timeout: 30_000,
      })
      .toBe(true);
    const page = await openApp(sw, context);
    await expect(page.getByText('Nothing saved here yet')).toBeVisible();
    await page.getByRole('button', { name: /^Platforms/ }).click();
    await expect(page.getByTestId('platform-reddit')).toContainText(/Synced .* · 0 items/);
    empty.assertReadOnly(empty.saved());
  } finally {
    await empty.close();
  }
});

test('toggling Demo library never touches real Reddit items', async ({ sw, context, reddit, snapshot }) => {
  test.setTimeout(90_000);
  expect(snapshot).toHaveLength(250);
  await importAll(sw, context, reddit, 250);
  const page = await openApp(sw, context);
  const search = page.getByLabel(SEARCH);
  const [, word] = [...reddit.uniqueWords()][5]!;

  const rowText = async () => {
    await search.fill(word);
    const row = page.getByTestId('item-row').first();
    await expect(row).toContainText(word);
    const text = await row.innerText();
    await search.fill('');
    return text;
  };
  const before = await rowText();
  expect(before).toContain('Reddit');

  const demo = page.getByRole('switch', { name: 'Demo library' });
  await demo.click();
  await expect(page.getByText('290 saved items, newest first')).toBeVisible({ timeout: 30_000 });
  expect(await realRedditCount(page)).toBe(250);
  expect(await rowText()).toBe(before);
  await page.getByRole('button', { name: /^Platforms/ }).click();
  await expect(page.getByTestId('platform-reddit')).toContainText('250 items');
  await page.keyboard.press('Escape');

  await demo.click();
  await expect(page.getByText('250 saved items, newest first')).toBeVisible({ timeout: 30_000 });
  expect(await realRedditCount(page)).toBe(250);
  expect(await rowText()).toBe(before);
});

test('items arriving from a sync do not move the selected row or the scroll position', async ({
  sw,
  context,
  reddit,
}) => {
  test.setTimeout(90_000);
  await importAll(sw, context, reddit, 250);
  const page = await openApp(sw, context);
  const search = page.getByLabel(SEARCH);
  await expect(search).toBeFocused();
  await expect(page.getByText('250 saved items, newest first')).toBeVisible();

  // Move the selection well down the list so the page is scrolled.
  for (let i = 0; i < 12; i++) await search.press('ArrowDown');
  const selected = page.locator('[role="option"][aria-selected="true"]');
  await expect(selected).toBeVisible();
  const selectedText = await selected.innerText();
  expect(selectedText).not.toBe('');
  const scrollBefore = await page.evaluate(() => window.scrollY);
  expect(scrollBefore).toBeGreaterThan(0);
  const topBefore = (await selected.boundingBox())!.y;

  // Five newer saves arrive above everything the user is looking at.
  reddit.add(5);
  const grown = reddit.saved();
  expect(grown).toHaveLength(255);
  expect(await hook<string>(sw, 'runSync', 'reddit')).toBe('done');
  await expect.poll(() => hookCount(sw), { timeout: 30_000 }).toBe(255);
  await expect(page.getByText('255 saved items, newest first')).toBeVisible();

  const selectedAfter = page.locator('[role="option"][aria-selected="true"]');
  await expect(selectedAfter).toBeVisible();
  expect(await selectedAfter.innerText()).toBe(selectedText);
  expect(Math.abs((await selectedAfter.boundingBox())!.y - topBefore)).toBeLessThanOrEqual(1);

  // SYNC-07: only allowed GETs reached the server, and the list is exactly what the spec left it as.
  reddit.assertReadOnly(grown);
});
