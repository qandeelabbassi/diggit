import { ConnectorError, toErrorKind, type Connector } from '@/connectors/types';
import type { Platform } from '@/db/db';
import {
  acquireLease,
  commitPage,
  getSyncState,
  pageKnown,
  pauseUntil,
  recordError,
  releaseLease,
  renewLease,
  startJob,
  startNewestRead,
  upsertSyncStateIfConnected,
  type FinishJob,
} from './store';

export type SliceStatus = 'done' | 'more' | 'leased' | 'error' | 'aborted';

export interface SliceResult {
  status: SliceStatus;
  /** Set when `status` is 'error'. */
  error?: unknown;
}

export interface SliceDeps {
  connector: Connector;
  platform: Platform;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  /** Unique per runSlice call, so two slices in one service worker still exclude each other. */
  holder: string;
  /** Unique per service worker instance; a lease from another swId is stale. */
  swId: string;
  signal: AbortSignal;
  /** Extension version, pinned as `failedVersion` when the platform's format changes. */
  version?: string;
  /** True when a person asked for this run (a button), false for alarms and startup. */
  userInitiated?: boolean;
  /** Wall-clock budget for one slice; a service worker request chain must stay well under 5 min. */
  budgetMs?: number;
  leaseMs?: number;
  /** Gap between requests to one platform, jittered between minMs and maxMs. */
  pacing?: { minMs: number; maxMs: number };
  /**
   * Start a job when the platform is idle (a backfill until a full import finished, an incremental
   * walk after). Without it an idle platform ends 'done' at once. `forceBackfill` re-walks it all.
   */
  startIfIdle?: { forceBackfill?: boolean };
  /**
   * An automatic capture run: replace any job with a fresh newest-page read, fetch that one page, commit it
   * and stop. The finish is always a drained read, so it never clears a partial-import note and never marks
   * the import complete, even when its page is the end of the list.
   */
  newestOnly?: boolean;
  /**
   * Capture platforms: a backfill page that was entirely stored before its commit (an interrupted import
   * re-walking what it already read) is followed by a KNOWN_PAGE_GAP_MS gap instead of the pacing gap.
   * The first page that holds a new item restores the normal gap; a new slice starts with the normal gap.
   */
  fastSkipKnown?: boolean;
  /**
   * Capture platforms: an incremental walk ends on the first page that holds ANY stored item (instead of
   * a page that is entirely stored). An incremental job only exists once the first import is done.
   */
  stopAtFirstKnown?: boolean;
  /**
   * Where the platform caps its listing, from its descriptor. A walk that ends before this is a
   * real end; `null` means the platform never caps (never labelled hitCap). Absent: 10 pages / 900 items.
   */
  capHint?: { pages: number; items: number } | null;
  /** Per-request timeout of the account lookup and each page fetch (default 20 s). */
  requestTimeoutMs?: number;
  /** Test-only throw points; production passes none. */
  failpoint?: (name: 'afterFetch' | 'afterCommit') => void;
}

const REQUEST_TIMEOUT_MS = 20_000;
/** The gap after a fully known backfill page when `fastSkipKnown` is set (never longer than the normal gap). */
export const KNOWN_PAGE_GAP_MS = 500;
/** A rate-limit header can pause a platform for at most this long. */
const MAX_RATE_PAUSE_MS = 10 * 60_000;
/** Fewer remaining requests than this and the platform is left alone until its window resets. */
const RATE_FLOOR = 2;
/** A backfill that reaches the end after this many pages or items probably hit the platform's cap. */
const CAP_PAGES = 10;
const CAP_ITEMS = 900;

/**
 * Walks the platform's listing from the stored cursor, one atomic commitPage per page, under a
 * lease, paced, until the listing is exhausted or the budget is spent. Pure: no `browser.*`.
 * Abort is a normal end (no error row). The lease is released on every exit path.
 */
