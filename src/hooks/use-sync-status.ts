import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { db, type Platform, type SyncStateRow } from '@/db/db';
import { PLATFORMS, type PlatformInfo } from '@/sync/registry';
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
  return { ...sync, status: deriveStatus(sync.row, { now, count: sync.count, connecting: false, declined: false, platform }) };
}

export interface PlatformStatusEntry {
  info: PlatformInfo;
  row: SyncStateRow | undefined;
  /** Live count of the platform's real (non-demo) items. */
  count: number;
  status: DerivedStatus;
}

/**
 * Every platform's sync row, live item count and derived status in one live query, in `PLATFORMS`
 * order. Used where one decision spans platforms (header attention, `Sync all`, the importing
 * wording); a single platform's row still reads `useSyncStatus`. No permission prompt is involved,
 * so `connecting` and `declined` are always false here.
 */
export function useAllDerivedStatus(): { ready: boolean; entries: PlatformStatusEntry[] } {
  const loaded = useLiveQuery(
    () =>
      Promise.all(
        PLATFORMS.map(async (info) => {
          const [row, count] = await Promise.all([
            db.syncState.get(info.id),
            db.items.where('[platform+isDemo]').equals([info.id, 0]).count(),
          ]);
          return { info, row, count };
        }),
      ),
    [],
  );
  const now = useNow();
  const entries = (loaded ?? []).map((entry) => ({
    ...entry,
    status: deriveStatus(entry.row, {
      now,
      count: entry.count,
      connecting: false,
      declined: false,
      platform: entry.info.id,
    }),
  }));
  return { ready: loaded !== undefined, entries };
}
