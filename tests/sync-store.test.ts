import { beforeEach, describe, expect, it } from 'vitest';
import type { NormalizedItem, Page } from '@/connectors/types';
import { db, type Item } from '@/db/db';
import { getSeq } from '@/db/items';
import {
  acquireLease,
  commitPage,
  disconnectPlatform,
  endCaptureWalk,
  getSyncState,
  markDisconnected,
  markUnlisted,
  pauseUntil,
  recordError,
  releaseLease,
  startJob,
  startNewestRead,
  upsertSyncState,
  type SyncJob,
} from '@/sync/store';

function makeItem(n: number, text = `saved text ${n}`): NormalizedItem {
  return {
    id: `reddit:t3_${n}`,
    platform: 'reddit',
    kind: 'post',
    title: `Title ${n}`,
    text,
    author: `user${n}`,
    context: 'r/test',
    url: `https://example.invalid/r/test/${n}`,
    dateKind: 'saved',
    sortDate: 1_700_000_000_000 + n,
    nsfw: false,
  };
}

function makePage(texts?: string[]): Page {
  const items = [1, 2, 3].map((n, i) => makeItem(n, texts?.[i]));
  return { items, next: 't3_3', childCount: 3, skipped: 0 };
}

const job: SyncJob = {
  id: 'job-1',
  mode: 'backfill',
  cursor: null,
  pageIndex: 0,
  itemsSeen: 0,
  startedAt: 1,
};

beforeEach(async () => {
  await db.open();
  await db.items.clear();
  await db.meta.clear();
  await db.syncState.clear();
  // Pages are only written for a connected platform.
  await upsertSyncState('reddit', { connected: true });
});

describe('commitPage', () => {
  it('writes the page, advances the cursor and bumps seq in one commit', async () => {
    const before = Date.now();
    await commitPage('reddit', makePage(), job);

    const rows = await db.items.toArray();
    expect(rows).toHaveLength(3);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const first = byId.get('reddit:t3_1');
    expect(first).toMatchObject({
      isDemo: 0,
      stillListed: true,
      savedOrder: 0,
      kind: 'post',
      nsfw: false,
    });
    expect(first?.lastSeenAt).toBeGreaterThanOrEqual(before);
    expect(byId.get('reddit:t3_2')?.savedOrder).toBe(-1);
    expect(byId.get('reddit:t3_3')?.savedOrder).toBe(-2);

    const state = await getSyncState('reddit');
    expect(state?.job).toMatchObject({ cursor: 't3_3', pageIndex: 1, itemsSeen: 3 });
    expect(await getSeq()).toBe(1);
  });

  it('offsets savedOrder by the page index', async () => {
    await commitPage('reddit', makePage(), { ...job, pageIndex: 2 });
    expect((await db.items.get('reddit:t3_1'))?.savedOrder).toBe(-200);
    expect((await db.items.get('reddit:t3_2'))?.savedOrder).toBe(-201);
  });

  it('committing the same page twice keeps 3 rows and keeps savedOrder', async () => {
    await commitPage('reddit', makePage(), job);
    await commitPage('reddit', makePage(), { ...job, pageIndex: 5 });
    expect(await db.items.count()).toBe(3);
    expect(await getSeq()).toBe(2);
    expect((await db.items.get('reddit:t3_1'))?.savedOrder).toBe(0);
    expect((await db.items.get('reddit:t3_2'))?.savedOrder).toBe(-1);
  });

  it('keeps the stored text when the incoming text is empty', async () => {
    await commitPage('reddit', makePage(), job);
    await commitPage('reddit', makePage(['', '', '']), job);
    expect((await db.items.get('reddit:t3_1'))?.text).toBe('saved text 1');
    expect((await db.items.get('reddit:t3_3'))?.text).toBe('saved text 3');
  });

  it('leaves items, cursor and seq unchanged when aborted mid-transaction', async () => {
    await commitPage('reddit', makePage(), job);
    const seqBefore = await getSeq();
    const stateBefore = await getSyncState('reddit');

    const outcome = await commitPage(
      'reddit',
      { items: [makeItem(9), makeItem(10)], next: 't3_10', childCount: 2, skipped: 0 },
      { ...job, cursor: 't3_3', pageIndex: 1, itemsSeen: 3 },
      {
        afterMerge: () => {
          throw new Error('simulated crash after merge');
        },
      },
    ).then(
      () => 'resolved',
      (error: Error) => error.message,
    );

    expect(outcome).toBe('simulated crash after merge');
    expect(await db.items.count()).toBe(3);
    expect(await db.items.get('reddit:t3_9')).toBeUndefined();
    expect(await getSeq()).toBe(seqBefore);
    expect(await getSyncState('reddit')).toEqual(stateBefore);
  });
});

