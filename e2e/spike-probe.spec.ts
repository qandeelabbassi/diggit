import { startFakeReddit, SESSION_COOKIE, type FakeReddit, type SavedChild } from './fake-reddit-server';
import { expect, test as base } from './fixtures';
import type { BrowserContext, Worker } from '@playwright/test';

type Summary = {
  error?: string;
  errorKind?: string;
  status?: number;
  contentType?: string;
  redirected?: boolean;
  finalPath?: string;
  headersPresent?: Record<string, boolean>;
  topLevelKeys?: string[];
  dataKeys?: string[];
  childCount?: number;
  firstChild?: { kind: string; keys: string[] };
  afterKind?: string;
};
type Report = { transport: string; me: Summary; saved?: Summary; walk?: { requests: number; totalChildren: number; endedWithNullAfter: boolean; pastEnd?: Summary } };
type ProbeOptions = { transport: 'sw-fetch' | 'tab-fetch'; walk?: boolean; paceMs?: number };

const probe = (sw: Worker, options: ProbeOptions): Promise<Report> =>
  sw.evaluate(
    (opts) =>
      (globalThis as unknown as { diggitTestHooks: { probeReddit(o: unknown): Promise<unknown> } }).diggitTestHooks.probeReddit(
        opts,
      ) as Promise<Report>,
    options,
  );

const setOrigin = (sw: Worker, url: string) =>
  sw.evaluate(
    (value) =>
      (globalThis as unknown as { diggitTestHooks: { setRedditOrigin(v: string): Promise<void> } }).diggitTestHooks.setRedditOrigin(value),
    url,
  );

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
    // The probe is read-only: only allowed GETs reached the server and its list is unchanged.
    reddit.assertReadOnly(snapshot);
    expect(reddit.requests().length).toBeGreaterThan(0);
  },
});

async function addSession(context: BrowserContext, host: string): Promise<void> {
  await context.addCookies([
    { name: SESSION_COOKIE, value: 'e2e-session', domain: host, path: '/', expires: Math.floor(Date.now() / 1000) + 86_400 },
  ]);
}

const EXPECTED_ME_KEYS = ['kind', 'data'];

test('sw-fetch: the service worker request carries the session cookie', async ({ sw, context, reddit, snapshot }) => {
  expect(snapshot).toHaveLength(250);
  await addSession(context, reddit.host);
  await setOrigin(sw, reddit.origin);

  const report = await probe(sw, { transport: 'sw-fetch' });

  expect(report.me.status).toBe(200);
  expect(report.me.contentType).toContain('json');
  expect(report.me.topLevelKeys).toEqual(EXPECTED_ME_KEYS);
  expect(report.saved?.status).toBe(200);
  expect(report.saved?.finalPath).toBe('/user/{name}/saved.json');
  expect(report.saved?.dataKeys).toEqual(['after', 'before', 'dist', 'children']);
  expect(report.saved?.childCount).toBe(100);
  expect(report.saved?.afterKind).toBe('fullname');
  expect(['t1', 't3']).toContain(report.saved?.firstChild?.kind);

  const meRequest = reddit.requests().find((request) => request.path === '/api/me.json');
  expect(meRequest, 'the server saw a me.json request').toBeDefined();
  expect(meRequest?.cookiePresent, 'the SW request carried the cookie').toBe(true);
  test.info().annotations.push(
    { type: 'sw-fetch Origin', description: String(meRequest?.origin) },
    { type: 'sw-fetch Sec-Fetch-Site', description: String(meRequest?.secFetchSite) },
  );
});

test('sw-fetch: walk pages to the end and reports the request past it', async ({ sw, context, reddit, snapshot }) => {
  expect(snapshot).toHaveLength(250);
  await addSession(context, reddit.host);
  await setOrigin(sw, reddit.origin);

  const report = await probe(sw, { transport: 'sw-fetch', walk: true, paceMs: 0 });

  expect(report.walk?.requests).toBe(3);
  expect(report.walk?.totalChildren).toBe(250);
  expect(report.walk?.endedWithNullAfter).toBe(true);
  expect(report.walk?.pastEnd?.status).toBe(200);
});

test('tab-fetch: the same keys are reported through a tab on the origin', async ({ sw, context, reddit, snapshot }) => {
  expect(snapshot).toHaveLength(250);
  await addSession(context, reddit.host);
  await setOrigin(sw, reddit.origin);

  const page = await context.newPage();
  await page.goto(`${reddit.origin}/`);

  const report = await probe(sw, { transport: 'tab-fetch' });

  expect(report.me.status).toBe(200);
  expect(report.me.topLevelKeys).toEqual(EXPECTED_ME_KEYS);
  expect(report.saved?.status).toBe(200);
  expect(report.saved?.dataKeys).toEqual(['after', 'before', 'dist', 'children']);
  expect(report.saved?.childCount).toBe(100);
  expect(report.saved?.afterKind).toBe('fullname');
  expect(['t1', 't3']).toContain(report.saved?.firstChild?.kind);
  expect(report.saved?.headersPresent).toEqual({
    retryAfter: false,
    rateLimitRemaining: false,
    rateLimitUsed: false,
    rateLimitReset: false,
  });

  const meRequest = reddit.requests().findLast((request) => request.path === '/api/me.json');
  expect(meRequest?.cookiePresent, 'the tab request carried the cookie').toBe(true);
  test.info().annotations.push(
    { type: 'tab-fetch Origin', description: String(meRequest?.origin) },
    { type: 'tab-fetch Sec-Fetch-Site', description: String(meRequest?.secFetchSite) },
  );
});

test('tab-fetch: a missing tab is a transport problem, never a login problem', async ({ sw, context, reddit, snapshot }) => {
  expect(snapshot).toHaveLength(250);
  await addSession(context, reddit.host);
  await setOrigin(sw, reddit.origin);

  // One request is needed so the afterEach "requests reached the server" check has a baseline.
  const open = await context.newPage();
  await open.goto(`${reddit.origin}/`);
  await open.close();

  const report = await probe(sw, { transport: 'tab-fetch' });

  expect(report.me.error).toBe('no-reddit-tab');
  expect(report.me.errorKind).toBe('network');
  expect(report.me.status).toBeUndefined();
  expect(report.saved).toBeUndefined();
});
