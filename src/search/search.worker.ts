import { liveQuery } from 'dexie';
import { db } from '@/db/db';
import { MODELS, SHIPPED_MODEL } from '@/embed/config';
import { HybridEngine } from './engine';
import { DEFAULT_FLOOR, DEFAULT_FUSE, DEFAULT_KEYWORD_MODE, DEFAULT_MARGIN } from './fusion';

// WXT's tsconfig has no WebWorker lib, so type `self` through a minimal local interface.
interface WorkerScope {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent) => void) | null;
}
const scope = self as unknown as WorkerScope;

/** Vector size of the shipped model; every incoming buffer is checked against it (T-03-11). */
const DIM = MODELS[SHIPPED_MODEL].dim;
/** Rows read from Dexie per page when the vector index is (re)loaded. */
const VECTOR_PAGE = 2000;
/** Meaning leg is skipped below this many characters (D-11): 1-2 characters stay keyword-only. */
const MIN_MEANING_CHARS = 3;

// The user-approved tuning (03-EVAL.md `## Decision` and `## Decision revision`): fusion weights, the per-model
// absolute meaning floor plus the relative margin, and AND keyword matching. A floor of 0 would return the 50 nearest items for ANY query, so a nonsense word could
// never show "Nothing matches".
const engine = new HybridEngine(DIM, {
  fuse: DEFAULT_FUSE,
  floor: DEFAULT_FLOOR[SHIPPED_MODEL],
  margin: DEFAULT_MARGIN[SHIPPED_MODEL],
  keywordMode: DEFAULT_KEYWORD_MODE,
});
// id -> the sortDate and content revision it was indexed with: an id whose stored values differ is re-indexed
// (CR-01: a re-sync can change the text while sortDate stays as first written).
const indexed = new Map<string, { date: number; rev: number }>();
let indexedSeq = 0;
let ready = false;
let failed = false; // the most recent reconcile failed (cleared by the next success)

// Ids that hold a vector, so a vector whose item left the library can be found and removed.
const vectorIds = new Set<string>();
// The embedder space the vector index currently holds; null until the embed Worker announces one.
let activeEmbedderId: string | null = null;
// Bumped on every space change so a slow reload for an old space stops by itself.
let vectorGeneration = 0;

// The last keyword result, reused by the meaning stage for the same query (cleared whenever the index changes).
let lastKeyword: { query: string; ids: string[]; idSet: Set<string>; terms: string[]; fuzzyOnly: Set<string> } | null = null;

function keywordFor(query: string) {
  if (lastKeyword?.query === query) return lastKeyword;
  const leg = engine.searchKeyword(query);
  lastKeyword = { query, ids: leg.ids, idSet: leg.idSet, terms: leg.terms, fuzzyOnly: leg.fuzzyOnly };
  return lastKeyword;
}

// reconcile() calls are serialized on one chain: overlapping runs would compute the same
// "fresh" ids and double-add them (the engine's has() guard is the second line of defence).
let chain: Promise<void> = Promise.resolve();
function reconcile(): Promise<void> {
  const run = chain.then(async () => {
    const seq = (await db.meta.get('seq'))?.value ?? 0;
    // primaryKeys() and keys() on the same index come back in the same order; one read
    // transaction keeps them consistent with each other (the revisions are read in the same snapshot).
    const [keys, dates, revRows] = await db.transaction('r', db.items, db.revs, async () => {
      const index = db.items.orderBy('sortDate');
      return [(await index.primaryKeys()) as string[], (await index.keys()) as number[], await db.revs.toArray()] as const;
    });
    const revs = new Map(revRows.map((r) => [r.id, r.rev] as const));
    const current = new Map(keys.map((k, i) => [k, dates[i]!] as const));
    // Removed ids, and ids whose content changed under the same id (a re-seed or a re-sync that edited or
    // completed the text), leave the keyword index first; changed ids then come back through `fresh`.
    const gone: string[] = [];
    const changed: string[] = [];
    for (const [id, was] of indexed) {
      const date = current.get(id);
      if (date === undefined) gone.push(id);
      else if (date !== was.date || (revs.get(id) ?? 0) !== was.rev) changed.push(id);
    }
    if (gone.length) {
      engine.remove(gone); // keyword and vector entries together
      for (const id of gone) {
        indexed.delete(id);
        vectorIds.delete(id);
      }
      lastKeyword = null;
    }
    if (changed.length) {
      // Keyword entry only: the vector may already be the up-to-date one (the embed Worker can post it before this
      // run), so it stays until the embed Worker replaces or drops it.
      engine.keyword.remove(changed);
      for (const id of changed) indexed.delete(id);
      lastKeyword = null;
    }
    const fresh = keys.filter((k) => !indexed.has(k));
    for (let i = 0; i < fresh.length; i += 2000) {
      const docs = (await db.items.bulkGet(fresh.slice(i, i + 2000))).filter((d) => d !== undefined);
      engine.add(docs);
      lastKeyword = null;
      for (const doc of docs) indexed.set(doc.id, { date: doc.sortDate, rev: revs.get(doc.id) ?? 0 });
    }
    await sweepVectors(current);
    lastKeyword = null;
    indexedSeq = seq;
  });
  // A failed run must not poison the chain: later runs still execute once the fault clears.
  chain = run.catch(() => undefined);
  return run; // callers still see the failure
}