describe('skipped count (SYNC-05)', () => {
  it('sums skipped children over a walk and restarts the count on the first page', async () => {
    const page = (skipped: number): Page => ({ ...makePage(), skipped });
    await commitPage('reddit', page(2), job);
    expect((await getSyncState('reddit'))?.skipped).toBe(2);
    await commitPage('reddit', page(3), { ...job, pageIndex: 1 });
    expect((await getSyncState('reddit'))?.skipped).toBe(5);
    await commitPage('reddit', page(1), job);
    expect((await getSyncState('reddit'))?.skipped).toBe(1);
  });
});

describe('lease', () => {
  const lease = { holder: 'a', swId: 'sw1', now: 1_000, leaseMs: 45_000 };

  it('is granted when free and refused to another holder of the same service worker', async () => {
    expect(await acquireLease('reddit', lease)).toBe(true);
    expect(await acquireLease('reddit', { ...lease, holder: 'b', now: 2_000 })).toBe(false);
    expect((await getSyncState('reddit'))?.lease).toEqual({ holder: 'a', swId: 'sw1', expiresAt: 46_000 });
  });

  it('is taken over when expired or when it belongs to another service worker instance', async () => {
    await acquireLease('reddit', lease);
    expect(await acquireLease('reddit', { ...lease, holder: 'b', now: 46_000 })).toBe(true);
    expect(await acquireLease('reddit', { ...lease, holder: 'c', swId: 'sw2', now: 47_000 })).toBe(true);
    expect((await getSyncState('reddit'))?.lease?.holder).toBe('c');
  });

  it('renews for the same holder and is released only by its holder', async () => {
    await acquireLease('reddit', lease);
    expect(await acquireLease('reddit', { ...lease, now: 5_000 })).toBe(true);
    await releaseLease('reddit', 'someone-else');
    expect((await getSyncState('reddit'))?.lease?.expiresAt).toBe(50_000);
    await releaseLease('reddit', 'a');
    expect((await getSyncState('reddit'))?.lease).toBeUndefined();
  });

  it('commitPage renews the lease only for the holder that owns it', async () => {
    await upsertSyncState('reddit', { job });
    await acquireLease('reddit', lease);
    await commitPage('reddit', makePage(), job, undefined, { holder: 'a', expiresAt: 99_000 });
    expect((await getSyncState('reddit'))?.lease?.expiresAt).toBe(99_000);
    await commitPage('reddit', makePage(), job, undefined, { holder: 'zzz', expiresAt: 5 });
    expect((await getSyncState('reddit'))?.lease?.expiresAt).toBe(99_000);
  });
});

