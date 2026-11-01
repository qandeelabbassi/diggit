import type { BrowserContext, Page, Worker } from '@playwright/test';
import { startFakeReddit, SESSION_COOKIE, type FakeReddit, type SavedChild } from './fake-reddit-server';
import { expect, openApp, test as base } from './fixtures';

type Hooks = Record<string, (...args: unknown[]) => Promise<unknown>>;

interface State {
  error?: { kind: string; at: number; retryAt?: number };
  backoff?: { attempts: number; until: number };
  failedVersion?: string;
  job?: { cursor: string | null };
  lease?: unknown;
}

function hook<T = unknown>(sw: Worker, name: string, ...args: unknown[]): Promise<T> {
  return sw.evaluate(
    ([hookName, hookArgs]) =>
      (globalThis as unknown as { diggitTestHooks: Hooks }).diggitTestHooks[hookName as string]!(
        ...(hookArgs as unknown[]),
      ),
    [name, args] as const,
  ) as Promise<T>;
}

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

async function connectWithSession(sw: Worker, context: BrowserContext, reddit: FakeReddit): Promise<void> {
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
  expect(((await hook(sw, 'connect', 'reddit')) as { ok: boolean }).ok).toBe(true);
}

const state = (sw: Worker) => hook<State>(sw, 'syncState', 'reddit');
const count = (sw: Worker) => hook<number>(sw, 'itemCount', 'reddit');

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
    // SYNC-07: failures never make Diggit write to Reddit.
    reddit.assertReadOnly(snapshot);
  },
});

test('logged out mid-import: auth_required, items untouched, no back-off', async ({ sw, context, reddit, snapshot }) => {
  test.setTimeout(60_000);
  expect(snapshot).toHaveLength(250);
  reddit.logout(1);
  await connectWithSession(sw, context, reddit);

  await expect.poll(async () => (await state(sw)).error?.kind, { timeout: 30_000 }).toBe('auth_required');
  const row = await state(sw);
  expect(row.backoff).toBeUndefined();
  expect(row.error?.retryAt).toBeUndefined();
  expect(row.lease).toBeUndefined();
  // Exactly the first page is stored: the error neither dropped nor added items.
  expect(await count(sw)).toBe(100);
  expect(row.job?.cursor).not.toBeNull();
});

test('format change after 100 items: schema_changed, count stays 100, cursor unchanged', async ({
  sw,
  context,
  reddit,
  snapshot,
}) => {
  test.setTimeout(60_000);
  expect(snapshot).toHaveLength(250);
  reddit.schemaChange(1);
  await connectWithSession(sw, context, reddit);

  await expect.poll(async () => (await state(sw)).error?.kind, { timeout: 30_000 }).toBe('schema_changed');
  const row = await state(sw);
  const cursor = row.job?.cursor;
  expect(cursor).not.toBeNull();
  expect(await count(sw)).toBe(100);
  expect(row.failedVersion).toBeTruthy();
  expect(row.backoff).toBeUndefined();

  // Running it again leaves the same state: nothing written, same cursor.
  await hook(sw, 'runSync', 'reddit');
  expect(await count(sw)).toBe(100);
  const again = await state(sw);
  expect(again.error?.kind).toBe('schema_changed');
  expect(again.job?.cursor).toBe(cursor);
  expect(again.failedVersion).toBe(row.failedVersion);
});

test('429 with Retry-After: back-off persisted, resume armed, sync.run starts nothing', async ({
  sw,
  context,
  reddit,
  snapshot,
}) => {
  test.setTimeout(60_000);
  expect(snapshot).toHaveLength(250);
  const app = await openApp(sw, context);
  reddit.rateLimit(120, 1);
  await connectWithSession(sw, context, reddit);

  await expect.poll(async () => (await state(sw)).error?.kind, { timeout: 30_000 }).toBe('rate_limited');
  const row = await state(sw);
  expect(row.backoff?.attempts).toBe(1);
  const wait = row.backoff!.until - Date.now();
  expect(wait).toBeGreaterThan(100_000);
  expect(wait).toBeLessThanOrEqual(132_000);
  expect(row.error?.retryAt).toBe(row.backoff!.until);
  expect(await count(sw)).toBe(100);

  const alarm = await hook<{ scheduledTime: number } | undefined>(sw, 'alarm', 'diggit-resume');
  expect(alarm?.scheduledTime).toBeGreaterThan(Date.now() + 60_000);

  expect(await syncRun(app, 'reddit')).toEqual([]);
  expect(await syncRun(app, 'all')).toEqual([]);
  expect(await count(sw)).toBe(100);
});
