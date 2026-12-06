import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/db/db';

/**
 * The newest `limit` item ids, newest first, for the palette before anything is typed (D-02). It reads the head of the
 * `sortDate` index only, so a 10k library is never scanned (useBrowseIds reads every id). Equal dates come back in
 * primary key order, reversed: the same order as the full page's browse list. `undefined` until the first read resolves.
 */
export function useRecentIds(limit = 8): string[] | undefined {
  return useLiveQuery(() => db.items.orderBy('sortDate').reverse().limit(limit).primaryKeys(), [limit]);
}
