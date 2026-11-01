import type { ErrorKind, NormalizedItem, Page } from '@/connectors/types';
import { db, type Item, type Platform, type SyncStateRow } from '@/db/db';
import { bumpSeq } from '@/db/items';
import { nextDelay } from './backoff';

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
  renew?: { holder: string; expiresAt: number },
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
    // The lease is renewed in the same transaction, and only while this holder still owns it.
    const lease =
      renew && existing?.lease?.holder === renew.holder
        ? { ...existing.lease, expiresAt: renew.expiresAt }
        : existing?.lease;
    await db.syncState.put({
      connected: false,
      firstImportDone: false,
      skipped: 0,
      ...existing,
      platform,
      job: advanced,
      lease,
      // A good page proves the platform is reachable and the format known: every failure
      // marker from earlier runs is over.
      error: undefined,
      backoff: undefined,
      consecutive403: undefined,
      failedVersion: undefined,
    });
    await bumpSeq();
  });
  return advanced;
}

/**
 * Compare-and-set on the platform's lease in ONE rw transaction. Succeeds when there is no lease,
 * the lease expired, it belongs to another service worker instance (that instance is dead: MV3
 * runs one per extension), or the holder matches (renewal). Awaits nothing but Dexie.
 */
export async function acquireLease(
  platform: Platform,
  args: { holder: string; swId: string; now: number; leaseMs: number },
): Promise<boolean> {
  return db.transaction('rw', db.syncState, async () => {
    const existing = await db.syncState.get(platform);
    const lease = existing?.lease;
    const free =
      !lease || lease.expiresAt <= args.now || lease.swId !== args.swId || lease.holder === args.holder;
    if (!free) return false;
    await db.syncState.put({
      connected: false,
      firstImportDone: false,
      skipped: 0,
      ...existing,
      platform,
      lease: { holder: args.holder, swId: args.swId, expiresAt: args.now + args.leaseMs },
    });
    return true;
  });
}

/** Clears the lease only when `holder` still owns it. */
export async function releaseLease(platform: Platform, holder: string): Promise<void> {
  await db.transaction('rw', db.syncState, async () => {
    const existing = await db.syncState.get(platform);
    if (existing?.lease?.holder !== holder) return;
    await db.syncState.put({ ...existing, lease: undefined });
  });
}

export interface RecordErrorOptions {
  status?: number;
  retryAfterSec?: number;
  userInitiated: boolean;
  /** The extension version now running; a `schema_changed` pins it as `failedVersion`. */
  version: string;
  now: number;
  random: () => number;
}

/**
 * Persists one failed run in ONE transaction. Keeps the job and cursor, never touches items, and
 * stores only `{ kind, at, retryAt }` in the error row (never bodies, URLs or cookies).
 * `rate_limited` and `network` back off exponentially; `auth_required` does not (the user must
 * act); `schema_changed` pauses periodic sync until the extension version changes.
 */
export async function recordError(
  platform: Platform,
  kind: ErrorKind,
  opts: RecordErrorOptions,
): Promise<SyncStateRow> {
  return db.transaction('rw', db.syncState, async () => {
    const existing = await db.syncState.get(platform);
    const attempts = (existing?.backoff?.attempts ?? 0) + 1;
    let backoff: SyncStateRow['backoff'];
    let failedVersion = existing?.failedVersion;

    if (kind === 'rate_limited' || kind === 'network' || kind === 'unknown') {
      backoff = { attempts, until: opts.now + nextDelay(attempts, opts.retryAfterSec, opts.random) };
    } else if (kind === 'schema_changed') {
      failedVersion = opts.version;
    }

    const next: SyncStateRow = {
      connected: false,
      firstImportDone: false,
      skipped: 0,
      ...existing,
      platform,
      error: { kind, at: opts.now, ...(backoff ? { retryAt: backoff.until } : {}) },
      backoff,
      failedVersion,
    };
    await db.syncState.put(next);
    return next;
  });
}

/** Sets a pause without counting a failure (a rate-limit header, not an error). */
export async function pauseUntil(platform: Platform, until: number): Promise<void> {
  await db.transaction('rw', db.syncState, async () => {
    const existing = await db.syncState.get(platform);
    await db.syncState.put({
      connected: false,
      firstImportDone: false,
      skipped: 0,
      ...existing,
      platform,
      backoff: { attempts: existing?.backoff?.attempts ?? 0, until },
    });
  });
}