describe('markUnlisted and the finishing commit (SYNC-06)', () => {
  const seed = async (id: string, over: Partial<Item> = {}) =>
    db.items.put({
      id,
      platform: 'reddit',
      author: 'a',
      text: 't',
      url: 'https://example.invalid',
      dateKind: 'saved',
      sortDate: 1,
      isDemo: 0,
      lastSeenAt: 10,
      stillListed: true,
      ...over,
    });

  it('marks real items of the platform last seen before startedAt, and nothing else', async () => {
    await seed('reddit:old', { lastSeenAt: 10 });
    await seed('reddit:fresh', { lastSeenAt: 500 });
    await seed('reddit:demo-1', { isDemo: 1, lastSeenAt: 10 });
    await seed('x:old', { platform: 'x', lastSeenAt: 10 });
    const changed = await db.transaction('rw', db.items, () => markUnlisted('reddit', 100));
    expect(changed).toBe(1);
    expect((await db.items.get('reddit:old'))?.stillListed).toBe(false);
    expect((await db.items.get('reddit:fresh'))?.stillListed).toBe(true);
    expect((await db.items.get('reddit:demo-1'))?.stillListed).toBe(true);
    expect((await db.items.get('x:old'))?.stillListed).toBe(true);
    expect(await db.items.count()).toBe(4);
  });

  it('a finishing commit unlists, closes the job and records the import in one transaction', async () => {
    await seed('reddit:old', { lastSeenAt: 0 });
    const last: Page = { ...makePage(), next: null };
    await upsertSyncState('reddit', { connected: true, job });
    await commitPage('reddit', last, job, undefined, undefined, { at: 777, outcome: 'hitCap', markUnlisted: true });
    const row = (await getSyncState('reddit'))!;
    expect(row.job).toBeUndefined();
    expect(row.firstImportDone).toBe(true);
    expect(row.lastSyncedAt).toBe(777);
    expect(row.lastFullImport).toEqual({ at: 777, outcome: 'hitCap' });
    expect((await db.items.get('reddit:old'))?.stillListed).toBe(false);
  });

  it('a finishing commit that fails mid-transaction leaves job, items and stillListed untouched', async () => {
    await seed('reddit:old', { lastSeenAt: 0 });
    await upsertSyncState('reddit', { connected: true, job });
    await expect(
      commitPage(
        'reddit',
        { ...makePage(), next: null },
        job,
        {
          afterMerge: () => {
            throw new Error('boom');
          },
        },
        undefined,
        { at: 1, outcome: 'reachedEnd', markUnlisted: true },
      ),
    ).rejects.toThrow('boom');
    expect((await db.items.get('reddit:old'))?.stillListed).toBe(true);
    expect((await getSyncState('reddit'))?.job).toEqual(job);
    expect(await db.items.count()).toBe(1);
  });

  it('an incremental finish does not touch firstImportDone or lastFullImport', async () => {
    await upsertSyncState('reddit', {
      connected: true,
      firstImportDone: true,
      lastFullImport: { at: 5, outcome: 'reachedEnd' },
      job: { ...job, mode: 'incremental' },
    });
    await commitPage('reddit', makePage(), { ...job, mode: 'incremental' }, undefined, undefined, {
      at: 900,
      outcome: 'reachedEnd',
      markUnlisted: false,
    });
    const row = (await getSyncState('reddit'))!;
    expect(row.lastFullImport).toEqual({ at: 5, outcome: 'reachedEnd' });
    expect(row.lastSyncedAt).toBe(900);
    expect(row.job).toBeUndefined();
  });
});

describe('startJob', () => {
  it('opens a backfill until a full import exists, then incremental; forceBackfill overrides', async () => {
    await upsertSyncState('reddit', { connected: true });
    expect((await startJob('reddit', { now: 5 }))?.mode).toBe('backfill');
    await upsertSyncState('reddit', { job: undefined, firstImportDone: true, lastFullImport: { at: 1, outcome: 'reachedEnd' } });
    expect((await startJob('reddit', { now: 6 }))?.mode).toBe('incremental');
    await upsertSyncState('reddit', { job: undefined });
    expect((await startJob('reddit', { now: 7, forceBackfill: true }))?.mode).toBe('backfill');
  });

  it('the reconnect trap: lastFullImport set with firstImportDone false gives a backfill', async () => {
    await upsertSyncState('reddit', { connected: true, firstImportDone: false, lastFullImport: { at: 1, outcome: 'reachedEnd' } });
    expect((await startJob('reddit', { now: 5 }))?.mode).toBe('backfill');
  });

  it('a recorded incomplete-import reason gives a backfill even after a full import', async () => {
    await upsertSyncState('reddit', {
      connected: true,
      firstImportDone: true,
      lastFullImport: { at: 1, outcome: 'reachedEnd' },
      partialImport: { at: 2, lists: [], reason: 'overflow' },
    });
    expect((await startJob('reddit', { now: 5 }))?.mode).toBe('backfill');
  });

  it('returns an existing job untouched and starts nothing for a platform that is not connected', async () => {
    await upsertSyncState('reddit', { connected: true, job });
    expect(await startJob('reddit', { now: 5 })).toEqual(job);
    await upsertSyncState('reddit', { connected: false, job: undefined });
    expect(await startJob('reddit', { now: 5 })).toBeUndefined();
  });
});

