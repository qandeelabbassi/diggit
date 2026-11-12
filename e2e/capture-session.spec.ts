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
});
