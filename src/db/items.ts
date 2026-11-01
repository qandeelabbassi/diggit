import { db, type Item } from './db';

const CHUNK = 1000;

export async function bumpSeq(): Promise<void> {
  const current = (await db.meta.get('seq'))?.value ?? 0;
  await db.meta.put({ key: 'seq', value: current + 1 });
}

/**
 * Replaces the demo library in ONE transaction: clears existing isDemo rows,
 * writes the new items in chunks, bumps meta.seq. Only Dexie calls are awaited
 * inside the transaction. Rows with isDemo 0 are never touched.
 *
 * `afterChunk` is a test seam (a throw aborts the transaction); production
 * callers never pass it.
 */
export async function seedDemo(items: Item[], afterChunk?: () => void): Promise<void> {
  await db.transaction('rw', db.items, db.meta, async () => {
    await db.items.where('isDemo').equals(1).delete();
    for (let i = 0; i < items.length; i += CHUNK) {
      await db.items.bulkPut(items.slice(i, i + CHUNK));
      afterChunk?.();
    }
    await bumpSeq();
  });
}

/** Deletes only demo rows (isDemo 1) and bumps meta.seq, in one transaction. */
export async function removeDemo(): Promise<void> {
  await db.transaction('rw', db.items, db.meta, async () => {
    await db.items.where('isDemo').equals(1).delete();
    await bumpSeq();
  });
}

export async function getSeq(): Promise<number> {
  return (await db.meta.get('seq'))?.value ?? 0;
}
