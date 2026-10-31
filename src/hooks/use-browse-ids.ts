import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/db/db';

/**
 * Every item id, newest first. Browse is read page-side from Dexie (D-14), no search call.
 * Equal sortDate values come back in primary key order, reversed, so the order is sortDate desc
 * then id desc and stays stable across reloads. `undefined` until the first read resolves.
 */
export function useBrowseIds(): string[] | undefined {
  return useLiveQuery(() => db.items.orderBy('sortDate').reverse().primaryKeys());
}
