import { beforeEach, describe, expect, it } from 'vitest';
import type { NormalizedItem } from '@/connectors/types';
import { db } from '@/db/db';
import { planBackfill } from '@/embed/backfill';
import { commitPage, disconnectPlatform, upsertSyncState, type SyncJob } from '@/sync/store';

// CR-01: a re-sync can change an item's text while sortDate stays as first written. A content revision is the
// extra signal the search index and the embeddings compare, so edited or completed items are redone.

const SPACE = 'leaf-ir:q8:t1';
const job: SyncJob = { id: 'j', mode: 'backfill', cursor: null, pageIndex: 0, itemsSeen: 0, startedAt: 1 };

function incoming(text: string, overrides: Partial<NormalizedItem> = {}): NormalizedItem {
  return {
    id: 'reddit:t3_1',
    platform: 'reddit',
    kind: 'post',
    title: 'Title',
    text,
    author: 'user',
    context: 'r/test',
    url: 'https://example.invalid/1',
    dateKind: 'saved',
    sortDate: 1_700_000_000_000,
    nsfw: false,
    ...overrides,
  };
}

const sync = (item: NormalizedItem) => commitPage('reddit', { items: [item], next: null, childCount: 1, skipped: 0 }, job);

beforeEach(async () => {
  await db.open();
  await Promise.all([db.items.clear(), db.meta.clear(), db.syncState.clear(), db.revs.clear(), db.embeddings.clear()]);
  await upsertSyncState('reddit', { connected: true });
});

describe('content revision', () => {
  it('stays at 0 for a first import and for an identical re-sync', async () => {
    await sync(incoming('first'));
    await sync(incoming('first'));
    expect(await db.revs.get('reddit:t3_1')).toBeUndefined();
  });

  it('is bumped when the text of a known item changes while sortDate stays put', async () => {
    await sync(incoming(''));
    await sync(incoming('now completed'));
    await sync(incoming('now edited'));
    const stored = await db.items.get('reddit:t3_1');
    expect(stored?.sortDate).toBe(1_700_000_000_000);
    expect(stored?.text).toBe('now edited');
    expect((await db.revs.get('reddit:t3_1'))?.rev).toBe(2);
  });

  it('is not bumped when an empty incoming text keeps the stored text', async () => {
    await sync(incoming('kept'));
    await sync(incoming(''));
    expect(await db.revs.get('reddit:t3_1')).toBeUndefined();
  });

  it('is deleted with the platform data', async () => {
    await sync(incoming('a'));
    await sync(incoming('b'));
    await disconnectPlatform('reddit', { deleteData: true });
    expect(await db.revs.count()).toBe(0);
  });
});

describe('planBackfill with revisions', () => {
  const item = (rev?: number) => ({ id: 'a', sortDate: 100, rev, text: 'x' });

  it('re-embeds an item whose content revision moved past the stored row', () => {
    const plan = planBackfill([item(1)], [{ id: 'a', embedderId: SPACE, srcDate: 100, srcRev: 0 }], SPACE);
    expect(plan.todo).toEqual(['a']);
    expect(plan.n).toBe(0);
  });

  it('treats a row without srcRev as revision 0 (rows written before the field existed stay current)', () => {
    const plan = planBackfill([item()], [{ id: 'a', embedderId: SPACE, srcDate: 100 }], SPACE);
    expect(plan.todo).toEqual([]);
    expect(plan.n).toBe(1);
  });

  it('orphans the row when the edited item became placeholder-only', () => {
    const plan = planBackfill([{ id: 'a', sortDate: 100, rev: 1, text: null }], [{ id: 'a', embedderId: SPACE, srcDate: 100, srcRev: 0 }], SPACE);
    expect(plan.orphans).toEqual(['a']);
  });
});
