import { useCallback, useMemo, useReducer } from 'react';
import { db, type Item } from '@/db/db';

/** Rows are fetched in blocks of this many ids (D-08: the page bulkGets only the visible rows). */
export const BLOCK = 32;

export interface Rows {
  /** The loaded item for an id, or undefined while its block is still loading. */
  get(id: string): Item | undefined;
  /** Requests every block that covers the index range, once each. */
  ensure(startIndex: number, endIndex: number): void;
}

interface Store {
  rows: Map<string, Item>;
  requested: Set<number>;
}

/**
 * Lazy row loading for a virtualized list: `ensure` bulkGets the blocks the visible window touches.
 * A new `ids` array (new query, or a library change) starts from an empty cache.
 */
export function useRows(ids: string[]): Rows {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new ids array deliberately starts a new cache
  const store = useMemo<Store>(() => ({ rows: new Map(), requested: new Set() }), [ids]);
  const [, bump] = useReducer((n: number) => n + 1, 0);

  const ensure = useCallback(
    (startIndex: number, endIndex: number) => {
      if (ids.length === 0) return;
      const first = Math.floor(Math.max(0, startIndex) / BLOCK);
      const last = Math.floor(Math.min(ids.length - 1, endIndex) / BLOCK);
      for (let block = first; block <= last; block++) {
        if (store.requested.has(block)) continue;
        store.requested.add(block);
        db.items.bulkGet(ids.slice(block * BLOCK, (block + 1) * BLOCK)).then(
          (found) => {
            for (const item of found) if (item) store.rows.set(item.id, item);
            bump();
          },
          () => {
            // Allow a later ensure to retry this block.
            store.requested.delete(block);
          },
        );
      }
    },
    [ids, store],
  );

  // `bump` re-renders the component that owns this hook after a block arrives; `get` reads the store.
  return useMemo<Rows>(() => ({ get: (id) => store.rows.get(id), ensure }), [store, ensure]);
}