/**
 * Removes vectors whose item is no longer in the library (a deleted platform or demo set). A vector can arrive
 * ahead of the keyword index for a brand-new item, so an id missing from this run's snapshot is only removed
 * after a second look in the database.
 */
async function sweepVectors(current: Map<string, number>): Promise<void> {
  const candidates = [...vectorIds].filter((id) => !current.has(id));
  if (candidates.length === 0) return;
  const found = await db.items.bulkGet(candidates);
  candidates.forEach((id, i) => {
    if (found[i] !== undefined) return;
    engine.vectors.remove(id);
    vectorIds.delete(id);
  });
}

function reportFailure(error: unknown): void {
  failed = true;
  scope.postMessage({ kind: 'failed', error: String(error) });
}

function markReady(): void {
  failed = false;
  if (ready) return;
  ready = true;
  scope.postMessage({ kind: 'ready' });
}

/** Reconcile and report: success flips the worker to ready (also recovering from a failed boot). */
function reconcileAndReport(): void {
  reconcile().then(markReady, reportFailure);
}

// Test seam (only ever sent by non-production builds): while held, change signals are queued
// and reconciled on release, which makes "the index is behind" deterministic for E2E tests.
let held = false;
let queued = false;
function requestReconcile(): void {
  if (held) queued = true;
  else reconcileAndReport();
}

// ---------------------------------------------------------------------------------------------
// Vectors (SRCH-02): only rows of the active embedder space are ever held.
// ---------------------------------------------------------------------------------------------

function upsertVector(id: string, vector: ArrayLike<number>): void {
  try {
    engine.upsertVector(id, vector);
    vectorIds.add(id);
  } catch {
    // A malformed row (wrong length, non-finite) is skipped; the item simply has no meaning match.
  }
}

/** Makes `embedderId` the held space: the index is cleared and reloaded from the stored rows of that space. */
function setActiveSpace(embedderId: string): void {
  // Another model's space (the debug seam can load candidates) is never held: its vectors differ in size.
  if (!embedderId.startsWith(`${SHIPPED_MODEL}:`) || embedderId === activeEmbedderId) return;
  activeEmbedderId = embedderId;
  vectorGeneration += 1;
  const generation = vectorGeneration;
  engine.vectors.clear();
  vectorIds.clear();
  lastKeyword = null;
  void loadVectors(embedderId, generation).catch(reportFailure);
}

async function loadVectors(embedderId: string, generation: number): Promise<void> {
  const keys = (await db.embeddings.where('embedderId').equals(embedderId).primaryKeys()) as string[];
  for (let i = 0; i < keys.length; i += VECTOR_PAGE) {
    if (generation !== vectorGeneration) return;
    const rows = await db.embeddings.bulkGet(keys.slice(i, i + VECTOR_PAGE));
    // The space may have changed while the page was read.
    if (generation !== vectorGeneration) return;
    for (const row of rows) if (row && row.embedderId === embedderId) upsertVector(row.id, row.vec);
  }
}

interface VectorsMessage {
  embedderId?: unknown;
  ids?: unknown;
  buffer?: unknown;
}

/** Streamed vectors from the embed Worker. Anything of another space, or malformed, is dropped (T-03-11). */
function applyVectors(msg: VectorsMessage): void {
  if (typeof msg.embedderId !== 'string' || msg.embedderId !== activeEmbedderId) return;
  if (!Array.isArray(msg.ids) || !(msg.buffer instanceof ArrayBuffer)) return;
  const ids = msg.ids as unknown[];
  if (ids.some((id) => typeof id !== 'string')) return;
  if (msg.buffer.byteLength !== ids.length * DIM * 4) return;
  const flat = new Float32Array(msg.buffer);
  ids.forEach((id, i) => upsertVector(id as string, flat.subarray(i * DIM, (i + 1) * DIM)));
}

function dropVectors(msg: VectorsMessage): void {
  if (typeof msg.embedderId !== 'string' || msg.embedderId !== activeEmbedderId || !Array.isArray(msg.ids)) return;
  for (const id of msg.ids as unknown[]) {
    if (typeof id !== 'string') continue;
    engine.vectors.remove(id);
    vectorIds.delete(id);
  }
}

// ---------------------------------------------------------------------------------------------