describe('disconnectPlatform (SET-02)', () => {
  const seed = (id: string, over: Partial<Item> = {}) =>
    db.items.put({
      id,
      platform: 'reddit',
      author: 'a',
      text: 't',
      url: 'https://example.invalid',
      dateKind: 'saved',
      sortDate: 1,
      isDemo: 0,
      ...over,
    });

  async function seedLibrary(): Promise<void> {
    await seed('reddit:a');
    await seed('reddit:b');
    await seed('reddit:demo-1', { isDemo: 1 });
    await seed('x:a', { platform: 'x' });
    await upsertSyncState('reddit', {
      connected: true,
      accountName: 'someone',
      job,
      lease: { holder: 'h', swId: 's', expiresAt: 9_999 },
      backoff: { attempts: 2, until: 9_999 },
      error: { kind: 'network', at: 1 },
      lastSyncedAt: 50,
    });
  }

  it('with deleteData removes only the platform real items, bumps seq once and clears the row', async () => {
    await seedLibrary();
    const outcome = await disconnectPlatform('reddit', { deleteData: true });
    expect(outcome).toEqual({ deleted: 2 });
    expect((await db.items.toArray()).map((row) => row.id).sort()).toEqual(['reddit:demo-1', 'x:a']);
    expect(await getSeq()).toBe(1);
    const row = (await getSyncState('reddit'))!;
    expect(row.connected).toBe(false);
    expect(row.accountName).toBeUndefined();
    expect(row.job).toBeUndefined();
    expect(row.lease).toBeUndefined();
    expect(row.backoff).toBeUndefined();
    expect(row.error).toBeUndefined();
  });

  it('without deleteData keeps every item and leaves seq alone', async () => {
    await seedLibrary();
    const outcome = await disconnectPlatform('reddit', { deleteData: false });
    expect(outcome).toEqual({ deleted: 0 });
    expect(await db.items.count()).toBe(4);
    expect(await getSeq()).toBe(0);
    const row = (await getSyncState('reddit'))!;
    expect(row.connected).toBe(false);
    expect(row.job).toBeUndefined();
    expect(row.lastSyncedAt).toBe(50);
  });

  it('deleting twice removes 0 the second time, does not throw and keeps demo rows', async () => {
    await seedLibrary();
    expect((await disconnectPlatform('reddit', { deleteData: true })).deleted).toBe(2);
    expect((await disconnectPlatform('reddit', { deleteData: true })).deleted).toBe(0);
    expect(await db.items.get('reddit:demo-1')).toBeDefined();
    expect(await db.items.get('x:a')).toBeDefined();
  });

  it('works on a platform that never had a row', async () => {
    await db.syncState.clear();
    expect(await disconnectPlatform('reddit', { deleteData: true })).toEqual({ deleted: 0 });
    expect((await getSyncState('reddit'))?.connected).toBe(false);
  });
});

describe('a page that lands after a disconnect', () => {
  it('commitPage writes nothing once the platform is disconnected', async () => {
    await upsertSyncState('reddit', { connected: true, job });
    await disconnectPlatform('reddit', { deleteData: true });
    const seqBefore = await getSeq();

    await commitPage('reddit', makePage(), job, undefined, undefined, {
      at: 5,
      outcome: 'reachedEnd',
      markUnlisted: true,
    });

    expect(await db.items.count()).toBe(0);
    expect(await getSeq()).toBe(seqBefore);
    const row = (await getSyncState('reddit'))!;
    expect(row.connected).toBe(false);
    expect(row.job).toBeUndefined();
    expect(row.lastFullImport).toBeUndefined();
  });

  it('commitPage writes nothing when the platform has no row at all', async () => {
    await db.syncState.clear();
    await commitPage('reddit', makePage(), job);
    expect(await db.items.count()).toBe(0);
    expect(await getSyncState('reddit')).toBeUndefined();
  });
});

describe('bookkeeping writes after a disconnect', () => {
  const errorOpts = { userInitiated: false, version: '1.0.0', now: 100, random: () => 0.5 };

  it('pauseUntil sets a pause on a connected row and keeps the attempt count', async () => {
    await upsertSyncState('reddit', { backoff: { attempts: 2, until: 1 } });
    expect(await pauseUntil('reddit', 5000)).toBe(true);
    expect((await getSyncState('reddit'))!.backoff).toEqual({ attempts: 2, until: 5000 });
  });

  it('pauseUntil writes nothing once disconnected, and does not create a row', async () => {
    await upsertSyncState('reddit', { job });
    await disconnectPlatform('reddit', { deleteData: false });
    expect(await pauseUntil('reddit', 5000)).toBe(false);
    expect((await getSyncState('reddit'))!.backoff).toBeUndefined();

    await db.syncState.clear();
    expect(await pauseUntil('reddit', 5000)).toBe(false);
    expect(await getSyncState('reddit')).toBeUndefined();
  });

  it('recordError with onlyIfConnected writes nothing once disconnected', async () => {
    await disconnectPlatform('reddit', { deleteData: false });
    expect(await recordError('reddit', 'network', { ...errorOpts, onlyIfConnected: true })).toBeUndefined();
    const row = (await getSyncState('reddit'))!;
    expect(row.error).toBeUndefined();
    expect(row.backoff).toBeUndefined();
  });

  it('recordError with onlyIfConnected still records on a connected row, and without it on any row', async () => {
    const recorded = await recordError('reddit', 'network', { ...errorOpts, onlyIfConnected: true });
    expect(recorded?.error?.kind).toBe('network');

    await disconnectPlatform('reddit', { deleteData: false });
    const connectTime = await recordError('reddit', 'network', errorOpts);
    expect(connectTime?.error?.kind).toBe('network');
  });
});

