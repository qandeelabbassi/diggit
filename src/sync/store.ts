import type { NormalizedItem, Page } from '@/connectors/types';
import { db, type Item, type Platform, type SyncStateRow } from '@/db/db';
import { bumpSeq } from '@/db/items';

export type SyncJob = NonNullable<SyncStateRow['job']>;

export async function getSyncState(platform: Platform): Promise<SyncStateRow | undefined> {
  return db.syncState.get(platform);
}

/** Merges `patch` into the platform's row, creating a disconnected row if absent. */
export async function upsertSyncState(
  platform: Platform,
  patch: Partial<Omit<SyncStateRow, 'platform'>>,
): Promise<SyncStateRow> {
  return db.transaction('rw', db.syncState, async () => {
    const existing = await db.syncState.get(platform);
    const next: SyncStateRow = {
      connected: false,
      firstImportDone: false,
      skipped: 0,
      ...existing,
      ...patch,
      platform,
    };
    await db.syncState.put(next);
    return next;
  });
}

function toRow(
  incoming: NormalizedItem,
  existing: Item | undefined,
  now: number,
  savedOrder: number,
): Item {
  if (!existing) {
    return {
      id: incoming.id,
      platform: incoming.platform,
      author: incoming.author ?? '',
      context: incoming.context,
      title: incoming.title,
      text: incoming.text,
      url: incoming.url,
      dateKind: incoming.dateKind,
      sortDate: incoming.sortDate,
      isDemo: 0,
      kind: incoming.kind,
      nsfw: incoming.nsfw,
      lastSeenAt: now,
      stillListed: true,
      savedOrder,
    };
  }
  return {
    ...existing,
    author: incoming.author ?? existing.author,
    context: incoming.context ?? existing.context,
    title: incoming.title ?? existing.title,
    // Never degrade: an empty incoming text keeps what is already stored.
    text: incoming.text === '' ? existing.text : incoming.text,
    url: incoming.url,
    kind: incoming.kind,
    nsfw: incoming.nsfw,
    lastSeenAt: now,
    stillListed: true,
    // savedOrder, sortDate, dateKind and isDemo stay as first written.
  };
}

/**
 * Upserts normalised items by id. New rows get isDemo 0 and a savedOrder of
 * `orderBase - indexInPage`; known rows keep their savedOrder. Must run inside
 * the caller's transaction (it only awaits Dexie calls).
 */
export async function mergeItems(
  items: NormalizedItem[],
  options: { now: number; orderBase: number },
): Promise<void> {
  if (items.length === 0) return;
  const existing = await db.items.bulkGet(items.map((item) => item.id));
  const rows = items.map((item, index) =>
    toRow(item, existing[index], options.now, options.orderBase - index),
  );
  await db.items.bulkPut(rows);
}

/**
 * Writes one page, advances the job cursor and bumps meta.seq in ONE rw
 * transaction: all of it commits or none of it does.
 *
 * `seam.afterMerge` is a test-only throw point; production callers never pass it.
 */
export async function commitPage(
  platform: Platform,
  page: Page,
  job: SyncJob,
  seam?: { afterMerge?: () => void },
): Promise<SyncJob> {
  const advanced: SyncJob = {
    ...job,
    cursor: page.next,
    pageIndex: job.pageIndex + 1,
    itemsSeen: job.itemsSeen + page.items.length,
  };
  await db.transaction('rw', db.items, db.syncState, db.meta, async () => {
    await mergeItems(page.items, { now: Date.now(), orderBase: 0 - job.pageIndex * 100 });
    seam?.afterMerge?.();
    const existing = await db.syncState.get(platform);
    await db.syncState.put({
      connected: false,
      firstImportDone: false,
      skipped: 0,
      ...existing,
      platform,
      job: advanced,
    });
    await bumpSeq();
  });
  return advanced;
}