interface Request {
  kind: 'query' | 'semantic' | 'status' | 'hold' | 'space' | 'vectors' | 'drop' | 'seed';
  rid: number;
  queryId?: number;
  query?: string;
  hold?: boolean;
  count?: number;
  vector?: unknown;
  embedderId?: unknown;
  mode?: 'hybrid' | 'keyword' | 'meaning';
}

/** The embedder space the perf seam seeds (test builds only; a real model's ids never match it). */
const SEEDED_SPACE = `${SHIPPED_MODEL}:seeded`;

/**
 * Test builds only (perf runs at 10k without real inference): holds pseudo-random unit vectors for the first
 * `count` items, in their own space. Never reachable in production, the message kind is not handled there.
 */
async function seedVectors(count: number): Promise<number> {
  setActiveSpace(SEEDED_SPACE);
  const ids = ((await db.items.toCollection().primaryKeys()) as string[]).slice(0, count);
  let state = 0x9e3779b9;
  const vec = new Float32Array(DIM);
  for (const id of ids) {
    let norm = 0;
    for (let d = 0; d < DIM; d++) {
      state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x297a2d39) >>> 0;
      vec[d] = state / 0x80000000 - 1;
      norm += vec[d]! * vec[d]!;
    }
    norm = Math.sqrt(norm);
    for (let d = 0; d < DIM; d++) vec[d] = vec[d]! / norm;
    upsertVector(id, vec);
  }
  lastKeyword = null;
  return vectorIds.size;
}

/** 'pending' when a meaning stage can follow this keyword reply, 'off' when it never will (D-11). */
function semanticState(query: string): 'pending' | 'off' {
  return [...query.trim()].length >= MIN_MEANING_CHARS && engine.vectors.size() > 0 ? 'pending' : 'off';
}

scope.onmessage = (event) => {
  const msg = event.data as Request;
  if (msg.kind === 'query') {
    const query = msg.query ?? '';
    // A blank query is browse mode on the page and never reaches the engine.
    const leg = query.trim() === '' ? { ids: [], terms: [] } : keywordFor(query);
    scope.postMessage({
      rid: msg.rid,
      queryId: msg.queryId,
      seq: indexedSeq,
      total: leg.ids.length,
      ids: leg.ids,
      terms: leg.terms,
      semantic: semanticState(query),
    });
  } else if (msg.kind === 'semantic') {
    const query = msg.query ?? '';
    const keyword = keywordFor(query);
    // A query vector from another embedder space (or of the wrong size) is ignored: keyword results stand.
    const vector =
      msg.vector instanceof Float32Array && msg.vector.length === DIM && msg.embedderId === activeEmbedderId
        ? msg.vector
        : null;
    // The re-rank slot sits after fusion. The configured Reranker is the no-op (the user chose not to ship a
    // cross-encoder), which ignores text; a shipping Reranker must read item text from Dexie before this call.
    const leg = { ...keyword, browse: false };
    void engine
      .searchMeaningReranked(query, vector, leg, { mode: msg.mode, textOf: () => '' })
      // The slot never throws (withTimeout); if it somehow does, the fused order still gets answered.
      .catch(() => engine.searchMeaning(vector, leg, { mode: msg.mode }))
      .then(({ ids, meaningOnly }) => {
        scope.postMessage({
          rid: msg.rid,
          queryId: msg.queryId,
          seq: indexedSeq,
          total: ids.length,
          ids,
          terms: keyword.terms,
          meaningOnly,
        });
      });
  } else if (msg.kind === 'status') {
    scope.postMessage({ rid: msg.rid, ready, failed, indexed: engine.keyword.size(), seq: indexedSeq, vectors: engine.vectors.size() });
  } else if (msg.kind === 'hold') {
    held = msg.hold === true;
    if (!held && queued) {
      queued = false;
      reconcileAndReport();
    }
    scope.postMessage({ rid: msg.rid, held });
  } else if (import.meta.env.MODE !== 'production' && msg.kind === 'seed') {
    void seedVectors(typeof msg.count === 'number' ? Math.max(0, Math.floor(msg.count)) : 0).then(
      (seeded) => scope.postMessage({ rid: msg.rid, seeded }),
      () => scope.postMessage({ rid: msg.rid, seeded: -1 }),
    );
  } else if (msg.kind === 'space') {
    if (typeof msg.embedderId === 'string') setActiveSpace(msg.embedderId);
  } else if (msg.kind === 'vectors') {
    applyVectors(msg);
  } else if (msg.kind === 'drop') {
    dropVectors(msg);
  }
};

// The live-query subscription is created whether or not the first reconcile succeeds, so a
// transient boot failure heals on the next change signal.
reconcile()
  .then(markReady, reportFailure)
  .finally(() => {
    liveQuery(() => db.meta.get('seq')).subscribe({ next: requestReconcile, error: reportFailure });
  });