describe('markDisconnected (site access revoked outside Diggit)', () => {
  it('sets connected false, clears the job, lease and back-off, and keeps every item', async () => {
    await commitPage('reddit', makePage(), job);
    await upsertSyncState('reddit', {
      lease: { holder: 'h', swId: 's', expiresAt: 9_999 },
      backoff: { attempts: 1, until: 9_999 },
      error: { kind: 'rate_limited', at: 1 },
    });
    const seq = await getSeq();

    expect(await markDisconnected('reddit')).toBe(true);

    const row = (await getSyncState('reddit'))!;
    expect(row.connected).toBe(false);
    expect(row.job).toBeUndefined();
    expect(row.lease).toBeUndefined();
    expect(row.backoff).toBeUndefined();
    expect(row.error).toBeUndefined();
    expect(await db.items.count()).toBe(3);
    expect(await getSeq()).toBe(seq);
  });

  it('is a no-op when the platform is already disconnected or has no row', async () => {
    await disconnectPlatform('reddit', { deleteData: false });
    const before = await getSyncState('reddit');
    expect(await markDisconnected('reddit')).toBe(false);
    expect(await getSyncState('reddit')).toEqual(before);

    await db.syncState.clear();
    expect(await markDisconnected('reddit')).toBe(false);
    expect(await getSyncState('reddit')).toBeUndefined();
  });
});

function videoItem(id: string, lists: string[] | undefined, extra: Partial<NormalizedItem> = {}): NormalizedItem {
  return {
    id: `youtube:${id}`,
    platform: 'youtube',
    kind: 'post',
    title: `Video ${id}`,
    text: `description ${id}`,
    author: 'channel',
    url: `https://www.youtube.com/watch?v=${id}`,
    dateKind: 'saved',
    sortDate: 1_700_000_000_000,
    nsfw: false,
    ...(lists ? { lists } : {}),
    ...extra,
  };
}

const videoPage = (items: NormalizedItem[]): Page => ({ items, next: null, childCount: items.length, skipped: 0 });

describe('lists and media persistence (two-list platforms)', () => {
  beforeEach(async () => {
    await upsertSyncState('youtube', { connected: true });
  });

  it('a video saved in both lists is stored once with both lists, and the row records which lists synced', async () => {
    await commitPage('youtube', videoPage([videoItem('abc', ['watch_later'])]), job);
    await commitPage('youtube', videoPage([videoItem('abc', ['liked'])]), { ...job, id: 'job-2' });
    expect(await db.items.where('platform').equals('youtube').count()).toBe(1);
    expect((await db.items.get('youtube:abc'))?.lists).toEqual(['watch_later', 'liked']);
    expect((await getSyncState('youtube'))?.lists).toEqual(['watch_later', 'liked']);
  });

  it('the union keeps a stable order and never repeats a list', async () => {
    await commitPage('youtube', videoPage([videoItem('abc', ['watch_later', 'liked'])]), job);
    await commitPage('youtube', videoPage([videoItem('abc', ['liked'])]), job);
    expect((await db.items.get('youtube:abc'))?.lists).toEqual(['watch_later', 'liked']);
    expect((await getSyncState('youtube'))?.lists).toEqual(['watch_later', 'liked']);
  });

  it('a reddit page without list tags leaves the row lists undefined', async () => {
    await commitPage('reddit', makePage(), job);
    expect((await getSyncState('reddit'))?.lists).toBeUndefined();
    expect((await db.items.get('reddit:t3_1'))?.lists).toBeUndefined();
  });

  it('carries media to the stored row, and keeps it when a later page has none', async () => {
    const media = { kind: 'video' as const, thumbnail: 'https://i.ytimg.com/vi/abc/hqdefault.jpg', duration: '4:12' };
    await commitPage('youtube', videoPage([videoItem('abc', ['liked'], { media })]), job);
    expect((await db.items.get('youtube:abc'))?.media).toEqual(media);
    await commitPage('youtube', videoPage([videoItem('abc', ['liked'])]), job);
    expect((await db.items.get('youtube:abc'))?.media).toEqual(media);
  });
});

