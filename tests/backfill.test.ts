import { beforeEach, describe, expect, it } from 'vitest';
import { db, type EmbeddingRow, type Item } from '@/db/db';
import { removeDemo, seedDemo } from '@/db/items';
import { BUCKET_WINDOW, batchSize, bucketBatches, planBackfill, type ItemMeta, type RowMeta } from '@/embed/backfill';
import { buildEmbedText } from '@/embed/embed-text';
import { buildStandardLibrary } from '@/demo/standard-library';
import { disconnectPlatform } from '@/sync/store';

const SPACE = 'leaf-ir:q8:t1';
const NOW = Date.UTC(2026, 10, 1, 12);

const item = (id: string, sortDate: number, text: string | null = 'some text'): ItemMeta => ({ id, sortDate, text });
const row = (id: string, srcDate: number, embedderId = SPACE): RowMeta => ({ id, embedderId, srcDate });

describe('planBackfill', () => {
  it('lists eligible items newest first and excludes placeholder-only ones from m', () => {
    const plan = planBackfill([item('b', 100), item('a', 300), item('c', 200, null)], [], SPACE);
    expect(plan.todo).toEqual(['a', 'b']);
    expect(plan.m).toBe(2);
    expect(plan.n).toBe(0);
    expect(plan.orphans).toEqual([]);
  });

  it('breaks date ties by id so the order is deterministic', () => {
    const plan = planBackfill([item('z', 5), item('a', 5), item('m', 5)], [], SPACE);
    expect(plan.todo).toEqual(['a', 'm', 'z']);
  });

  it('counts an up-to-date row as done and keeps it out of todo and orphans', () => {
    const plan = planBackfill([item('a', 300), item('b', 200)], [row('a', 300)], SPACE);
    expect(plan.todo).toEqual(['b']);
    expect(plan.n).toBe(1);
    expect(plan.orphans).toEqual([]);
  });

  it('treats a row of another embedder space as an orphan and re-embeds the item', () => {
    const plan = planBackfill([item('a', 300)], [row('a', 300, 'leaf-ir:fp16:t1')], SPACE);
    expect(plan.todo).toEqual(['a']);
    expect(plan.orphans).toEqual(['a']);
    expect(plan.n).toBe(0);
  });

  it('treats a row whose item is gone, or is no longer embeddable, as an orphan', () => {
    const plan = planBackfill([item('c', 200, null)], [row('gone', 1), row('c', 200)], SPACE);
    expect(plan.orphans.sort()).toEqual(['c', 'gone']);
    expect(plan.todo).toEqual([]);
    expect(plan.m).toBe(0);
  });

  it('re-embeds a row with a stale srcDate without calling it an orphan', () => {
    const plan = planBackfill([item('a', 300)], [row('a', 111)], SPACE);
    expect(plan.todo).toEqual(['a']);
    expect(plan.orphans).toEqual([]);
    expect(plan.n).toBe(0);
  });
});

describe('batching', () => {
  it('uses 32 on WebGPU and 8 on WASM, and shrinks to 16 and 4 for 1.5 s after typing', () => {
    expect(batchSize('webgpu', 0, 1000)).toBe(32);
    expect(batchSize('wasm', 0, 1000)).toBe(8);
    expect(batchSize('webgpu', 2500, 1000)).toBe(16);
    expect(batchSize('wasm', 2500, 1000)).toBe(4);
    // The window is over exactly at typingUntil.
    expect(batchSize('wasm', 1000, 1000)).toBe(8);
  });

  it('groups a window by text length and keeps windows in newest-first order', () => {
    const ids = Array.from({ length: BUCKET_WINDOW + 3 }, (_v, i) => `id${String(i).padStart(4, '0')}`);
    // Within the first window, longer ids first; the 3 items after the window must come last.
    const lengthOf = (id: string) => (ids.indexOf(id) < BUCKET_WINDOW ? BUCKET_WINDOW - ids.indexOf(id) : 1);
    const batches = bucketBatches(ids, lengthOf, 'wasm', 0, 1);
    const flat = batches.flat();
    expect(flat).toHaveLength(ids.length);
    expect(new Set(flat).size).toBe(ids.length);
    // Ascending length inside the first window means the originally-last window item comes first.
    expect(flat[0]).toBe(ids[BUCKET_WINDOW - 1]);
    expect(flat.slice(-3)).toEqual(ids.slice(-3));
    expect(batches[0]).toHaveLength(8);
    expect(bucketBatches(ids, lengthOf, 'webgpu', 0, 1)[0]).toHaveLength(32);
    expect(bucketBatches(ids, lengthOf, 'wasm', 5000, 1)[0]).toHaveLength(4);
  });
});

/** What the embed Worker does per batch: build the text, write a row. Vectors are irrelevant to the plan. */
async function embedBatch(ids: string[], embedderId: string): Promise<void> {
  const items = (await db.items.bulkGet(ids)).filter((i): i is Item => i !== undefined);
  const rows: EmbeddingRow[] = items.map((i) => ({ id: i.id, embedderId, vec: new Float32Array(4), srcDate: i.sortDate }));
  await db.embeddings.bulkPut(rows);
}

async function planFromDb(embedderId: string) {
  const items = (await db.items.toArray()).map((i) => ({ id: i.id, sortDate: i.sortDate, text: buildEmbedText(i) }));
  const rows = (await db.embeddings.toArray()).map((r) => ({ id: r.id, embedderId: r.embedderId, srcDate: r.srcDate }));
  return planBackfill(items, rows, embedderId);
}

