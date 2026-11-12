import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { ConnectorError } from '@/connectors/types';
import { db } from '@/db/db';
import * as capture from '@/sync/capture-session';
import * as store from '@/sync/store';
import { getSyncState, upsertSyncState } from '@/sync/store';

/**
 * The capture session is driven against a hand-rolled fake of the browser APIs it uses (tabs, windows,
 * scripting). The page-side functions it injects are the real ones: the fake runs them against a stub
 * `window`, so the drain and scroll code is exercised, not mocked.
 */

interface FakeTab {
  id: number;
  url: string;
  status: 'complete' | 'loading';
  active: boolean;
  windowId?: number;
}

const KEY = Symbol.for('diggit.capture');
const ORIGIN = 'https://x.example';

const tabs = new Map<number, FakeTab>();
const buffers = new Map<number, unknown[]>();
const registered = new Map<string, { id: string }>();
let nextId = 1;
let scrolls: number[] = [];
let onScroll: ((tabId: number) => void) | null = null;
let windowCalls: Array<Record<string, unknown>> = [];

const originals = {
  tabs: browser.tabs,
  windows: browser.windows,
  scripting: (browser as unknown as { scripting: unknown }).scripting,
};

function entry(seq: number) {
  return { seq, url: `${ORIGIN}/i/api/graphql/abc/Bookmarks?v=${seq}`, status: 200, text: `{"page":${seq}}` };
}

function makeTab(url: string, active: boolean, windowId?: number): FakeTab {
  const tab: FakeTab = { id: nextId++, url, status: 'complete', active, ...(windowId !== undefined ? { windowId } : {}) };
  tabs.set(tab.id, tab);
  return tab;
}

function installFakes(): void {
  const fakeTabs = {
    create: vi.fn(async (props: { url: string; active?: boolean }) => ({ ...makeTab(props.url, props.active ?? true) })),
    get: vi.fn(async (id: number) => {
      const tab = tabs.get(id);
      if (!tab) throw new Error(`No tab with id: ${id}.`);
      return { ...tab };
    }),
    remove: vi.fn(async (ids: number | number[]) => {
      for (const id of Array.isArray(ids) ? ids : [ids]) {
        if (!tabs.has(id)) throw new Error(`No tab with id: ${id}.`);
        tabs.delete(id);
      }
    }),
    query: vi.fn(async () => [...tabs.values()]),
    onRemoved: { addListener: vi.fn() },
  };
  const fakeWindows = {
    create: vi.fn(async (props: Record<string, unknown>) => {
      windowCalls.push(props);
      const windowId = nextId++;
      const tab = makeTab(String(props.url), true, windowId);
      return { id: windowId, tabs: [{ ...tab }] };
    }),
    remove: vi.fn(async (windowId: number) => {
      let found = false;
      for (const tab of [...tabs.values()]) {
        if (tab.windowId === windowId) {
          tabs.delete(tab.id);
          found = true;
        }
      }
      if (!found) throw new Error(`No window with id: ${windowId}.`);
    }),
  };
  const fakeScripting = {
    registerContentScripts: vi.fn(async (scripts: Array<{ id: string }>) => {
      for (const script of scripts) {
        if (registered.has(script.id)) throw new Error(`Duplicate script ID '${script.id}'`);
        registered.set(script.id, script);
      }
    }),
    unregisterContentScripts: vi.fn(async (filter?: { ids?: string[] }) => {
      for (const id of filter?.ids ?? [...registered.keys()]) registered.delete(id);
    }),
    getRegisteredContentScripts: vi.fn(async () => [...registered.values()]),
    executeScript: vi.fn(
      async (injection: { target: { tabId: number }; world?: string; func: (...a: never[]) => unknown; args?: unknown[] }) => {
        const tabId = injection.target.tabId;
        if (!tabs.has(tabId)) throw new Error(`No tab with id: ${tabId}.`);
        const stub = {
          [KEY]: buffers.get(tabId),
          innerHeight: 600,
          scrollBy: () => {
            scrolls.push(tabId);
            onScroll?.(tabId);
          },
        };
        vi.stubGlobal('window', stub);
        try {
          return [{ result: await (injection.func as (...a: unknown[]) => unknown)(...(injection.args ?? [])) }];
        } finally {
          vi.unstubAllGlobals();
        }
      },
    ),
  };
  (browser as unknown as Record<string, unknown>).tabs = fakeTabs;
  (browser as unknown as Record<string, unknown>).windows = fakeWindows;
  (browser as unknown as Record<string, unknown>).scripting = fakeScripting;
}

