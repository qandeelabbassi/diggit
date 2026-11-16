import { beforeEach, describe, expect, it } from 'vitest';
import type { Connector, NormalizedItem, Page } from '@/connectors/types';
import { db } from '@/db/db';
import { KNOWN_PAGE_GAP_MS, runSlice, type SliceDeps } from '@/sync/engine';
import { chooseCaptureMode } from '@/sync/runtime';
import { anyKnown, endCaptureWalk, getSyncState, startJob, upsertSyncState } from '@/sync/store';

/**
 * The capture walk's ordering rules (04-11b), driven through the real engine and store on fake-indexeddb
 * with a fake paged listing and a fake clock. The listing is newest first and 10 items per page, the way
 * X's Bookmarks pages arrive; `list.addOnTop` models saves made between runs.
 */

const PAGE = 10;
const PACING = 4000;

function xItem(n: number): NormalizedItem {
  return {
    id: `x:${n}`,
    platform: 'x',
    kind: 'post',
    title: `Post ${n}`,
    text: `saved text ${n}`,
    url: `https://x.example/${n}`,
    dateKind: 'saved',
    sortDate: 1_700_000_000_000 + n,
    nsfw: false,
  };
}

/** A mutable listing: `ids` is newest first, the cursor is the index of the next page's first item. */
function makeList(total: number) {
  const list = {
    ids: Array.from({ length: total }, (_, i) => total - i),
    requests: [] as Array<string | null>,
    /** Called with the 0-based request number just before a page is returned; may throw to cut the walk. */
    onRequest: undefined as ((n: number) => void) | undefined,
    nextNew: total + 1,
    addOnTop(count: number): void {
      const added = Array.from({ length: count }, (_, i) => list.nextNew + count - 1 - i);
      list.nextNew += count;
      list.ids = [...added, ...list.ids];
    },
  };
  return list;
}
type List = ReturnType<typeof makeList>;

function connectorFor(list: List): Connector {
  return {
    platform: 'x',
    account: async () => ({ name: 'tester' }),
    getPage: async (cursor): Promise<Page> => {
      list.onRequest?.(list.requests.length);
      list.requests.push(cursor);
      const start = cursor === null ? 0 : Number(cursor);
      const end = Math.min(start + PAGE, list.ids.length);
      const items = list.ids.slice(start, end).map(xItem);
      const last = end >= list.ids.length;
      return { items, next: last ? null : String(end), childCount: items.length, skipped: 0, ...(last ? { exhausted: true } : {}) };
    },
  };
}

function makeClock(start = 1_000_000) {
  let t = start;
  const waits: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      waits.push(ms);
      t += ms;
    },
    advance: (ms: number) => {
      t += ms;
    },
    waits,
  };
}
type Clock = ReturnType<typeof makeClock>;

let holders = 0;
function slice(list: List, clock: Clock, over: Partial<SliceDeps> = {}) {
  holders += 1;
  return runSlice({
    connector: connectorFor(list),
    platform: 'x',
    now: clock.now,
    sleep: clock.sleep,
    random: () => 0,
    holder: `h-${holders}`,
    swId: 'sw-1',
    signal: new AbortController().signal,
    pacing: { minMs: PACING, maxMs: PACING },
    budgetMs: 1_000_000_000,
    capHint: null,
    startIfIdle: {},
    ...over,
  });
}

/** What a Sync now on a capture platform passes (runPlatformSlice does the same for transport 'capture'). */
const SYNC_NOW: Partial<SliceDeps> = { fastSkipKnown: true, stopAtFirstKnown: true };
const AUTOMATIC: Partial<SliceDeps> = { newestOnly: true };

async function storedCount(): Promise<number> {
  return db.items.where('[platform+isDemo]').equals(['x', 0]).count();
}

/** Connects X, walks `list` to the end and leaves a completed first import. */
async function importAll(list: List, clock: Clock): Promise<void> {
  await upsertSyncState('x', { connected: true });
  expect((await slice(list, clock)).status).toBe('done');
  expect((await getSyncState('x'))?.firstImportDone).toBe(true);
  list.requests.length = 0;
  clock.waits.length = 0;
  clock.advance(60_000);
}

beforeEach(async () => {
  await db.open();
  await db.items.clear();
  await db.meta.clear();
  await db.syncState.clear();
  await db.revs.clear();
});

