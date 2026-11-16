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

  it('without an advance step it runs no scroll step and stalls after stallMs with the captured count', async () => {
    const { session } = await openSession({ mode: 'visible-window' }, [entry(1)]);
    expect(await session.next(0, signal())).toEqual({ response: entry(1) });
    const started = Date.now();
    expect(await session.next(1, signal())).toEqual({ stalled: true, captured: 1 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(50);
    expect(scrolls).toEqual([]);
  });

  describe('advance step', () => {
    const advancesOf = (advance: () => void) =>
      (browser.scripting.executeScript as unknown as { mock: { calls: Array<[{ func: unknown; world?: string; target: { tabId: number } }]> } }).mock.calls
        .map(([injection]) => injection)
        .filter((injection) => injection.func === advance);

    it('runs the spec advance in the ISOLATED world on the first empty poll, never the one-viewport step', async () => {
      const advance = vi.fn();
      const { session, tab } = await openSession({ mode: 'visible-window', advance }, [entry(1)]);
      expect(await session.next(0, signal())).toEqual({ response: entry(1) });
      expect(advance).not.toHaveBeenCalled();
      advance.mockImplementation(() => {
        buffers.get(tab.id)!.push(entry(2));
      });
      expect(await session.next(1, signal())).toEqual({ response: entry(2) });
      const runs = advancesOf(advance);
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ world: 'ISOLATED', target: { tabId: tab.id } });
      expect(scrolls).toEqual([]);
    });

    it('runs again every 2.5 s while no response arrives, and the stall clock still applies', async () => {
      const advance = vi.fn();
      const { session } = await openSession({ mode: 'visible-window', advance, stallMs: 6_000, pollMs: 500 }, [entry(1)]);
      // The first read (and its database write) runs on real timers; only the wait for page 2 is on fake time.
      expect(await session.next(0, signal())).toEqual({ response: entry(1) });
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      try {
        const pending = session.next(1, signal());
        await vi.advanceTimersByTimeAsync(2_400);
        expect(advancesOf(advance)).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(200);
        expect(advancesOf(advance)).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(2_500);
        expect(advancesOf(advance)).toHaveLength(3);
        await vi.advanceTimersByTimeAsync(1_500);
        expect(await pending).toEqual({ stalled: true, captured: 1 });
        expect(scrolls).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('a failed injection (the tab is navigating) is ignored for that step', async () => {
      const advance = vi.fn();
      const { session } = await openSession({ mode: 'visible-window', advance }, [entry(1)]);
      const scripting = browser.scripting as unknown as { executeScript: (injection: { func: unknown }) => Promise<unknown> };
      const inner = scripting.executeScript;
      scripting.executeScript = vi.fn(async (injection: { func: unknown }) => {
        if (injection.func === advance) throw new Error('Frame was removed');
        return inner(injection);
      });
      expect(await session.next(1, signal())).toEqual({ stalled: true, captured: 1 });
    });

    it('a first-response session runs neither the advance nor a scroll step', async () => {
      const advance = vi.fn();
      const { session } = await openSession({ mode: 'first-response', advance }, [entry(1)]);
      await session.next(0, signal());
      expect(await session.next(1, signal())).toEqual({ drained: true });
      expect(advance).not.toHaveBeenCalled();
      expect(advancesOf(advance)).toHaveLength(0);
      expect(scrolls).toEqual([]);
    });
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

describe('dispose', () => {
  it('keeps the session for a more end and the next slice adopts the same tab and epoch', async () => {
    const { session, opened, tab } = await openSession({}, [entry(1)]);
    await session.dispose('more');
    expect(tabs.has(tab.id)).toBe(true);
    expect((await getSyncState('x'))?.session?.tabId).toBe(tab.id);
    expect(registered.has('diggit-capture-x')).toBe(true);

    const next = capture.createCaptureSession(spec());
    expect((await next.open(signal())).epoch).toBe(opened.epoch);
    expect(tabs.size).toBe(1);
  });

  it.each(['done', 'error', 'aborted'] as const)('closes the tab, unregisters the script and clears the session on %s', async (status) => {
    const { session, tab } = await openSession();
    await session.dispose(status);
    expect(tabs.has(tab.id)).toBe(false);
    expect(registered.has('diggit-capture-x')).toBe(false);
    expect((await getSyncState('x'))?.session).toBeUndefined();
    // A done or error end leaves the walk's own bookkeeping to the engine.
    expect((await getSyncState('x'))?.job?.id).toBe('j1');
  });

  it("dispose's own close is not a lost session", async () => {
    const { session, tab } = await openSession();
    await session.dispose('done');
    await capture.handleCaptureTabRemoved(tab.id);
    const row = await getSyncState('x');
    expect(row?.job?.id).toBe('j1');
    expect(row?.lastSyncedAt).toBeUndefined();
  });

  it('a handle that never opened a session closes nothing', async () => {
    const owner = await openSession();
    const other = capture.createCaptureSession(spec());
    await other.dispose('leased');
    expect(tabs.has(owner.tab.id)).toBe(true);
  });
});

describe('lost session', () => {
  it('closed window ends the walk without an error', async () => {
    const recordError = vi.spyOn(store, 'recordError');
    const endWalk = vi.spyOn(store, 'endCaptureWalk');
    const abortSlice = vi.fn();
    const { session, tab } = await openSession({ mode: 'visible-window', abortSlice }, [entry(1)]);

    tabs.delete(tab.id);
    await capture.handleCaptureTabRemoved(tab.id);
    expect(abortSlice).toHaveBeenCalledTimes(1);
    // The slice is still running: the walk ends when its cleanup runs, not before.
    expect(endWalk).not.toHaveBeenCalled();

    await session.dispose('aborted');
    expect(endWalk).toHaveBeenCalledTimes(1);
    expect(recordError).not.toHaveBeenCalled();
    const row = await getSyncState('x');
    expect(row?.job).toBeUndefined();
    expect(row?.session).toBeUndefined();
    expect(row?.error).toBeUndefined();
    expect(row?.consecutiveFailures).toBeUndefined();
    expect(row?.lastSyncedAt).toBeGreaterThan(0);
    expect(registered.has('diggit-capture-x')).toBe(false);
  });

  it("closing the tab of a visible session ends the walk with visible true and leaves the 'window_closed' note", async () => {
    const endWalk = vi.spyOn(store, 'endCaptureWalk');
    const { session, tab } = await openSession({ mode: 'visible-window' }, [entry(1)]);
    tabs.delete(tab.id);
    await capture.handleCaptureTabRemoved(tab.id);
    await session.dispose('aborted');
    expect(endWalk).toHaveBeenCalledWith('x', expect.any(Number), { visible: true });
    expect((await getSyncState('x'))?.partialImport).toMatchObject({ lists: [], reason: 'window_closed' });
  });

  it('a lost first-response session ends the walk with visible false and leaves no note', async () => {
    const endWalk = vi.spyOn(store, 'endCaptureWalk');
    const { session, tab } = await openSession({ mode: 'first-response' }, [entry(1)]);
    tabs.delete(tab.id);
    await capture.handleCaptureTabRemoved(tab.id);
    await session.dispose('aborted');
    expect(endWalk).toHaveBeenCalledWith('x', expect.any(Number), { visible: false });
    expect((await getSyncState('x'))?.partialImport).toBeUndefined();
  });

  it('a stored visible session closed while no slice ran ends its walk with visible true', async () => {
    const { session, tab } = await openSession({ mode: 'visible-window' }, [entry(1)]);
    await session.dispose('more');
    tabs.delete(tab.id);
    await capture.handleCaptureTabRemoved(tab.id);
    expect((await getSyncState('x'))?.partialImport?.reason).toBe('window_closed');
  });

  it('with no slice running a removed session tab ends the walk at once', async () => {
    const { session, tab } = await openSession({}, [entry(1)]);
    await session.dispose('more');
    tabs.delete(tab.id);
    await capture.handleCaptureTabRemoved(tab.id);
    const row = await getSyncState('x');
    expect(row?.job).toBeUndefined();
    expect(row?.session).toBeUndefined();
    expect(row?.error).toBeUndefined();
    expect(row?.lastSyncedAt).toBeGreaterThan(0);
  });

  it('a stored session closed while no worker ran ends its walk too', async () => {
    const { tab } = await openSession();
    vi.resetModules();
    const fresh = await import('@/sync/capture-session');
    tabs.delete(tab.id);
    await fresh.handleCaptureTabRemoved(tab.id);
    const row = await getSyncState('x');
    expect(row?.job).toBeUndefined();
    expect(row?.session).toBeUndefined();
    expect(row?.lastSyncedAt).toBeGreaterThan(0);
  });

  it('ignores a tab that is not a capture tab', async () => {
    await openSession();
    await capture.handleCaptureTabRemoved(9999);
    expect((await getSyncState('x'))?.job?.id).toBe('j1');
    expect((await getSyncState('x'))?.session).toBeDefined();
  });

  it('ends only the platform whose tab was closed', async () => {
    await upsertSyncState('linkedin', {
      connected: true,
      job: { id: 'j2', mode: 'backfill', cursor: null, pageIndex: 0, itemsSeen: 0, startedAt: 1 },
    });
    const x = await openSession();
    const linkedin = capture.createCaptureSession(
      spec({ platform: 'linkedin', scriptId: 'diggit-capture-linkedin', matches: [`${ORIGIN}/saved*`] }),
    );
    await linkedin.open(signal());
    tabs.delete(x.tab.id);
    await capture.handleCaptureTabRemoved(x.tab.id);
    await x.session.dispose('aborted');
    expect((await getSyncState('x'))?.job).toBeUndefined();
    expect((await getSyncState('linkedin'))?.job?.id).toBe('j2');
    expect((await getSyncState('linkedin'))?.session).toBeDefined();
  });
});

describe('closeCaptureSession', () => {
  it('closeCaptureSession is idempotent', async () => {
    const { tab } = await openSession({ mode: 'visible-window' });
    await capture.closeCaptureSession('x');
    expect(tabs.has(tab.id)).toBe(false);
    expect(registered.has('diggit-capture-x')).toBe(false);
    expect((await getSyncState('x'))?.session).toBeUndefined();
    await expect(capture.closeCaptureSession('x')).resolves.toBeUndefined();
    await expect(capture.closeCaptureSession('linkedin')).resolves.toBeUndefined();
    // Closing a session is not a lost session: the job is left for the disconnect to clear.
    expect((await getSyncState('x'))?.job?.id).toBe('j1');
    expect((await getSyncState('x'))?.lastSyncedAt).toBeUndefined();
  });

  it('closes a session kept between slices', async () => {
    const { session, tab } = await openSession();
    await session.dispose('more');
    await capture.closeCaptureSession('x');
    expect(tabs.has(tab.id)).toBe(false);
    expect((await getSyncState('x'))?.session).toBeUndefined();
  });

  it('closes a session left by a dead service worker from its stored row', async () => {
    const { tab } = await openSession({ mode: 'visible-window' });
    vi.resetModules();
    const fresh = await import('@/sync/capture-session');
    await fresh.closeCaptureSession('x');
    expect(tabs.has(tab.id)).toBe(false);
    expect((await getSyncState('x'))?.session).toBeUndefined();
  });
});

describe('reapCaptureSessions', () => {
  it('unregisters every diggit- script and leaves other scripts alone', async () => {
    registered.set('diggit-capture-x', { id: 'diggit-capture-x' });
    registered.set('diggit-capture-linkedin', { id: 'diggit-capture-linkedin' });
    registered.set('someone-elses', { id: 'someone-elses' });
    await capture.reapCaptureSessions();
    expect([...registered.keys()]).toEqual(['someone-elses']);
  });

  it('closes the tab of a stored session whose platform holds no live lease', async () => {
    const { tab } = await openSession({ mode: 'visible-window' });
    vi.resetModules();
    const fresh = await import('@/sync/capture-session');
    await fresh.reapCaptureSessions();
    expect(tabs.has(tab.id)).toBe(false);
    const row = await getSyncState('x');
    expect(row?.session).toBeUndefined();
    // The walk it carried is over: left behind, an automatic run would replace the job and lose the fact
    // that a walk was cut short, so the reaper ends it and leaves the 'window_closed' note.
    expect(row?.job).toBeUndefined();
    expect(row?.partialImport).toMatchObject({ lists: [], reason: 'window_closed' });
    expect(row?.error).toBeUndefined();
  });

  it("leaves another transport's job alone: a YouTube backfill keeps its cursor", async () => {
    await upsertSyncState('youtube', {
      connected: true,
      job: { id: 'yt', mode: 'backfill', cursor: 'abc', pageIndex: 3, itemsSeen: 60, startedAt: 1 },
      session: { tabId: 99, epoch: 1, startedAt: 1, mode: 'first-response' },
    });
    tabs.set(99, { id: 99, url: 'https://www.youtube.com/robots.txt', status: 'complete', active: false });
    await capture.reapCaptureSessions();
    const row = await getSyncState('youtube');
    expect(row?.session).toBeUndefined();
    expect(row?.job?.id).toBe('yt');
  });

  it('keeps the tab of a session whose lease is still live so a quick restart re-attaches', async () => {
    const { tab } = await openSession();
    await upsertSyncState('x', { lease: { holder: 'h', swId: 'dead-sw', expiresAt: Date.now() + 30_000 } });
    vi.resetModules();
    const fresh = await import('@/sync/capture-session');
    await fresh.reapCaptureSessions();
    expect(tabs.has(tab.id)).toBe(true);
    expect((await getSyncState('x'))?.session?.tabId).toBe(tab.id);
    const again = fresh.createCaptureSession(spec());
    expect(await again.open(signal())).toMatchObject({ epoch: (await getSyncState('x'))?.session?.epoch });
    expect(registered.has('diggit-capture-x')).toBe(true);
  });

  it('a stored session whose tab no longer exists ends its walk quietly', async () => {
    const { tab } = await openSession();
    tabs.delete(tab.id);
    vi.resetModules();
    const fresh = await import('@/sync/capture-session');
    await fresh.reapCaptureSessions();
    const row = await getSyncState('x');
    expect(row?.job).toBeUndefined();
    expect(row?.session).toBeUndefined();
    expect(row?.error).toBeUndefined();
    expect(row?.lastSyncedAt).toBeGreaterThan(0);
  });

  it('a lock left by a dead service worker is cleared', async () => {
    expect(capture.acquireCaptureLock('x')).toBe(true);
    expect(capture.acquireCaptureLock('linkedin')).toBe(false);
    await capture.reapCaptureSessions();
    expect(capture.acquireCaptureLock('linkedin')).toBe(true);
    capture.releaseCaptureLock('linkedin');
  });

  it('never throws when the browser APIs refuse', async () => {
    (browser as unknown as { scripting: { getRegisteredContentScripts: () => Promise<never> } }).scripting.getRegisteredContentScripts = async () => {
      throw new Error('refused');
    };
    await openSession();
    vi.spyOn(browser.tabs, 'remove').mockRejectedValue(new Error('already closed'));
    await expect(capture.reapCaptureSessions()).resolves.toBeUndefined();
  });
});

describe('dom source: the Show more results loop', () => {
  /** A stand-in saved-posts page: how many cards it shows, whether the button is there, and what a click does. */
  interface DomPage {
    cards: number;
    button: boolean;
    clicks: number;
    onClick: () => void;
  }

  let page: DomPage;

  const card = (n: number) => ({ urn: `urn:li:activity:${n}`, author: `Author ${n}`, text: `post ${n}`, kind: 'post' });
  const extractor = vi.fn((from: number) => ({
    source: 'dom',
    cards: Array.from({ length: Math.max(0, page.cards - from) }, (_, i) => card(from + i + 1)),
    total: page.cards,
    moreButton: page.button,
    endMarker: false,
    emptyState: false,
  }));
  const advance = vi.fn(() => {
    if (!page.button) return { present: false, clicked: false };
    page.clicks += 1;
    page.onClick();
    return { present: true, clicked: true };
  });

  const domSpec = (over: Partial<capture.CaptureSpec> = {}): Partial<capture.CaptureSpec> => ({
    platform: 'linkedin',
    scriptId: 'diggit-capture-linkedin',
    hookFile: 'capture/linkedin-hook.js',
    mode: 'visible-window',
    domExtractor: extractor,
    domAdvance: advance,
    advanceWaitMs: { minMs: 2_000, maxMs: 2_000 },
    stallMs: 20_000,
    pollMs: 500,
    ...over,
  });

  /** Tracks a pending next() call so fake time can be advanced until it settles. */
  function track<T>(promise: Promise<T>) {
    const state: { done: boolean; value?: T } = { done: false };
    void promise.then((value) => {
      state.done = true;
      state.value = value;
    });
    return state;
  }

  /** Advances fake time in steps until the call settles or `ms` has passed; yields real turns so database writes finish. */
  async function advanceUntil(state: { done: boolean }, ms: number, step = 500): Promise<void> {
    for (let elapsed = 0; elapsed < ms && !state.done; elapsed += step) {
      await vi.advanceTimersByTimeAsync(step);
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  beforeEach(() => {
    page = { cards: 10, button: true, clicks: 0, onClick: () => undefined };
    extractor.mockClear();
    advance.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function openDom(over: Partial<capture.CaptureSpec> = {}) {
    const opened = await openSession(domSpec(over));
    const first = await opened.session.next(0, signal());
    // The first call returned the initial cards on real timers; everything after runs on fake time.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    return { ...opened, first };
  }

  const textOf = (result: Awaited<ReturnType<capture.CaptureSessionHandle['next']>>) =>
    JSON.parse((result as { response: { text: string } }).response.text) as {
      cards: unknown[];
      total: number;
      moreButton: boolean;
      endSettled?: boolean;
    };

  it('the first next() returns the initial cards without a click', async () => {
    const { first } = await openDom();
    expect(textOf(first).cards).toHaveLength(10);
    expect(page.clicks).toBe(0);
    expect(advance).not.toHaveBeenCalled();
    expect(extractor).toHaveBeenCalledWith(0);
  });

  it('asks the extractor only for the cards after those already delivered', async () => {
    const { session } = await openDom();
    page.onClick = () => {
      page.cards = 15;
    };
    const pending = track(session.next(1, signal()));
    await advanceUntil(pending, 5_000);
    expect(pending.done).toBe(true);
    expect(textOf(pending.value!).cards).toHaveLength(5);
    expect(extractor).toHaveBeenLastCalledWith(10);
  });

  it('clicks once per wait and never a third time when nothing loads', async () => {
    const { session } = await openDom();
    const pending = track(session.next(1, signal()));
    await advanceUntil(pending, 1_500);
    expect(page.clicks).toBe(1);
    await advanceUntil(pending, 1_000);
    // The wait (2 s) ended with no new cards: a second click.
    expect(page.clicks).toBe(2);
    await advanceUntil(pending, 12_000);
    expect(page.clicks).toBe(2);
    await advanceUntil(pending, 10_000);
    expect(pending.done).toBe(true);
    expect(pending.value).toEqual({ stalled: true, captured: 1 });
    expect(page.clicks).toBe(2);
  });

  it('a pending click keeps the end unsettled', async () => {
    const { session } = await openDom();
    // The button is hidden while the batch loads, and the batch never arrives.
    page.onClick = () => {
      page.button = false;
    };
    const pending = track(session.next(1, signal()));
    await advanceUntil(pending, 3_000);
    expect(page.clicks).toBe(1);
    // Twice the settle time passes with the button still gone: this is a loading batch, never the end.
    await advanceUntil(pending, 10_000);
    expect(pending.done).toBe(false);
    // Only the stall limit ends it, as a stall.
    await advanceUntil(pending, 10_000);
    expect(pending.done).toBe(true);
    expect(pending.value).toEqual({ stalled: true, captured: 1 });
  });

  it('a pending click clears when its cards arrive; the button then stays absent for 5 s and the settled end follows', async () => {
    const { session } = await openDom();
    page.onClick = () => {
      page.button = false;
      setTimeout(() => {
        page.cards = 15;
      }, 3_000);
    };
    const batch = track(session.next(1, signal()));
    await advanceUntil(batch, 8_000);
    expect(batch.done).toBe(true);
    expect(textOf(batch.value!).cards).toHaveLength(5);
    expect(page.clicks).toBe(1);

    const end = track(session.next(2, signal()));
    await advanceUntil(end, 4_000);
    expect(end.done).toBe(false);
    await advanceUntil(end, 3_000);
    expect(end.done).toBe(true);
    const body = textOf(end.value!);
    expect(body).toMatchObject({ cards: [], total: 15, moreButton: false, endSettled: true });
    expect(page.clicks).toBe(1);
  });

  it('the button absent for 5 s with no pending click gives the settled end', async () => {
    page.button = false;
    const { session } = await openDom();
    const end = track(session.next(1, signal()));
    await advanceUntil(end, 4_000);
    expect(end.done).toBe(false);
    await advanceUntil(end, 2_000);
    expect(end.done).toBe(true);
    expect(textOf(end.value!)).toMatchObject({ cards: [], moreButton: false, endSettled: true });
    expect(page.clicks).toBe(0);
  });

  it('a page that never shows a card is a stall, never an end', async () => {
    page = { cards: 0, button: false, clicks: 0, onClick: () => undefined };
    const opened = await openSession(domSpec());
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const pending = track(opened.session.next(0, signal()));
    await advanceUntil(pending, 30_000);
    expect(pending.value).toEqual({ stalled: true, captured: 0 });
  });

  it('a spec with a dom extractor and a hook file never registers a content script', async () => {
    const { first } = await openDom();
    expect(first).toHaveProperty('response');
    expect(browser.scripting.registerContentScripts).not.toHaveBeenCalled();
    expect(registered.size).toBe(0);
  });

  it('the page is never scrolled: the dom source has no scroll step', async () => {
    const { session } = await openDom();
    const pending = track(session.next(1, signal()));
    await advanceUntil(pending, 30_000);
    expect(scrolls).toEqual([]);
  });
});

describe('linkedinShowMore: the only click Diggit makes on LinkedIn', () => {
  interface FakeButton {
    textContent: string;
    disabled?: boolean;
    classList: { contains(name: string): boolean };
    getAttribute(name: string): string | null;
    getClientRects(): { length: number };
    click: ReturnType<typeof vi.fn>;
  }

  const LOAD = 'scaffold-finite-scroll__load-button';

  function button(text: string, classes: string[] = [], over: Partial<FakeButton> = {}): FakeButton {
    return {
      textContent: text,
      classList: { contains: (name) => classes.includes(name) },
      getAttribute: () => null,
      getClientRects: () => ({ length: 1 }),
      click: vi.fn(),
      ...over,
    };
  }

  function stub(buttons: FakeButton[]): void {
    vi.stubGlobal('document', { querySelectorAll: (selector: string) => (selector === 'button' ? buttons : []) });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('clicks only the button whose whole text is "Show more results", never the decoys', async () => {
    const { linkedinShowMore } = await import('@/connectors/linkedin/dom-extract');
    const decoys = [button('…see more'), button('Unsave'), button('Show more results from this author'), button('React')];
    const target = button('  Show   more\n results ', [LOAD]);
    stub([...decoys, target]);
    expect(linkedinShowMore()).toEqual({ present: true, clicked: true });
    expect(target.click).toHaveBeenCalledTimes(1);
    for (const decoy of decoys) expect(decoy.click).not.toHaveBeenCalled();
  });

  it('clicks nothing when the button is hidden, disabled or absent', async () => {
    const { linkedinShowMore } = await import('@/connectors/linkedin/dom-extract');
    const hidden = button('Show more results', [LOAD], { getClientRects: () => ({ length: 0 }) });
    const disabled = button('Show more results', [LOAD], { disabled: true });
    stub([hidden, disabled, button('Unsave')]);
    expect(linkedinShowMore()).toEqual({ present: false, clicked: false });
    expect(hidden.click).not.toHaveBeenCalled();
    expect(disabled.click).not.toHaveBeenCalled();
  });

  it('keeps only the load-button class when several buttons match, and clicks nothing when still ambiguous', async () => {
    const { linkedinShowMore } = await import('@/connectors/linkedin/dom-extract');
    const plain = button('Show more results');
    const load = button('Show more results', [LOAD]);
    stub([plain, load]);
    expect(linkedinShowMore()).toEqual({ present: true, clicked: true });
    expect(load.click).toHaveBeenCalledTimes(1);
    expect(plain.click).not.toHaveBeenCalled();

    const twoPlain = [button('Show more results'), button('show more results')];
    stub(twoPlain);
    expect(linkedinShowMore()).toEqual({ present: true, clicked: false });
    const twoLoad = [button('Show more results', [LOAD]), button('Show more results', [LOAD])];
    stub(twoLoad);
    expect(linkedinShowMore()).toEqual({ present: true, clicked: false });
    for (const b of [...twoPlain, ...twoLoad]) expect(b.click).not.toHaveBeenCalled();
  });

  it('its source makes no request and builds no event', async () => {
    const { linkedinShowMore } = await import('@/connectors/linkedin/dom-extract');
    const source = linkedinShowMore.toString();
    expect(source).not.toMatch(/fetch|XMLHttpRequest|sendBeacon|dispatchEvent|createEvent|MouseEvent|\.focus\(/);
  });
});