const spec = (over: Partial<capture.CaptureSpec> = {}): capture.CaptureSpec => ({
  platform: 'x',
  origin: ORIGIN,
  listUrl: `${ORIGIN}/i/bookmarks`,
  hookFile: 'capture/x-hook.js',
  scriptId: 'diggit-capture-x',
  matches: [`${ORIGIN}/i/bookmarks*`],
  mode: 'first-response',
  loginPatterns: [/\/i\/flow\/login/, /\/login/],
  blockedPatterns: [/\/account\/access/, /\/i\/flow\/challenge/],
  stallMs: 60,
  pollMs: 5,
  ...over,
});

const signal = () => new AbortController().signal;
const live = (): FakeTab => [...tabs.values()].at(-1)!;

async function openSession(over: Partial<capture.CaptureSpec> = {}, seed: unknown[] = []) {
  const session = capture.createCaptureSession(spec(over));
  const opened = await session.open(signal());
  const tab = live();
  buffers.set(tab.id, seed);
  return { session, opened, tab };
}

beforeEach(async () => {
  tabs.clear();
  buffers.clear();
  registered.clear();
  nextId = 1;
  scrolls = [];
  onScroll = null;
  windowCalls = [];
  installFakes();
  await db.open();
  await db.syncState.clear();
  await upsertSyncState('x', {
    connected: true,
    job: { id: 'j1', mode: 'backfill', cursor: null, pageIndex: 0, itemsSeen: 0, startedAt: 1 },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  // A held lock must not leak into the next case.
  if (typeof capture.releaseCaptureLock === 'function') capture.releaseCaptureLock('x');
});

afterAll(() => {
  const target = browser as unknown as Record<string, unknown>;
  target.tabs = originals.tabs;
  target.windows = originals.windows;
  target.scripting = originals.scripting;
});

describe('first-response mode', () => {
  it('zero matching responses in first-response mode is stalled, not drained', async () => {
    const { session } = await openSession();
    const result = await session.next(0, signal());
    expect(result).toEqual({ stalled: true, captured: 0 });
    expect(result).not.toHaveProperty('drained');
  });

  it('drained requires at least one captured response', async () => {
    const { session } = await openSession({}, [entry(1)]);
    const first = await session.next(0, signal());
    expect(first).toEqual({ response: entry(1) });
    // Reading is not consuming: the same response comes back from 0.
    expect(await session.next(0, signal())).toEqual({ response: entry(1) });
    // Everything captured has been drained and at least one response was seen.
    expect(await session.next(1, signal())).toEqual({ drained: true });
  });

  it('never scrolls the page', async () => {
    const { session } = await openSession({}, [entry(1)]);
    await session.next(0, signal());
    await session.next(1, signal());
    expect(scrolls).toEqual([]);
  });

  it('opens an inactive tab', async () => {
    const { tab } = await openSession();
    expect(tab.active).toBe(false);
  });

  it('treats the buffer as untrusted: malformed entries are dropped, the rest rebuilt', async () => {
    const { session } = await openSession({}, [{ seq: 'x', url: 1 }, null, { ...entry(2), extra: '<script>' }]);
    const result = await session.next(0, signal());
    expect(result).toEqual({ response: entry(2) });
  });
});

describe('visible-window mode', () => {
  it('opens an unfocused normal window and records its mode', async () => {
    const { tab } = await openSession({ mode: 'visible-window' });
    expect(windowCalls).toHaveLength(1);
    expect(windowCalls[0]).toMatchObject({ type: 'normal', focused: false, state: 'normal' });
    const row = await getSyncState('x');
    expect(row?.session).toMatchObject({ tabId: tab.id, mode: 'visible-window' });
    expect(row?.session?.windowId).toBeDefined();
  });

  it('scrolls one step per call when nothing is buffered and reports a stall with the captured count', async () => {
    const { session, tab } = await openSession({ mode: 'visible-window' }, [entry(1)]);
    onScroll = (tabId) => {
      if (scrolls.length === 1) buffers.get(tabId)!.push(entry(2));
    };
    expect(await session.next(0, signal())).toEqual({ response: entry(1) });
    expect(scrolls).toEqual([]);
    expect(await session.next(1, signal())).toEqual({ response: entry(2) });
    expect(scrolls).toEqual([tab.id]);
    const stalled = await session.next(2, signal());
    expect(stalled).toEqual({ stalled: true, captured: 2 });
    expect(scrolls).toHaveLength(2);
  });

  it('zero matching responses ever captured is a stall with captured 0', async () => {
    const { session } = await openSession({ mode: 'visible-window' });
    expect(await session.next(0, signal())).toEqual({ stalled: true, captured: 0 });
  });
});

describe('login walls', () => {
  it('login redirect wins over stall', async () => {
    const { session, tab } = await openSession();
    tab.url = `${ORIGIN}/i/flow/login`;
    const error = await session.next(0, signal()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConnectorError);
    expect((error as ConnectorError).kind).toBe('auth_required');
  });

  it('a checkpoint url is platform_blocked, not auth_required', async () => {
    const { session, tab } = await openSession();
    tab.url = `${ORIGIN}/account/access`;
    const error = await session.next(0, signal()).catch((e: unknown) => e);
    expect((error as ConnectorError).kind).toBe('platform_blocked');
  });
});

describe('capture lock', () => {
  it('acquireCaptureLock returns false when held', () => {
    expect(capture.acquireCaptureLock('x')).toBe(true);
    expect(capture.acquireCaptureLock('linkedin')).toBe(false);
    expect(() => capture.acquireCaptureLock('linkedin')).not.toThrow();
    capture.releaseCaptureLock('x');
    expect(capture.acquireCaptureLock('linkedin')).toBe(true);
    capture.releaseCaptureLock('linkedin');
  });

  it('releasing a lock another platform holds does nothing', () => {
    expect(capture.acquireCaptureLock('x')).toBe(true);
    capture.releaseCaptureLock('linkedin');
    expect(capture.acquireCaptureLock('linkedin')).toBe(false);
  });
});

describe('account extractor', () => {
  it('runs once after load and returns the string as the session account', async () => {
    const session = capture.createCaptureSession(spec({ accountExtractor: () => '@handle' }));
    expect(await session.open(signal())).toMatchObject({ account: '@handle' });
  });

  it('returns null when the page shows no account', async () => {
    const session = capture.createCaptureSession(spec({ accountExtractor: () => null, stallMs: 20 }));
    expect(await session.open(signal())).toMatchObject({ account: null });
  });

  it('is absent when no extractor is given', async () => {
    const session = capture.createCaptureSession(spec());
    expect((await session.open(signal())).account).toBeUndefined();
  });
});

describe('tab removal and re-attach', () => {
  it('the removed session tab aborts the slice and clears the session', async () => {
    const abortSlice = vi.fn();
    const { session, tab } = await openSession({ abortSlice });
    tabs.delete(tab.id);
    await capture.handleCaptureTabRemoved(tab.id);
    expect(abortSlice).toHaveBeenCalledTimes(1);
    expect((await getSyncState('x'))?.session).toBeUndefined();
    await expect(session.next(0, signal())).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('re-attaches to a live tab with the same epoch after a service-worker restart', async () => {
    const first = await openSession({}, [entry(1)]);
    await first.session.next(0, signal());
    const before = (await getSyncState('x'))?.session;
    expect(before?.captured).toBe(1);

    vi.resetModules();
    const fresh = await import('@/sync/capture-session');
    const again = fresh.createCaptureSession(spec());
    const opened = await again.open(signal());
    expect(opened.epoch).toBe(first.opened.epoch);
    expect(tabs.size).toBe(1);
    expect(await again.next(0, signal())).toEqual({ response: entry(1) });
    expect((await getSyncState('x'))?.session?.captured).toBe(1);
  });

  it('starts a new epoch in a new tab when the session tab is gone', async () => {
    const first = await openSession({}, [entry(1)]);
    tabs.delete(first.tab.id);
    vi.resetModules();
    const fresh = await import('@/sync/capture-session');
    const again = fresh.createCaptureSession(spec());
    const opened = await again.open(signal());
    expect(tabs.size).toBe(1);
    expect(live().id).not.toBe(first.tab.id);
    expect(opened.epoch).toBeGreaterThanOrEqual(first.opened.epoch);
    expect((await getSyncState('x'))?.session?.tabId).toBe(live().id);
  });

  it('a capture stall is not the end of the list: captured counts survive in the stored session', async () => {
    const { session } = await openSession({ mode: 'visible-window' }, [entry(1), entry(2)]);
    await session.next(0, signal());
    expect((await getSyncState('x'))?.session?.captured).toBe(2);
  });
});

// Keep a reference so the store spy below is not tree-shaken by a future import cleanup.
void store;
