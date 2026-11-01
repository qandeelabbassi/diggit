import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { db, type Platform, type SyncStateRow } from '@/db/db';
import { deriveStatus, type DerivedStatus } from '@/sync/status';

export interface SyncStatus {
  /** False until both Dexie reads resolve; controls stay disabled meanwhile. */
  ready: boolean;
  row: SyncStateRow | undefined;
  /** Live count of this platform's real (non-demo) items, straight from Dexie. */
  count: number;
}

/** Live sync row and item count for one platform. */
export function useSyncStatus(platform: Platform): SyncStatus {
  const loaded = useLiveQuery(async () => {
    const [row, count] = await Promise.all([
      db.syncState.get(platform),
      db.items.where('[platform+isDemo]').equals([platform, 0]).count(),
    ]);
    return { row, count };
  }, [platform]);
  return { ready: loaded !== undefined, row: loaded?.row, count: loaded?.count ?? 0 };
}

/** The current time, refreshed every `everyMs`, so relative wording (`Synced 5 min ago`) stays honest. */
export function useNow(everyMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** The status a platform's row shows when no permission prompt is involved (header, button). */
export function useDerivedStatus(platform: Platform): SyncStatus & { status: DerivedStatus } {
  const sync = useSyncStatus(platform);
  const now = useNow();
  return { ...sync, status: deriveStatus(sync.row, { now, count: sync.count, connecting: false, declined: false }) };
}
