import type { Connector } from '@/connectors/types';
import type { Platform } from '@/db/db';
import { commitPage, getSyncState, upsertSyncState } from './store';

export interface SliceDeps {
  connector: Connector;
  platform: Platform;
  now: () => number;
  signal: AbortSignal;
}

/**
 * Walks the platform's listing from the stored cursor, one atomic commitPage per page, until the
 * listing is exhausted. Pure: no `browser.*`. Lease, pacing, budget, back-off and incremental
 * mode grow this deps object in later plans; the call shape stays.
 */
export async function runSlice(deps: SliceDeps): Promise<void> {
  const { connector, platform, now, signal } = deps;
  const row = await getSyncState(platform);
  if (!row?.job) return;
  let job = row.job;

  for (;;) {
    signal.throwIfAborted();
    const page = await connector.getPage(job.cursor, signal);
    job = await commitPage(platform, page, job);
    if (page.next === null) break;
  }

  const at = now();
  await upsertSyncState(platform, {
    job: undefined,
    firstImportDone: true,
    lastSyncedAt: at,
    lastFullImport: { at, outcome: 'reachedEnd' },
  });
}
