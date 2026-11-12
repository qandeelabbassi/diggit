import type { BrowserContext, Worker } from '@playwright/test';
import { startFakeX, X_COOKIE, type FakeX } from './fake-x-server';
import { expect, test as base } from './fixtures';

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

interface Drained {
  response?: { seq: number; url: string; status: number; text: string };
  drained?: true;
  stalled?: true;
  captured?: number;
  error?: { name: string; kind: string | null; message: string };
}

const test = base.extend<{ fakeX: FakeX }>({
  // eslint-disable-next-line no-empty-pattern
  fakeX: async ({}, use) => {
    const fake = await startFakeX();
    await use(fake);
    await fake.close();
  },
});

async function setCookie(context: BrowserContext, fake: FakeX): Promise<void> {
  await context.addCookies([
    { name: X_COOKIE, value: 'e2e', domain: fake.host, path: '/', expires: Math.floor(Date.now() / 1000) + 86_400 },
  ]);
}

test.describe('capture session (S4)', () => {
  test('reads the first Bookmarks response in an inactive tab and drains it twice', async ({ context, sw, fakeX }) => {
    await setCookie(context, fakeX);
    // A normal window is already open (the blank page), so the capture tab is added to it, inactive.
    await context.newPage();

    await call(sw, 'captureOpen', { origin: fakeX.origin, mode: 'first-response', seedJob: true });

    const first = await call<Drained>(sw, 'captureNext', 0);
    expect(first.response?.seq).toBe(1);
    expect(first.response?.text).toContain('bookmark_timeline_v2');

    const tab = await call<{ active: boolean; url: string }>(sw, 'captureTab');
    expect(tab.active).toBe(false);
    expect(tab.url).toContain('/i/bookmarks');

    // Draining never removes entries: reading again from 0 returns the same response.
    const again = await call<Drained>(sw, 'captureNext', 0);
    expect(again.response?.seq).toBe(1);
    expect(again.response?.text).toBe(first.response?.text);

    // Everything read: a first-response read is drained, never an end of list.
    const done = await call<Drained>(sw, 'captureNext', 1);
    expect(done).toEqual({ drained: true });

    // Diggit asked for nothing itself: every request the fake saw is the page's own GET.
    fakeX.assertReadOnly();
    expect(fakeX.requests().filter((r) => r.path.endsWith('/Bookmarks'))).toHaveLength(1);
  });

  test('a visible-window read scrolls the list through two more responses and records its mode', async ({ context, sw, fakeX }) => {
    await setCookie(context, fakeX);
    await context.newPage();
    await call(sw, 'captureOpen', { origin: fakeX.origin, mode: 'visible-window', seedJob: true });

    const tab = await call<{ session: { mode: string; windowId?: number } }>(sw, 'captureTab');
    expect(tab.session.mode).toBe('visible-window');
    expect(tab.session.windowId).toBeDefined();

    const first = await call<Drained>(sw, 'captureNext', 0);
    expect(first.response?.seq).toBe(1);
    // Nothing more is buffered, so this call performs one scroll step and waits for the page's own request.
    const second = await call<Drained>(sw, 'captureNext', 1);
    expect(second.response?.seq).toBe(2);
    const third = await call<Drained>(sw, 'captureNext', 2);
    expect(third.response?.seq).toBe(3);
    expect(second.response?.text).toContain('cursor-bottom-2');

    fakeX.assertReadOnly();
    await call(sw, 'captureDispose', 'done');
  });

  test('without the platform cookie the read is auth_required, not a stall', async ({ context, sw, fakeX }) => {
    await context.newPage();
    await call(sw, 'captureOpen', { origin: fakeX.origin, mode: 'first-response', seedJob: true });
    const result = await call<Drained>(sw, 'captureNext', 0);
    expect(result.error?.kind).toBe('auth_required');
    expect(result.stalled).toBeUndefined();
    await call(sw, 'captureDispose', 'error');
  });

  test('a page that loads but never makes a Bookmarks request is a stall with captured 0, never drained', async ({ context, sw, fakeX }) => {
    await setCookie(context, fakeX);
    fakeX.noBookmarksRequest(true);
    await context.newPage();
    await call(sw, 'captureOpen', { origin: fakeX.origin, mode: 'first-response', seedJob: true, stallMs: 1500 });
    const result = await call<Drained>(sw, 'captureNext', 0);
    expect(result).toEqual({ stalled: true, captured: 0 });
    expect(result.drained).toBeUndefined();
    await call(sw, 'captureDispose', 'error');
  });

  test('closing the capture window mid-walk ends the walk quietly: no error, no strike', async ({ context, sw, fakeX }) => {
    await setCookie(context, fakeX);
    await context.newPage();
    await call(sw, 'captureOpen', { origin: fakeX.origin, mode: 'visible-window', seedJob: true });
    const first = await call<Drained>(sw, 'captureNext', 0);
    expect(first.response?.seq).toBe(1);

    const capturePage = context.pages().find((page) => page.url().includes('/i/bookmarks'));
    expect(capturePage).toBeDefined();
    await capturePage!.close();

    await expect.poll(async () => (await call<{ lost: boolean }>(sw, 'captureState')).lost, { timeout: 10_000 }).toBe(true);
    // The running slice sees an aborted session; the runtime's cleanup then ends the walk.
    const after = await call<Drained>(sw, 'captureNext', 1);
    expect(after.error?.name).toBe('AbortError');
    await call(sw, 'captureDispose', 'aborted');

    const state = await call<{
      session: unknown;
      job: unknown;
      error: unknown;
      lastSyncedAt: number | null;
      consecutiveFailures: number;
      scriptIds: string[];
    }>(sw, 'captureState');
    expect(state.session).toBeNull();
    expect(state.job).toBeNull();
    expect(state.error).toBeNull();
    expect(state.consecutiveFailures).toBe(0);
    expect(state.lastSyncedAt).not.toBeNull();
    expect(state.scriptIds).not.toContain('diggit-capture-x');
  });

  const capturePages = (context: BrowserContext) => context.pages().filter((page) => page.url().includes('/i/bookmarks'));

  test('the reaper removes what a killed service worker leaves: the hook, the tab and the stored session', async ({ context, sw, fakeX }) => {
    await setCookie(context, fakeX);
    await context.newPage();
    await call(sw, 'captureOrphan', fakeX.origin);
    await expect.poll(() => capturePages(context).length).toBe(1);
    expect((await call<{ scriptIds: string[] }>(sw, 'captureState')).scriptIds).toContain('diggit-capture-x');

    await call(sw, 'captureReap');

    await expect.poll(() => capturePages(context).length).toBe(0);
    const state = await call<{ session: unknown; scriptIds: string[]; error: unknown }>(sw, 'captureState');
    expect(state.session).toBeNull();
    expect(state.scriptIds).not.toContain('diggit-capture-x');
    expect(state.error).toBeNull();
  });

  test('closing a session (a disconnect) closes its window and unregisters its hook, even between slices', async ({ context, sw, fakeX }) => {
    await setCookie(context, fakeX);
    await context.newPage();
    await call(sw, 'captureOpen', { origin: fakeX.origin, mode: 'visible-window', seedJob: true });
    await call<Drained>(sw, 'captureNext', 0);
    // A 'more' end keeps the window for the next slice...
    await call(sw, 'captureDispose', 'more');
    expect(capturePages(context)).toHaveLength(1);

    // ...and a disconnect between slices still closes it.
    await call(sw, 'captureClose');
    await expect.poll(() => capturePages(context).length).toBe(0);
    const state = await call<{ session: unknown; scriptIds: string[]; lastSyncedAt: number | null }>(sw, 'captureState');
    expect(state.session).toBeNull();
    expect(state.scriptIds).not.toContain('diggit-capture-x');
    // Closing is not a lost session: nothing is recorded.
    expect(state.lastSyncedAt).toBeNull();
    await call(sw, 'captureClose');
  });
});