describe('endCaptureWalk', () => {
  const session = { tabId: 7, epoch: 1, startedAt: 1, mode: 'visible-window' as const };

  it('clears the job and session and sets lastSyncedAt, touching nothing else and recording no error', async () => {
    await upsertSyncState('reddit', {
      job: { ...job },
      session,
      firstImportDone: true,
      lastFullImport: { at: 5, outcome: 'reachedEnd' },
      partialImport: { at: 6, lists: ['liked'] },
      consecutiveFailures: 1,
      error: { kind: 'unknown', at: 3 },
    });
    await endCaptureWalk('reddit', 9_999);
    const row = (await getSyncState('reddit'))!;
    expect(row.job).toBeUndefined();
    expect(row.session).toBeUndefined();
    expect(row.lastSyncedAt).toBe(9_999);
    expect(row.firstImportDone).toBe(true);
    expect(row.lastFullImport).toEqual({ at: 5, outcome: 'reachedEnd' });
    expect(row.partialImport).toEqual({ at: 6, lists: ['liked'] });
    expect(row.consecutiveFailures).toBe(1);
    expect(row.error).toEqual({ kind: 'unknown', at: 3 });
  });

  it('writes nothing on a row with no job, or on a platform that is not connected', async () => {
    const idle = await getSyncState('reddit');
    await endCaptureWalk('reddit', 9_999);
    expect(await getSyncState('reddit')).toEqual(idle);

    await upsertSyncState('reddit', { connected: false, job: { ...job } });
    const off = await getSyncState('reddit');
    await endCaptureWalk('reddit', 9_999);
    expect(await getSyncState('reddit')).toEqual(off);
    await endCaptureWalk('x', 9_999);
    expect(await getSyncState('x')).toBeUndefined();
  });

  it("with visible, a backfill job leaves the 'window_closed' note and touches no import marker", async () => {
    await upsertSyncState('reddit', { job: { ...job }, session, firstImportDone: false });
    await endCaptureWalk('reddit', 9_999, { visible: true });
    const row = (await getSyncState('reddit'))!;
    expect(row.job).toBeUndefined();
    expect(row.partialImport).toEqual({ at: 9_999, lists: [], reason: 'window_closed' });
    expect(row.firstImportDone).toBe(false);
    expect(row.lastFullImport).toBeUndefined();
  });

  it('with visible, an incremental job past its first page leaves the note too', async () => {
    await upsertSyncState('reddit', { job: { ...job, mode: 'incremental', pageIndex: 2 }, session });
    await endCaptureWalk('reddit', 9_999, { visible: true });
    expect((await getSyncState('reddit'))?.partialImport?.reason).toBe('window_closed');
  });

  it('with visible, an incremental job still on its first page leaves no note: nothing past it was skipped', async () => {
    await upsertSyncState('reddit', { job: { ...job, mode: 'incremental', pageIndex: 0 }, session });
    await endCaptureWalk('reddit', 9_999, { visible: true });
    const row = (await getSyncState('reddit'))!;
    expect(row.job).toBeUndefined();
    expect(row.partialImport).toBeUndefined();
  });

  it('without visible, a backfill job leaves no note', async () => {
    await upsertSyncState('reddit', { job: { ...job }, session });
    await endCaptureWalk('reddit', 9_999);
    expect((await getSyncState('reddit'))?.partialImport).toBeUndefined();
  });
});

describe('startNewestRead', () => {
  it('replaces a backfill job with a fresh incremental job from the top', async () => {
    await upsertSyncState('reddit', { connected: true, job: { ...job, cursor: 'c9', pageIndex: 4, itemsSeen: 80 } });
    const opened = await startNewestRead('reddit', { now: 5_000 });
    expect(opened).toMatchObject({ mode: 'incremental', cursor: null, pageIndex: 0, itemsSeen: 0, startedAt: 5_000 });
    expect(opened?.id).not.toBe(job.id);
    expect((await getSyncState('reddit'))?.job).toEqual(opened);
  });

  it('returns undefined and writes nothing for a platform that is not connected', async () => {
    await upsertSyncState('reddit', { connected: false });
    const before = await getSyncState('reddit');
    expect(await startNewestRead('reddit', { now: 5_000 })).toBeUndefined();
    expect(await getSyncState('reddit')).toEqual(before);
  });
});

