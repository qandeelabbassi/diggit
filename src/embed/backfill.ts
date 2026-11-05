// Pure decisions for the embedding backfill (SRCH-02, D-08, D-10): what still needs a vector, which stored
// rows are garbage, and how to group the work into batches. No browser.*, Dexie or Worker globals, so the
// embed Worker and the unit tests share it.

export interface ItemMeta {
  id: string;
  sortDate: number;
  /** The item's content revision (0 when it never changed after first import). */
  rev?: number;
  /**
   * The embed text, or null when the item has nothing real to embed (placeholder-only). planBackfill only
   * tests for null, so a caller that already knows an item is up to date may pass any non-null string
   * (for example '') and avoid holding the full text.
   */
  text: string | null;
}

export interface RowMeta {
  id: string;
  embedderId: string;
  srcDate: number;
  /** The content revision the row was embedded at (0 when absent). */
  srcRev?: number;
}

export interface BackfillPlan {
  /** Item ids that need a (new) vector, newest first. */
  todo: string[];
  /** Embedding row ids to delete: item gone, item no longer embeddable, or a different embedder space. */
  orphans: string[];
  /** Items eligible for a vector (real text). Placeholder-only items are excluded. */
  m: number;
  /** Eligible items that already have an up-to-date vector in the wanted embedder space. */
  n: number;
}

/**
 * Reconciles items against stored embedding rows for one embedder space.
 * - an eligible item with no row in `embedderId`, or whose row has a different srcDate or content revision, goes to `todo`;
 * - a row whose item is gone, is no longer embeddable, or belongs to another space is an orphan.
 * A row with a stale srcDate is NOT an orphan: the next write replaces it in place (never a duplicate).
 */
export function planBackfill(items: readonly ItemMeta[], rows: readonly RowMeta[], embedderId: string): BackfillPlan {
  const byItem = new Map(items.map((item) => [item.id, item] as const));
  const current = new Map<string, RowMeta>();
  const orphans: string[] = [];
  for (const row of rows) {
    const item = byItem.get(row.id);
    if (row.embedderId !== embedderId || item === undefined || item.text === null) orphans.push(row.id);
    else current.set(row.id, row);
  }

  const todo: ItemMeta[] = [];
  let m = 0;
  let n = 0;
  for (const item of items) {
    if (item.text === null) continue;
    m += 1;
    const row = current.get(item.id);
    if (row !== undefined && row.srcDate === item.sortDate && (row.srcRev ?? 0) === (item.rev ?? 0)) n += 1;
    else todo.push(item);
  }
  // Newest first; the id breaks ties so the order is deterministic.
  todo.sort((a, b) => b.sortDate - a.sortDate || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { todo: todo.map((item) => item.id), orphans, m, n };
}

export type BackfillBackend = 'webgpu' | 'wasm';

/** Texts per embed call (research Pattern 2): WebGPU 32, WASM 8, halved while the user is typing. */
export function batchSize(backend: BackfillBackend, typingUntil: number, now: number): number {
  const typing = typingUntil > now;
  if (backend === 'webgpu') return typing ? 16 : 32;
  return typing ? 4 : 8;
}

/** Items are bucketed by length inside a window of this many, so a batch pads to similar lengths. */
export const BUCKET_WINDOW = 512;

/**
 * Groups `todo` (already newest first) into embed batches: windows of {@link BUCKET_WINDOW} keep the
 * newest-first order, and inside a window items are sorted by text length (stable) before slicing, which cuts
 * padding. Batch size follows the backend and shrinks while `typingUntil > now`.
 */
export function bucketBatches(
  todo: readonly string[],
  lengthOf: (id: string) => number,
  backend: BackfillBackend,
  typingUntil: number,
  now: number,
): string[][] {
  const size = batchSize(backend, typingUntil, now);
  const batches: string[][] = [];
  for (let start = 0; start < todo.length; start += BUCKET_WINDOW) {
    const window = todo.slice(start, start + BUCKET_WINDOW);
    const lengths = new Map(window.map((id) => [id, lengthOf(id)] as const));
    window.sort((a, b) => (lengths.get(a) as number) - (lengths.get(b) as number));
    for (let i = 0; i < window.length; i += size) batches.push(window.slice(i, i + size));
  }
  return batches;
}
