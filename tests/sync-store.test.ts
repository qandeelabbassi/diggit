import { beforeEach, describe, expect, it } from 'vitest';
import type { NormalizedItem, Page } from '@/connectors/types';
import { db } from '@/db/db';
import { getSeq } from '@/db/items';
import { acquireLease, commitPage, getSyncState, releaseLease, upsertSyncState, type SyncJob } from '@/sync/store';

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