export async function runSlice(deps: SliceDeps): Promise<SliceResult> {
  const { connector, platform, now, sleep, random, holder, swId, signal } = deps;
  const budgetMs = deps.budgetMs ?? 25_000;
  const leaseMs = deps.leaseMs ?? 45_000;
  const pacing = deps.pacing ?? { minMs: 2000, maxMs: 5000 };
  const requestTimeoutMs = deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const started = now();
  let accountChecked = false;
  /** The previous committed page of THIS slice was entirely stored before its commit (fast-skip gap). */
  let previousPageKnown = false;

  /** Null when the lease was extended, else the slice result to end with. */
  const renew = async (): Promise<SliceResult | null> => {
    const outcome = await renewLease(platform, { holder, now: now(), leaseMs });
    if (outcome === 'renewed') return null;
    return { status: outcome === 'lost' ? 'leased' : 'aborted' };
  };

  if (!(await acquireLease(platform, { holder, swId, now: now(), leaseMs }))) return { status: 'leased' };
  try {
    if (deps.newestOnly) {
      await startNewestRead(platform, { now: now() });
    } else if (deps.startIfIdle) {
      await startJob(platform, { now: now(), ...(deps.startIfIdle.forceBackfill ? { forceBackfill: true } : {}) });
    }
    for (;;) {
      if (signal.aborted) return { status: 'aborted' };
      const row = await getSyncState(platform);
      if (!row?.job) return { status: 'done' };
      const job = row.job;
      if (now() - started >= budgetMs) return { status: 'more' };

      if (row.lastRequestAt !== undefined) {
        const normalGap = pacing.minMs + random() * (pacing.maxMs - pacing.minMs);
        const gap =
          deps.fastSkipKnown && job.mode === 'backfill' && previousPageKnown
            ? Math.min(KNOWN_PAGE_GAP_MS, normalGap)
            : normalGap;
        const wait = row.lastRequestAt + gap - now();
        if (wait > 0) await sleep(wait);
        if (signal.aborted) return { status: 'aborted' };
      }
      // A write that is refused means the platform was disconnected under this slice: end quietly.
      if (!(await upsertSyncStateIfConnected(platform, { lastRequestAt: now() }))) return { status: 'aborted' };
      // The lease is renewed before every request, so a slow iteration (pacing wait plus two
      // 20 s requests) cannot outlive it and let a second runner walk the same job.
      const early = await renew();
      if (early) return early;

      if (!accountChecked) {
        // The connector caches the name, so this replaces the lookup its first getPage would make.
        const account = await connector.account(AbortSignal.any([signal, AbortSignal.timeout(requestTimeoutMs)]));
        accountChecked = true;
        if (account.name !== row.accountName) {
          // A different Reddit account accumulates into the same library; its listing starts fresh,
          // so a cursor from the previous account is dropped.
          const switched = row.accountName !== undefined && job.cursor !== null;
          const written = await upsertSyncStateIfConnected(platform, {
            accountName: account.name,
            ...(switched ? { job: { ...job, cursor: null, pageIndex: 0, itemsSeen: 0 } } : {}),
          });
          if (!written) return { status: 'aborted' };
          if (switched) continue;
        }
      }

      const late = await renew();
      if (late) return late;
      const page = await connector.getPage(
        job.cursor,
        AbortSignal.any([signal, AbortSignal.timeout(requestTimeoutMs)]),
      );
      deps.failpoint?.('afterFetch');
      // A partial page: the connector read the top of some lists but the platform refused the rest.
      // The items commit, the row records which lists stopped early, and nothing is finished,
      // unlisted or counted as a failure. Checked before every other end so it is never mistaken for one.
      if (page.partial) {
        const partialFinish: FinishJob = { at: now(), outcome: 'reachedEnd', markUnlisted: false, partial: page.partial };
        await commitPage(platform, page, job, undefined, { holder, expiresAt: now() + leaseMs }, partialFinish);
        deps.failpoint?.('afterCommit');
        return { status: 'done' };
      }
      // A drained first-response read has nothing more this run. It is never an end of list: only
      // lastSyncedAt is recorded, in a backfill job too, so a cheap read never advances a backfill.
      if (page.drained) {
        const drainedFinish: FinishJob = { at: now(), outcome: 'reachedEnd', markUnlisted: false, drained: true };
        await commitPage(platform, page, job, undefined, { holder, expiresAt: now() + leaseMs }, drainedFinish);
        deps.failpoint?.('afterCommit');
        return { status: 'done' };
      }
      // Which of this page's items are already stored, read before the commit changes the answer. Only the
      // walks that act on it look: a newest-page read (overflow), an incremental walk (its stop) and a
      // fast-skipping backfill (its gap).
      const known =
        deps.newestOnly || deps.fastSkipKnown || job.mode === 'incremental' ? await pageKnown(page.items) : undefined;
      // An automatic newest-page read commits its one page and stops, always as a drained finish: it never
      // continues a walk, and commitPage clears partialImport on every finish that is neither partial nor
      // drained, so any other finish here would erase a window_closed, stalled or overflow note. After the
      // first import, a page of items none of which is stored (and that is not the end of the list) means
      // saves made since the last run may sit below it: the finish asks for an 'overflow' note so the next
      // Sync now is a full walk.
      if (deps.newestOnly) {
        const overflow = row.firstImportDone && page.items.length > 0 && known?.any === false && page.exhausted !== true;
        const newestFinish: FinishJob = {
          at: now(),
          outcome: 'reachedEnd',
          markUnlisted: false,
          drained: true,
          ...(overflow ? { overflow: true } : {}),
        };
        await commitPage(platform, page, job, undefined, { holder, expiresAt: now() + leaseMs }, newestFinish);
        deps.failpoint?.('afterCommit');
        return { status: 'done' };
      }
      // An empty page past the start means the cursor went stale (the platform ignores it). Restart
      // from the top once; a second time it is an end that proves nothing. A connector that saw an
      // authoritative end in the content (`exhausted`) is not a stale cursor: it ends the job.
      const emptyPastStart = page.items.length === 0 && job.pageIndex > 0;
      if (emptyPastStart && !job.restarted && !page.exhausted) {
        const restarted = await upsertSyncStateIfConnected(platform, {
          job: { ...job, cursor: null, pageIndex: 0, itemsSeen: 0, restarted: true },
        });
        if (!restarted) return { status: 'aborted' };
        continue;
      }
      // An incremental walk ends on the first page it already knows entirely, or at the listing end.
      const exhausted = page.exhausted === true;
      const ends =
        page.next === null ||
        exhausted ||
        emptyPastStart ||
        (job.mode === 'incremental' && (deps.stopAtFirstKnown ? known?.any === true : known?.all === true));
      const walked = job.itemsSeen + page.items.length;
      const cap = deps.capHint === undefined ? { pages: CAP_PAGES, items: CAP_ITEMS } : deps.capHint;
      const finish: FinishJob | undefined = ends
        ? {
            at: now(),
            outcome:
              page.next === null && cap !== null && (job.pageIndex + 1 >= cap.pages || walked >= cap.items)
                ? 'hitCap'
                : 'reachedEnd',
            // Only a complete backfill that saw something may conclude that absent items fell off.
            // An exhausted page is an authoritative end; a bare empty page past the start proves nothing.
            markUnlisted:
              job.mode === 'backfill' && (page.next === null || exhausted) && (!emptyPastStart || exhausted) && walked > 0,
          }
        : undefined;
      await commitPage(platform, page, job, undefined, { holder, expiresAt: now() + leaseMs }, finish);
      previousPageKnown = known?.all === true;
      deps.failpoint?.('afterCommit');
      if (finish) return { status: 'done' };
      const hint = page.rateHint;
      if (hint && hint.remaining < RATE_FLOOR) {
        // Headers are untrusted and optional: pause (capped), count no failure, end the slice.
        const paused = await pauseUntil(platform, now() + Math.min(hint.resetSec * 1000, MAX_RATE_PAUSE_MS));
        return { status: paused ? 'more' : 'aborted' };
      }
    }
  } catch (error) {
    if (signal.aborted) return { status: 'aborted' };
    // The failure is persisted before the lease is released; a failed write must not hide the
    // original error.
    await recordError(platform, toErrorKind(error), {
      status: error instanceof ConnectorError ? error.status : undefined,
      retryAfterSec: error instanceof ConnectorError ? error.retryAfterSec : undefined,
      userInitiated: deps.userInitiated ?? false,
      version: deps.version ?? '',
      now: now(),
      random,
      onlyIfConnected: true,
    }).catch(() => undefined);
    return { status: 'error', error };
  } finally {
    await releaseLease(platform, holder);
  }
}
