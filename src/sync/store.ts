import type { ErrorKind, NormalizedItem, Page } from '@/connectors/types';
import { db, type Item, type Platform, type SyncStateRow } from '@/db/db';
import { bumpSeq } from '@/db/items';
import { blockedDelay, nextDelay } from './backoff';

/** After this many consecutive `unknown` failures automatic retries stop. */
const UNKNOWN_STOP_AT = 3;
/** 403s needed (with at least two user-initiated runs among them) to call it a block. */
const BLOCK_AFTER_403S = 3;
const BLOCK_AFTER_USER_RUNS = 2;
/**
 * After this many consecutive automatic failed runs of a kind that needs the user (auth_required,
 * schema_changed, platform_blocked, unknown) only that platform stops auto-syncing (SYNC-04).
 * `rate_limited` and `network` never count: they heal on their own.
 */
export const FAILURE_PAUSE_AT = 3;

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

/**
 * Like `upsertSyncState`, but writes nothing unless the platform is still connected, checked inside
 * the same transaction. A running slice uses it so a disconnect that lands mid-request cannot be
 * undone by the slice's next bookkeeping write. Returns whether the patch was written.
 */
export async function upsertSyncStateIfConnected(
  platform: Platform,
  patch: Partial<Omit<SyncStateRow, 'platform'>>,
): Promise<boolean> {
  return db.transaction('rw', db.syncState, async () => {
    const existing = await db.syncState.get(platform);
    if (!existing?.connected) return false;
    await db.syncState.put({ ...existing, ...patch, platform });
    return true;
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
      ...(incoming.media ? { media: incoming.media } : {}),
      ...(incoming.lists ? { lists: unionLists(undefined, incoming.lists)! } : {}),
    };
  }
  const lists = unionLists(existing.lists, incoming.lists);
  return {
    ...existing,
    // Media and lists never degrade: a page without them keeps what is stored; lists are a set union.
    ...(incoming.media ? { media: incoming.media } : {}),
    ...(lists ? { lists } : {}),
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
  // CR-01: sortDate stays as first written, so a changed body needs its own signal. Bump the content revision of
  // every known item whose indexed content changed; the search index and the embeddings re-do exactly those.
  const changed = rows.filter((row, index) => {
    const before = existing[index];
    return before !== undefined && contentChanged(before, row);
  });
  if (changed.length > 0) {
    const revs = await db.revs.bulkGet(changed.map((row) => row.id));
    await db.revs.bulkPut(changed.map((row, i) => ({ id: row.id, rev: (revs[i]?.rev ?? 0) + 1 })));
  }
  await db.items.bulkPut(rows);
}

/** True when any field the keyword index or the embed text reads differs. */
function contentChanged(before: Item, after: Item): boolean {
  return (
    before.author !== after.author ||
    before.context !== after.context ||
    before.title !== after.title ||
    before.text !== after.text ||
    before.kind !== after.kind
  );
}

/** Room above the stored maximum for one incremental job: up to 1000 pages of 100 new saves. */
const INCREMENTAL_SPAN = 100_000;

async function maxSavedOrder(platform: Platform): Promise<number> {
  let max = 0;
  await db.items
    .where('[platform+isDemo]')
    .equals([platform, 0])
    .each((item) => {
      if ((item.savedOrder ?? 0) > max) max = item.savedOrder ?? 0;
    });
  return max;
}

/** What the engine decided when a page ends the job: when it ended and how a backfill ended. */
export interface FinishJob {
  at: number;
  outcome: NonNullable<SyncStateRow['lastFullImport']>['outcome'];
  /** True only for a complete backfill walk that saw at least one item. */
  markUnlisted: boolean;
  /**
   * A first-response read with nothing more this run: only `lastSyncedAt` is recorded and the job is
   * cleared, whatever the job mode. `firstImportDone`, `lastFullImport` and `partialImport` stay as they were.
   */
  drained?: boolean;
  /**
   * The platform let Diggit read only the top of these lists this run. The job is cleared and
   * `partialImport` recorded (with its `reason` when the connector gave one); `firstImportDone` and
   * `lastFullImport` stay as they were.
   */
  partial?: { lists: string[]; reason?: 'stalled' };
  /**
   * An automatic newest-page read saw a whole page of unknown items after the first import, so saves made
   * between runs may sit below it. Only meaningful with `drained`: records `partialImport` with reason
   * 'overflow' when no note exists yet (it never replaces another reason), so the next Sync now is a full walk.
   */
  overflow?: boolean;
}

/** The ordered set union of two lists: stored order first, new entries appended. */
function unionLists(stored: string[] | undefined, incoming: string[] | undefined): string[] | undefined {
  if (!stored && !incoming) return undefined;
  return [...new Set([...(stored ?? []), ...(incoming ?? [])])];
}

/**
 * Sets `stillListed = false` on this platform's real items the walk that started at `startedAt`
 * did not see. Never deletes: an absent item stays stored and searchable (SYNC-06). Must run
 * inside the caller's transaction (items table in scope). Returns how many rows changed.
 */
export async function markUnlisted(platform: Platform, startedAt: number): Promise<number> {
  return db.items
    .where('[platform+isDemo]')
    .equals([platform, 0])
    .filter((item) => (item.lastSeenAt ?? 0) < startedAt && item.stillListed !== false)
    .modify({ stillListed: false });
}

/** Which items of a page are already stored, from one lookup. Both flags are false for an empty page. */
export async function pageKnown(items: NormalizedItem[]): Promise<{ all: boolean; any: boolean }> {
  if (items.length === 0) return { all: false, any: false };
  const found = await db.items.bulkGet(items.map((item) => item.id));
  return { all: found.every((row) => row !== undefined), any: found.some((row) => row !== undefined) };
}

/** True when every item of the page is already stored (the stop signal of an incremental walk). */
export async function allKnown(items: NormalizedItem[]): Promise<boolean> {
  return (await pageKnown(items)).all;
}

/** True when at least one item of the page is already stored (a capture walk's stop signal once the first import is done). */
export async function anyKnown(items: NormalizedItem[]): Promise<boolean> {
  return (await pageKnown(items)).any;
}

/**
 * Opens a job on an idle, connected platform. THE ORDERING GATE: an incremental walk (which a capture
 * platform ends at its first already-known item) is allowed only when the first import is known to be
 * complete (`firstImportDone === true`), a full import was recorded (`lastFullImport`) and no
 * incomplete-import reason is recorded (an interrupted walk or an overflow). Anything else is a backfill,
 * so an interrupted first import is never mistaken for a finished one, even when `lastFullImport` is a
 * leftover (a reconnect) or every item of a page is already stored. A backfill job is always returned
 * untouched; an incremental job the gate does not allow is replaced by a fresh backfill job.
 */
export async function startJob(
  platform: Platform,
  args: { now: number; forceBackfill?: boolean },
): Promise<SyncJob | undefined> {
  return db.transaction('rw', db.syncState, async () => {
    const existing = await db.syncState.get(platform);
    if (!existing?.connected) return undefined;
    const incrementalAllowed =
      existing.firstImportDone === true &&
      existing.lastFullImport !== undefined &&
      existing.partialImport?.reason === undefined &&
      !args.forceBackfill;
    if (existing.job && (existing.job.mode === 'backfill' || incrementalAllowed)) return existing.job;
    const job: SyncJob = {
      id: crypto.randomUUID(),
      mode: incrementalAllowed ? 'incremental' : 'backfill',
      cursor: null,
      pageIndex: 0,
      itemsSeen: 0,
      startedAt: args.now,
    };
    await db.syncState.put({ ...existing, job });
    return job;
  });
}

/**
 * Opens an automatic newest-page read on a connected platform: any job (a backfill or an incremental
 * walk) is replaced by a fresh incremental job from the top, so the run reads one newest page and never
 * continues a walk. Returns that job, or undefined when the platform is not connected.
 */
export async function startNewestRead(platform: Platform, args: { now: number }): Promise<SyncJob | undefined> {
  return db.transaction('rw', db.syncState, async () => {
    const existing = await db.syncState.get(platform);
    if (!existing?.connected) return undefined;
    const job: SyncJob = {
      id: crypto.randomUUID(),
      mode: 'incremental',
      cursor: null,
      pageIndex: 0,
      itemsSeen: 0,
      startedAt: args.now,
    };
    await db.syncState.put({ ...existing, job });
    return job;
  });
}

/**
 * Ends a capture walk whose window or tab was closed, in ONE rw transaction: the job and session are
 * cleared and `lastSyncedAt` set. No error is recorded and no counter or import marker moves, so the
 * next Sync now simply starts again from the top. Writes nothing unless the platform is connected
 * with a job. Returns whether it wrote.
 *
 * With `opts.visible` (the closed session was a visible-window walk) a job that skipped something it
 * had not read yet (a backfill, or an incremental walk already past its first page) also leaves the
 * 'window_closed' note, so the row says the import is unfinished until a manual run reaches the end.
 * A job still on the first page of an incremental walk skipped nothing, so it leaves no note.
 */
export async function endCaptureWalk(platform: Platform, now: number, opts: { visible?: boolean } = {}): Promise<boolean> {
  return db.transaction('rw', db.syncState, async () => {
    const existing = await db.syncState.get(platform);
    if (!existing?.connected || !existing.job) return false;
    const cutShort = opts.visible === true && (existing.job.mode === 'backfill' || existing.job.pageIndex > 0);
    await db.syncState.put({
      ...existing,
      job: undefined,
      session: undefined,
      lastSyncedAt: now,
      ...(cutShort ? { partialImport: { at: now, lists: [], reason: 'window_closed' as const } } : {}),
    });
    return true;
  });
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
  finish?: FinishJob,
): Promise<SyncJob> {
  let advanced: SyncJob = {
    ...job,
    cursor: page.next,
    pageIndex: job.pageIndex + 1,
    itemsSeen: job.itemsSeen + page.items.length,
  };
  await db.transaction('rw', db.items, db.syncState, db.meta, db.revs, async () => {
    // A disconnect may have landed while this page was in flight: read `connected` inside the
    // transaction and write nothing (no items, no seq bump) unless the platform is still connected.
    const current = await db.syncState.get(platform);
    if (!current?.connected) return;
    // Incremental walks put new saves above everything stored; backfill keeps its listing-order slots.
    let slot = 0;
    if (job.mode === 'incremental') {
      const base = job.orderBase ?? (await maxSavedOrder(platform)) + INCREMENTAL_SPAN;
      advanced = { ...advanced, orderBase: base };
      slot = base;
    }
    await mergeItems(page.items, { now: Date.now(), orderBase: slot - job.pageIndex * 100 });
    seam?.afterMerge?.();
    // The lease is renewed in the same transaction, and only while this holder still owns it.
    const lease =
      renew && current.lease?.holder === renew.holder
        ? { ...current.lease, expiresAt: renew.expiresAt }
        : current.lease;
    // A finishing commit also closes the job, so the last page, the unlisting of items that fell
    // off a complete walk and the end-of-job bookkeeping all commit together or not at all.
    if (finish?.markUnlisted) await markUnlisted(platform, job.startedAt);
    // The lists seen so far: the ordered set union of the row's and every tag on this page's items.
    // Left as it was (undefined for Reddit) when no item carries a tag.
    const taggedLists = page.items.flatMap((item) => item.lists ?? []);
    const lists = taggedLists.length > 0 ? unionLists(current.lists, taggedLists) : current.lists;
    await db.syncState.put({
      ...current,
      platform,
      job: finish ? undefined : advanced,
      ...(finish
        ? {
            lastSyncedAt: finish.at,
            ...(job.mode === 'backfill' && !finish.drained && !finish.partial
              ? { firstImportDone: true, lastFullImport: { at: finish.at, outcome: finish.outcome } }
              : {}),
            // A partial finish records which lists stopped early; any walk that ends clears the note.
            // A drained read proves nothing about recovery, so it leaves the note as it was, except that an
            // overflowing newest page records the note when none exists (never over another reason).
            ...(finish.partial
              ? {
                  partialImport: {
                    at: finish.at,
                    lists: finish.partial.lists,
                    ...(finish.partial.reason ? { reason: finish.partial.reason } : {}),
                  },
                }
              : finish.drained
                ? finish.overflow && !current.partialImport
                  ? { partialImport: { at: finish.at, lists: [], reason: 'overflow' as const } }
                  : {}
                : { partialImport: undefined }),
          }
        : {}),
      ...(lists ? { lists } : {}),
      lease,
      // Children skipped as unknown or invalid, summed over the walk (the first page starts the count).
      skipped: (job.pageIndex === 0 ? 0 : current.skipped) + page.skipped,
      // A good page proves the platform is reachable and the format known: every failure
      // marker from earlier runs is over.
      error: undefined,
      backoff: undefined,
      consecutive403: undefined,
      consecutive403UserRuns: undefined,
      consecutiveUnknown: undefined,
      // A committed page also ends the run of consecutive failures (SYNC-04), atomically with the page.
      consecutiveFailures: undefined,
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

/**
 * Extends the lease while `holder` still owns it and the platform is still connected, in ONE rw
 * transaction. 'disconnected' means the row was disconnected (its lease cleared) under the caller;
 * 'lost' means another holder owns the lease now. Never creates a lease, so it cannot revive one.
 */
export async function renewLease(
  platform: Platform,
  args: { holder: string; now: number; leaseMs: number },
): Promise<'renewed' | 'disconnected' | 'lost'> {
  return db.transaction('rw', db.syncState, async () => {
    const existing = await db.syncState.get(platform);
    if (!existing?.connected) return 'disconnected';
    if (existing.lease?.holder !== args.holder) return 'lost';
    await db.syncState.put({ ...existing, lease: { ...existing.lease, expiresAt: args.now + args.leaseMs } });
    return 'renewed';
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
  /**
   * Write nothing unless the platform is still connected. A running slice sets this so a failure
   * that lands after a disconnect cannot leave an error or back-off on the disconnected row;
   * connect-time failures leave it off because the row is not connected yet.
   */
  onlyIfConnected?: boolean;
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
): Promise<SyncStateRow | undefined> {
  return db.transaction('rw', db.syncState, async () => {
    const existing = await db.syncState.get(platform);
    if (opts.onlyIfConnected && !existing?.connected) return undefined;
    let effective = kind;
    let backoff: SyncStateRow['backoff'];
    let failedVersion = existing?.failedVersion;

    // Only a 403 counts towards a block; any other outcome breaks the run of 403s.
    const is403 = kind === 'auth_required' && opts.status === 403;
    const consecutive403 = is403 ? (existing?.consecutive403 ?? 0) + 1 : undefined;
    const userRuns = is403 ? (existing?.consecutive403UserRuns ?? 0) + (opts.userInitiated ? 1 : 0) : undefined;
    const alreadyBlocked = existing?.error?.kind === 'platform_blocked';
    if (
      is403 &&
      (alreadyBlocked || ((consecutive403 ?? 0) >= BLOCK_AFTER_403S && (userRuns ?? 0) >= BLOCK_AFTER_USER_RUNS))
    ) {
      effective = 'platform_blocked';
    }

    const attempts = (existing?.backoff?.attempts ?? 0) + 1;
    let consecutiveUnknown: number | undefined;
    if (kind === 'platform_blocked') {
      // Raised directly by a capture connector for a login checkpoint: no retry time, so nothing
      // retries it by itself until a person starts a run and a page commits (04-UI-SPEC open item 3).
      backoff = undefined;
    } else if (effective === 'platform_blocked') {
      const blockedAttempts = alreadyBlocked ? attempts : 1;
      backoff = { attempts: blockedAttempts, until: opts.now + blockedDelay(blockedAttempts) };
    } else if (effective === 'rate_limited' || effective === 'network') {
      backoff = { attempts, until: opts.now + nextDelay(attempts, opts.retryAfterSec, opts.random) };
    } else if (effective === 'unknown') {
      // A user-initiated run starts the count afresh, so the stop is always lifted by a person.
      consecutiveUnknown = (opts.userInitiated ? 0 : (existing?.consecutiveUnknown ?? 0)) + 1;
      if (consecutiveUnknown < UNKNOWN_STOP_AT) {
        backoff = { attempts, until: opts.now + nextDelay(attempts, opts.retryAfterSec, opts.random) };
      }
    } else if (effective === 'schema_changed') {
      failedVersion = opts.version;
    }

    // Only kinds that need the user count toward the pause; network and rate_limited heal on their
    // own and leave the count as it was. A user-initiated run starts the count afresh.
    const counted =
      effective === 'auth_required' ||
      effective === 'schema_changed' ||
      effective === 'platform_blocked' ||
      effective === 'unknown';
    // The same format failure repeated under the version that already pinned it is one event, not a
    // new consecutive failure: the row stays exactly as it was (SYNC-05 idempotence).
    const repeatedFormatFailure =
      effective === 'schema_changed' && existing?.failedVersion === opts.version && !opts.userInitiated;
    const consecutiveFailures =
      counted && !repeatedFormatFailure
        ? (opts.userInitiated ? 0 : (existing?.consecutiveFailures ?? 0)) + 1
        : existing?.consecutiveFailures;

    const next: SyncStateRow = {
      connected: false,
      firstImportDone: false,
      skipped: 0,
      ...existing,
      platform,
      error: { kind: effective, at: opts.now, ...(backoff ? { retryAt: backoff.until } : {}) },
      backoff,
      consecutive403,
      consecutive403UserRuns: userRuns,
      consecutiveUnknown,
      consecutiveFailures,
      failedVersion,
    };
    await db.syncState.put(next);
    return next;
  });
}

/**
 * True when periodic and startup syncs must leave the platform alone: the format changed under
 * this extension version, or `unknown` failed repeatedly. A user-initiated run ignores this.
 */
export function isAutoRetryStopped(row: SyncStateRow, version: string): boolean {
  if (row.failedVersion !== undefined && row.failedVersion === version) return true;
  if ((row.consecutiveFailures ?? 0) >= FAILURE_PAUSE_AT) return true;
  // A login checkpoint has no retry time: only a person starting a run (and a committed page) lifts it.
  if (row.error?.kind === 'platform_blocked' && row.error.retryAt === undefined) return true;
  return row.error?.kind === 'unknown' && (row.consecutiveUnknown ?? 0) >= UNKNOWN_STOP_AT;
}

/** Everything a running or failed sync leaves in the row; disconnecting clears all of it. */
export const IDLE_MARKERS = {
  job: undefined,
  lease: undefined,
  backoff: undefined,
  error: undefined,
  consecutive403: undefined,
  consecutive403UserRuns: undefined,
  consecutiveUnknown: undefined,
  consecutiveFailures: undefined,
  failedVersion: undefined,
  lastRequestAt: undefined,
  session: undefined,
  consentAt: undefined,
  lists: undefined,
  partialImport: undefined,
} satisfies Partial<SyncStateRow>;

/**
 * Disconnects a platform in ONE rw transaction: the row becomes not connected with no job, lease,
 * back-off or error. With `deleteData` it also deletes the platform's REAL items (`[platform, 0]`,
 * demo rows are never touched), forgets the import history and bumps meta.seq so the search index
 * drops them. Safe to repeat: a second delete removes 0 rows. Returns how many items were deleted.
 */
export async function disconnectPlatform(
  platform: Platform,
  options: { deleteData: boolean },
): Promise<{ deleted: number }> {
  return db.transaction('rw', db.items, db.syncState, db.meta, db.embeddings, db.revs, async () => {
    const existing = await db.syncState.get(platform);
    let deleted = 0;
    if (options.deleteData) {
      // The vectors derived from the items go in the same transaction: deleting data deletes its embeddings.
      const ids = (await db.items.where('[platform+isDemo]').equals([platform, 0]).primaryKeys()) as string[];
      await db.items.bulkDelete(ids);
      await db.embeddings.bulkDelete(ids);
      await db.revs.bulkDelete(ids);
      deleted = ids.length;
      await bumpSeq();
    }
    await db.syncState.put({
      firstImportDone: false,
      skipped: 0,
      ...existing,
      platform,
      connected: false,
      accountName: undefined,
      ...IDLE_MARKERS,
      // With the items gone the import history no longer describes the library.
      ...(options.deleteData ? { firstImportDone: false, lastSyncedAt: undefined, lastFullImport: undefined } : {}),
    });
    return { deleted };
  });
}

/**
 * Marks a connected platform disconnected because its site access was revoked outside Diggit.
 * Items are kept. Returns false (and writes nothing) when the platform was not connected, so it is
 * idempotent with Diggit's own disconnect, which fires the same browser event.
 */
export async function markDisconnected(platform: Platform): Promise<boolean> {
  return db.transaction('rw', db.syncState, async () => {
    const existing = await db.syncState.get(platform);
    if (!existing?.connected) return false;
    await db.syncState.put({ ...existing, connected: false, accountName: undefined, ...IDLE_MARKERS });
    return true;
  });
}

/**
 * Sets a pause without counting a failure (a rate-limit header, not an error). Writes only while the
 * platform is connected, so a disconnect that landed first is not undone; returns whether it wrote.
 * The attempt count is read inside the transaction.
 */
export async function pauseUntil(platform: Platform, until: number): Promise<boolean> {
  return db.transaction('rw', db.syncState, async () => {
    const existing = await db.syncState.get(platform);
    if (!existing?.connected) return false;
    await db.syncState.put({ ...existing, backoff: { attempts: existing.backoff?.attempts ?? 0, until } });
    return true;
  });
}
