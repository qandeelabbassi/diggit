import type { Connector } from '@/connectors/types';
import type { Platform } from '@/db/db';
import { acquireLease, commitPage, getSyncState, releaseLease, upsertSyncState } from './store';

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
  /** Wall-clock budget for one slice; a service worker request chain must stay well under 5 min. */
  budgetMs?: number;
  leaseMs?: number;
  /** Gap between requests to one platform, jittered between minMs and maxMs. */
  pacing?: { minMs: number; maxMs: number };
  /** Test-only throw points; production passes none. */
  failpoint?: (name: 'afterFetch' | 'afterCommit') => void;
}

const REQUEST_TIMEOUT_MS = 20_000;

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
  const started = now();

  if (!(await acquireLease(platform, { holder, swId, now: now(), leaseMs }))) return { status: 'leased' };
  try {
    for (;;) {
      if (signal.aborted) return { status: 'aborted' };
      const row = await getSyncState(platform);
      if (!row?.job) return { status: 'done' };
      let job = row.job;
      if (now() - started >= budgetMs) return { status: 'more' };

      if (row.lastRequestAt !== undefined) {
        const gap = pacing.minMs + random() * (pacing.maxMs - pacing.minMs);
        const wait = row.lastRequestAt + gap - now();
        if (wait > 0) await sleep(wait);
        if (signal.aborted) return { status: 'aborted' };
      }
      await upsertSyncState(platform, { lastRequestAt: now() });

      const page = await connector.getPage(
        job.cursor,
        AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      );
      deps.failpoint?.('afterFetch');
      job = await commitPage(platform, page, job, undefined, { holder, expiresAt: now() + leaseMs });
      deps.failpoint?.('afterCommit');
      if (page.next !== null) continue;

      const at = now();
      await upsertSyncState(platform, {
        job: undefined,
        firstImportDone: true,
        lastSyncedAt: at,
        lastFullImport: { at, outcome: 'reachedEnd' },
      });
      return { status: 'done' };
    }
  } catch (error) {
    if (signal.aborted) return { status: 'aborted' };
    return { status: 'error', error };
  } finally {
    await releaseLease(platform, holder);
  }
}