const reddit = (n: number): Item => ({
  id: `reddit:t3_${n}`,
  platform: 'reddit',
  author: 'someone',
  context: 'typescript',
  title: `Real reddit post number ${n}`,
  text: `Body of reddit post ${n}`,
  url: `https://example.invalid/${n}`,
  dateKind: 'saved',
  sortDate: NOW - n * 1000,
  isDemo: 0,
});

beforeEach(async () => {
  await db.open();
  await db.items.clear();
  await db.meta.clear();
  await db.syncState.clear();
  await db.embeddings.clear();
});

describe('resume after a restart', () => {
  it('plans only the missing items after two batches, with no duplicate rows', async () => {
    await db.items.bulkPut(Array.from({ length: 20 }, (_v, i) => reddit(i)));
    const first = await planFromDb(SPACE);
    expect(first.todo).toHaveLength(20);

    // Two batches of 8 run, then the process dies: nothing is carried over but the database.
    await embedBatch(first.todo.slice(0, 8), SPACE);
    await embedBatch(first.todo.slice(8, 16), SPACE);

    const second = await planFromDb(SPACE);
    expect(second.todo).toEqual(first.todo.slice(16));
    expect(second.n).toBe(16);

    await embedBatch(second.todo, SPACE);
    // Re-running a batch that already persisted (a crash between write and bookkeeping) adds no rows.
    await embedBatch(first.todo.slice(0, 8), SPACE);
    expect(await db.embeddings.count()).toBe(second.m);
    expect((await planFromDb(SPACE)).todo).toEqual([]);
  });

  it('never gives a placeholder-only item a row', async () => {
    const removed: Item = { ...reddit(1), id: 'reddit:t3_removed', title: undefined, text: '[removed]' };
    const privateVideo: Item = {
      ...reddit(2),
      id: 'youtube:abc',
      platform: 'youtube',
      title: '[Private video]',
      text: '',
    };
    await db.items.bulkPut([removed, privateVideo, reddit(3)]);
    const plan = await planFromDb(SPACE);
    expect(plan.todo).toEqual(['reddit:t3_3']);
    expect(plan.m).toBe(1);
  });

  it('re-embeds under a new space and sweeps the old rows when the embedder id changes', async () => {
    await db.items.bulkPut([reddit(1), reddit(2)]);
    await embedBatch(['reddit:t3_1', 'reddit:t3_2'], 'leaf-ir:fp16:t1');
    const plan = await planFromDb(SPACE);
    expect(plan.todo).toHaveLength(2);
    expect(plan.orphans.sort()).toEqual(['reddit:t3_1', 'reddit:t3_2']);
    await db.embeddings.bulkDelete(plan.orphans);
    await embedBatch(plan.todo, SPACE);
    expect(await db.embeddings.where('embedderId').equals('leaf-ir:fp16:t1').count()).toBe(0);
    expect(await db.embeddings.where('embedderId').equals(SPACE).count()).toBe(2);
  });
});

describe('deleting data deletes the derived vectors', () => {
  it('disconnect with delete removes the real Reddit items embeddings and leaves demo rows alone', async () => {
    await seedDemo(buildStandardLibrary(NOW));
    await db.items.bulkPut([reddit(1), reddit(2)]);
    const all = await planFromDb(SPACE);
    await embedBatch(all.todo, SPACE);
    const total = await db.embeddings.count();
    expect(total).toBe(42);

    const { deleted } = await disconnectPlatform('reddit', { deleteData: true });
    expect(deleted).toBe(2);
    expect(await db.embeddings.get('reddit:t3_1')).toBeUndefined();
    expect(await db.embeddings.get('reddit:t3_2')).toBeUndefined();
    expect(await db.embeddings.count()).toBe(40);
  });

  it('disconnect without delete keeps the items and their embeddings', async () => {
    await db.items.bulkPut([reddit(1)]);
    await embedBatch(['reddit:t3_1'], SPACE);
    await disconnectPlatform('reddit', { deleteData: false });
    expect(await db.embeddings.count()).toBe(1);
  });

  it('removing the demo library removes its embeddings and keeps real ones', async () => {
    await seedDemo(buildStandardLibrary(NOW));
    await db.items.bulkPut([reddit(1)]);
    await embedBatch((await planFromDb(SPACE)).todo, SPACE);
    expect(await db.embeddings.count()).toBe(41);
    await removeDemo();
    expect(await db.embeddings.count()).toBe(1);
    expect(await db.embeddings.get('reddit:t3_1')).toBeDefined();
  });

  it('re-seeding the demo library drops the old demo embeddings in the same transaction', async () => {
    await seedDemo(buildStandardLibrary(NOW));
    await embedBatch((await planFromDb(SPACE)).todo, SPACE);
    expect(await db.embeddings.count()).toBe(40);
    await seedDemo(buildStandardLibrary(NOW + 86_400_000), () => {
      throw new Error('crash after the first chunk');
    }).catch(() => undefined);
    // The aborted seed rolled back everything, embeddings included.
    expect(await db.embeddings.count()).toBe(40);
    await seedDemo(buildStandardLibrary(NOW + 86_400_000));
    expect(await db.embeddings.count()).toBe(0);
  });
});