describe('a drained finish that carries overflow', () => {
  const overflowFinish = { at: 888, outcome: 'reachedEnd' as const, markUnlisted: false, drained: true, overflow: true };

  it("records partialImport reason 'overflow' when none exists, and nothing else moves", async () => {
    await upsertSyncState('reddit', { firstImportDone: true, lastFullImport: { at: 5, outcome: 'reachedEnd' } });
    await commitPage('reddit', makePage(), job, undefined, undefined, overflowFinish);
    const row = (await getSyncState('reddit'))!;
    expect(row.partialImport).toEqual({ at: 888, lists: [], reason: 'overflow' });
    expect(row.firstImportDone).toBe(true);
    expect(row.lastFullImport).toEqual({ at: 5, outcome: 'reachedEnd' });
    expect(row.job).toBeUndefined();
  });

  it('never overwrites an existing note', async () => {
    await upsertSyncState('reddit', { partialImport: { at: 7, lists: [], reason: 'window_closed' } });
    await commitPage('reddit', makePage(), job, undefined, undefined, overflowFinish);
    expect((await getSyncState('reddit'))?.partialImport).toEqual({ at: 7, lists: [], reason: 'window_closed' });
  });
});

describe('a drained finish (lastSyncedAt only)', () => {
  it('in a backfill job it clears the job and records only lastSyncedAt: firstImportDone stays false', async () => {
    await commitPage('reddit', makePage(), job, undefined, undefined, {
      at: 777,
      outcome: 'reachedEnd',
      markUnlisted: false,
      drained: true,
    });
    const row = (await getSyncState('reddit'))!;
    expect(row.job).toBeUndefined();
    expect(row.lastSyncedAt).toBe(777);
    expect(row.firstImportDone).toBe(false);
    expect(row.lastFullImport).toBeUndefined();
  });
});

describe('a partial finish that carries a reason (a walk that stalled)', () => {
  const stalledPage: Page = { items: [], next: null, childCount: 0, skipped: 0, partial: { lists: [], reason: 'stalled' } };
  const finish = {
    at: 4_242,
    outcome: 'reachedEnd' as const,
    markUnlisted: false,
    partial: { lists: [], reason: 'stalled' as const },
  };

  it('writes partialImport with at, lists and the reason, and finishes nothing', async () => {
    await upsertSyncState('x', { connected: true, firstImportDone: false });
    await commitPage('x', stalledPage, job, undefined, undefined, finish);
    const row = (await getSyncState('x'))!;
    expect(row.partialImport).toEqual({ at: 4_242, lists: [], reason: 'stalled' });
    expect(row.job).toBeUndefined();
    expect(row.lastSyncedAt).toBe(4_242);
    expect(row.firstImportDone).toBe(false);
    expect(row.lastFullImport).toBeUndefined();
  });

  it('sets no item to stillListed false and leaves an earlier full import alone', async () => {
    await upsertSyncState('x', { connected: true, firstImportDone: true, lastFullImport: { at: 5, outcome: 'reachedEnd' } });
    await db.items.put({
      id: 'x:old',
      platform: 'x',
      author: 'a',
      text: 't',
      url: 'https://example.invalid',
      dateKind: 'saved',
      sortDate: 1,
      isDemo: 0,
      lastSeenAt: 10,
      stillListed: true,
    });
    await commitPage('x', stalledPage, { ...job, startedAt: 1_000 }, undefined, undefined, finish);
    const row = (await getSyncState('x'))!;
    expect(row.firstImportDone).toBe(true);
    expect(row.lastFullImport).toEqual({ at: 5, outcome: 'reachedEnd' });
    expect((await db.items.get('x:old'))?.stillListed).toBe(true);
  });

  it('a partial finish without a reason keeps the YouTube shape: lists only', async () => {
    await commitPage('reddit', makePage(), job, undefined, undefined, {
      at: 9,
      outcome: 'reachedEnd',
      markUnlisted: false,
      partial: { lists: ['liked'] },
    });
    expect((await getSyncState('reddit'))?.partialImport).toEqual({ at: 9, lists: ['liked'] });
  });
});