describe('Sync now stops at the first known item only once firstImportDone is true', () => {
  it('(a) firstImportDone false with lastFullImport set (the reconnect case) never stops early: all 5 pages are read', async () => {
    const list = makeList(50);
    const clock = makeClock();
    // 30 of the 50 are already stored, and the row still carries an old lastFullImport.
    const full = list.ids;
    list.ids = full.slice(0, 30);
    await importAll(list, clock);
    list.ids = full;
    await upsertSyncState('x', { firstImportDone: false, lastFullImport: { at: 5, outcome: 'reachedEnd' }, partialImport: undefined });
    expect((await getSyncState('x'))?.job).toBeUndefined();
    expect(await storedCount()).toBe(30);

    const result = await slice(list, clock, SYNC_NOW);
    expect(result.status).toBe('done');
    // The first three pages are entirely known and the stop signal is any-known: still no early stop.
    expect(list.requests).toHaveLength(5);
    expect(await storedCount()).toBe(50);
    expect((await getSyncState('x'))?.firstImportDone).toBe(true);
  });

  it('(b) firstImportDone true, nothing recorded: one page, the 3 new items are committed and the job is cleared', async () => {
    const list = makeList(50);
    const clock = makeClock();
    await importAll(list, clock);
    list.addOnTop(3);

    const result = await slice(list, clock, SYNC_NOW);
    expect(result.status).toBe('done');
    expect(list.requests).toHaveLength(1);
    expect(await storedCount()).toBe(53);
    const row = await getSyncState('x');
    expect(row?.job).toBeUndefined();
    expect(row?.firstImportDone).toBe(true);
  });

  it("(c) firstImportDone true but a 'window_closed' note: it walks all pages to the end and clears the note", async () => {
    const list = makeList(50);
    const clock = makeClock();
    await importAll(list, clock);
    await upsertSyncState('x', { partialImport: { at: 9, lists: [], reason: 'window_closed' } });

    expect((await slice(list, clock, SYNC_NOW)).status).toBe('done');
    expect(list.requests).toHaveLength(5);
    expect((await getSyncState('x'))?.partialImport).toBeUndefined();
  });

  it('(d) a leftover incremental job while firstImportDone is false becomes a backfill; a leftover backfill is untouched', async () => {
    await upsertSyncState('x', {
      connected: true,
      firstImportDone: false,
      lastFullImport: { at: 5, outcome: 'reachedEnd' },
      job: { id: 'old-incremental', mode: 'incremental', cursor: null, pageIndex: 0, itemsSeen: 0, startedAt: 1 },
    });
    const replaced = await startJob('x', { now: 100 });
    expect(replaced?.mode).toBe('backfill');
    expect(replaced?.id).not.toBe('old-incremental');
    expect((await getSyncState('x'))?.job?.id).toBe(replaced?.id);

    const backfill = { id: 'old-backfill', mode: 'backfill' as const, cursor: '40', pageIndex: 4, itemsSeen: 40, startedAt: 1 };
    await upsertSyncState('x', { job: backfill });
    expect(await startJob('x', { now: 200 })).toEqual(backfill);
  });

  it('firstImportDone true, lastFullImport set and no reason is the one case that gives an incremental job', async () => {
    await upsertSyncState('x', { connected: true, firstImportDone: true, lastFullImport: { at: 5, outcome: 'reachedEnd' } });
    expect((await startJob('x', { now: 1 }))?.mode).toBe('incremental');
  });
});

