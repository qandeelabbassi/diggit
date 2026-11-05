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
  await db.transaction('rw', db.items, db.meta, db.embeddings, async () => {
    await deleteDemoRows();
    for (let i = 0; i < items.length; i += CHUNK) {
      await db.items.bulkPut(items.slice(i, i + CHUNK));
      afterChunk?.();
    }
    await bumpSeq();
  });
}

/**
 * Deletes the demo rows (isDemo 1) and their embeddings. Deleting data must delete the vectors derived from
 * it, so this runs inside the caller's transaction, which must include `items` and `embeddings`.
 */
async function deleteDemoRows(): Promise<void> {
  const ids = (await db.items.where('isDemo').equals(1).primaryKeys()) as string[];
  await db.items.bulkDelete(ids);
  await db.embeddings.bulkDelete(ids);
}

/** Deletes only demo rows (isDemo 1) and their embeddings and bumps meta.seq, in one transaction. */
export async function removeDemo(): Promise<void> {
  await db.transaction('rw', db.items, db.meta, db.embeddings, async () => {
    await deleteDemoRows();
    await bumpSeq();
  });
}

export async function getSeq(): Promise<number> {
  return (await db.meta.get('seq'))?.value ?? 0;
}