describe('the interrupted first import', () => {
  it('interrupted at 50: an automatic run adds 5 and keeps the note, Sync now skips the known 50 fast and resumes at 51, then stops at the first known item', async () => {
    const list = makeList(100);
    const clock = makeClock();
    await upsertSyncState('x', { connected: true });

    // The visible window walks 5 pages, then the user closes it.
    const controller = new AbortController();
    list.onRequest = (n) => {
      if (n === 5) {
        controller.abort();
        throw new Error('window closed');
      }
    };
    expect((await slice(list, clock, { ...SYNC_NOW, signal: controller.signal })).status).toBe('aborted');
    list.onRequest = undefined;
    expect(await storedCount()).toBe(50);
    expect(await endCaptureWalk('x', clock.now(), { visible: true })).toBe(true);
    expect((await getSyncState('x'))?.partialImport?.reason).toBe('window_closed');
    expect((await getSyncState('x'))?.firstImportDone).toBe(false);

    // 5 saved since: an automatic run reads one page and keeps the note.
    list.addOnTop(5);
    list.requests.length = 0;
    clock.advance(30 * 60_000);
    expect((await slice(list, clock, AUTOMATIC)).status).toBe('done');
    expect(list.requests).toHaveLength(1);
    expect(await storedCount()).toBe(55);
    let row = await getSyncState('x');
    expect(row?.partialImport?.reason).toBe('window_closed');
    expect(row?.firstImportDone).toBe(false);
    expect(row?.job).toBeUndefined();

    // Sync now: the known pages go by with a 500 ms gap, normal pacing returns at the first page with a new item.
    list.requests.length = 0;
    clock.waits.length = 0;
    clock.advance(60_000);
    expect((await slice(list, clock, SYNC_NOW)).status).toBe('done');
    expect(list.requests).toHaveLength(11);
    // Pages 1 to 5 (0-based) follow a fully known page; page 5 holds the first unseen items (51 to 55 of the old list).
    expect(clock.waits.slice(0, 5)).toEqual([KNOWN_PAGE_GAP_MS, KNOWN_PAGE_GAP_MS, KNOWN_PAGE_GAP_MS, KNOWN_PAGE_GAP_MS, KNOWN_PAGE_GAP_MS]);
    expect(KNOWN_PAGE_GAP_MS).toBe(500);
    expect(clock.waits[5]).toBe(PACING);
    expect(clock.waits.slice(5)).toEqual(Array(5).fill(PACING));
    expect(await storedCount()).toBe(105);
    row = await getSyncState('x');
    expect(row?.firstImportDone).toBe(true);
    expect(row?.partialImport).toBeUndefined();
    expect(row?.lastFullImport?.outcome).toBe('reachedEnd');

    // From now on a Sync now stops at the first known item.
    list.addOnTop(2);
    list.requests.length = 0;
    clock.advance(60_000);
    expect((await slice(list, clock, SYNC_NOW)).status).toBe('done');
    expect(list.requests).toHaveLength(1);
    expect(await storedCount()).toBe(107);
  });

  it('an automatic run never resumes a backfill job: it replaces it with one newest-page read', async () => {
    const list = makeList(100);
    const clock = makeClock();
    await upsertSyncState('x', {
      connected: true,
      job: { id: 'walk', mode: 'backfill', cursor: '50', pageIndex: 5, itemsSeen: 50, startedAt: 1 },
    });
    expect((await slice(list, clock, AUTOMATIC)).status).toBe('done');
    expect(list.requests).toEqual([null]);
    const row = await getSyncState('x');
    expect(row?.job).toBeUndefined();
    expect(row?.firstImportDone).toBe(false);
    expect(row?.lastFullImport).toBeUndefined();
  });
});

describe('overflow', () => {
  it("a newest page of unknown items after the first import records 'overflow'; the next Sync now walks to the end and clears it", async () => {
    const list = makeList(50);
    const clock = makeClock();
    await importAll(list, clock);
    list.addOnTop(12);

    expect((await slice(list, clock, AUTOMATIC)).status).toBe('done');
    expect(list.requests).toHaveLength(1);
    let row = await getSyncState('x');
    expect(row?.partialImport).toMatchObject({ lists: [], reason: 'overflow' });
    expect(row?.firstImportDone).toBe(true);
    expect(await storedCount()).toBe(60);

    list.requests.length = 0;
    clock.advance(60_000);
    expect((await slice(list, clock, SYNC_NOW)).status).toBe('done');
    expect(list.requests).toHaveLength(7);
    expect(await storedCount()).toBe(62);
    row = await getSyncState('x');
    expect(row?.partialImport).toBeUndefined();
    expect(row?.firstImportDone).toBe(true);
  });

  it("a newest page that holds a known item is no overflow", async () => {
    const list = makeList(50);
    const clock = makeClock();
    await importAll(list, clock);
    list.addOnTop(4);
    expect((await slice(list, clock, AUTOMATIC)).status).toBe('done');
    expect((await getSyncState('x'))?.partialImport).toBeUndefined();
  });

  it("overflow never overwrites an existing 'window_closed' note", async () => {
    const list = makeList(50);
    const clock = makeClock();
    await importAll(list, clock);
    await upsertSyncState('x', { partialImport: { at: 9, lists: [], reason: 'window_closed' } });
    list.addOnTop(12);
    expect((await slice(list, clock, AUTOMATIC)).status).toBe('done');
    expect((await getSyncState('x'))?.partialImport).toEqual({ at: 9, lists: [], reason: 'window_closed' });
  });

  it('before the first import completes a page of unknown items records no overflow: the next Sync now is a full walk anyway', async () => {
    const list = makeList(50);
    const clock = makeClock();
    await upsertSyncState('x', { connected: true });
    expect((await slice(list, clock, AUTOMATIC)).status).toBe('done');
    expect((await getSyncState('x'))?.partialImport).toBeUndefined();
  });
});

describe('a newest-page read is always a drained read', () => {
  async function seedWholeListRow(partialImport: { at: number; lists: string[]; reason: 'window_closed' | 'stalled' | 'overflow' }) {
    const list = makeList(8);
    const clock = makeClock();
    await upsertSyncState('x', { connected: true });
    // An item the list no longer shows, and the old import markers: nothing may move.
    await db.items.put({
      id: 'x:999',
      platform: 'x',
      author: '',
      text: 'gone from the list',
      url: 'https://x.example/999',
      dateKind: 'saved',
      sortDate: 1,
      isDemo: 0,
      lastSeenAt: 1,
      stillListed: true,
      savedOrder: 5,
    });
    await upsertSyncState('x', { firstImportDone: false, lastFullImport: { at: 3, outcome: 'reachedEnd' }, partialImport });
    return { list, clock };
  }

  it('an exhausted newest page keeps the window-closed note', async () => {
    const { list, clock } = await seedWholeListRow({ at: 9, lists: [], reason: 'window_closed' });
    expect((await slice(list, clock, AUTOMATIC)).status).toBe('done');
    const row = await getSyncState('x');
    expect(row?.partialImport).toEqual({ at: 9, lists: [], reason: 'window_closed' });
    expect(row?.firstImportDone).toBe(false);
    expect(row?.lastFullImport).toEqual({ at: 3, outcome: 'reachedEnd' });
    expect((await db.items.get('x:999'))?.stillListed).toBe(true);
    expect(row?.job).toBeUndefined();
  });

  it.each(['stalled', 'overflow'] as const)('an exhausted newest page also keeps a %s note', async (reason) => {
    const { list, clock } = await seedWholeListRow({ at: 9, lists: [], reason });
    expect((await slice(list, clock, AUTOMATIC)).status).toBe('done');
    const row = await getSyncState('x');
    expect(row?.partialImport).toEqual({ at: 9, lists: [], reason });
    expect(row?.firstImportDone).toBe(false);
    expect(row?.lastFullImport).toEqual({ at: 3, outcome: 'reachedEnd' });
    expect((await db.items.get('x:999'))?.stillListed).toBe(true);
  });
});

describe('anyKnown', () => {
  it('is false for no items and for items none of which is stored', async () => {
    expect(await anyKnown([])).toBe(false);
    expect(await anyKnown([xItem(1), xItem(2)])).toBe(false);
  });

  it('is true when one stored item is among new ones', async () => {
    await upsertSyncState('x', { connected: true });
    const list = makeList(3);
    await slice(list, makeClock(), AUTOMATIC);
    expect(await storedCount()).toBe(3);
    expect(await anyKnown([xItem(50), xItem(2), xItem(51)])).toBe(true);
  });
});

describe('Reddit-shaped deps (no fastSkipKnown, no stopAtFirstKnown)', () => {
  it('an incremental walk still stops only on an all-known page, and pacing is unchanged', async () => {
    const list = makeList(50);
    const clock = makeClock();
    await importAll(list, clock);
    list.addOnTop(3);

    expect((await slice(list, clock)).status).toBe('done');
    // Page 0 holds 3 new and 7 known items: not all known, so the walk reads page 1, which is.
    expect(list.requests).toHaveLength(2);
    expect(await storedCount()).toBe(53);
    expect(clock.waits).toEqual([PACING]);
  });

  it('a backfill over known pages keeps the normal gap between every request', async () => {
    const list = makeList(30);
    const clock = makeClock();
    await importAll(list, clock);
    await upsertSyncState('x', { firstImportDone: false });
    clock.waits.length = 0;
    expect((await slice(list, clock)).status).toBe('done');
    expect(list.requests).toHaveLength(3);
    expect(clock.waits).toEqual([PACING, PACING]);
  });
});

describe('chooseCaptureMode and the X paging switch', () => {
  it("a user-started X run is a visible window with 'scroll-last' and a first-response read with 'newest-only'", async () => {
    expect(await chooseCaptureMode('x', true, 'scroll-last')).toBe('visible-window');
    expect(await chooseCaptureMode('x', true, 'newest-only')).toBe('first-response');
  });

  it('an automatic X run is a first-response read in both modes when no visible session is stored', async () => {
    expect(await chooseCaptureMode('x', false, 'scroll-last')).toBe('first-response');
    expect(await chooseCaptureMode('x', false, 'newest-only')).toBe('first-response');
  });

  it("the switch is X's only: LinkedIn stays a visible window for a user-started run", async () => {
    expect(await chooseCaptureMode('linkedin', true, 'newest-only')).toBe('visible-window');
  });
});
