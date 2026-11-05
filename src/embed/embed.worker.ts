// Module Worker hosting the on-device Embedder inside the offscreen document (EMB-01, D-07, D-08). Inference
// runs here, never on the offscreen main thread, so a WASM batch cannot block chrome.runtime handling.
// Replies are rid-tagged; `ready`, `failed`, `space`, `vectors`, `drop` and `restart` are unsolicited. Raw errors
// never leave this file: they are classified into the closed FailureKind set first (T-03-08).
//
// This Worker also owns the backfill (SRCH-02, D-10): once the model is ready it reconciles items against the
// Dexie `embeddings` table for the active embedderId, embeds what is missing newest first in length-bucketed
// batches, persists every batch, and posts the vectors on to the search Worker (through the offscreen main thread).
import * as transformers from '@huggingface/transformers';
import { liveQuery } from 'dexie';
import { db, type EmbeddingRow } from '@/db/db';
import { BUCKET_WINDOW, bucketBatches, planBackfill, type ItemMeta, type RowMeta } from './backfill';
import { MODELS, SHIPPED_MODEL, embedderIdFor, type Backend, type ModelKey } from './config';
import { TEXT_VERSION, buildEmbedText } from './embed-text';
import { Embedder, type TransformersLike } from './embedder';
import { configureTransformersEnv } from './env';
import { FAILURE_REASON, classifyFailure, type FailureKind } from './failure';
import { CrossEncoderReranker, type CrossEncoderTransformers } from '@/search/cross-encoder';

// WXT's tsconfig has no WebWorker lib, so type `self` through a minimal local interface.
interface WorkerScope {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent) => void) | null;
  location: { href: string };
}
const scope = self as unknown as WorkerScope;

/** The only caller of the env writer: runs before any from_pretrained. */
configureTransformersEnv(transformers.env, scope.location.href);

export type EmbedRequest =
  /** `failWith` (non-production only) makes this init fail with that closed kind, for the unavailable-state e2e. */
  | { kind: 'init'; rid: number; device?: 'webgpu' | 'wasm'; model?: ModelKey; failWith?: FailureKind }
  | { kind: 'embedQuery'; rid: number; text: string }
  | { kind: 'embedDocs'; rid: number; texts: string[] }
  | { kind: 'debug.loseDevice'; rid: number }
  | { kind: 'debug.canary'; rid: number }
  /** Non-production only (re-ranker trial, 03-09): re-orders `ids` for `query` with the cross-encoder. */
  | { kind: 'debug.rerank'; rid: number; query: string; ids: string[]; maxLength: number; device: 'wasm' | 'webgpu' }
  /** Unsolicited: a query was just sent, so keep backfill batches small for a while (D-10). */
  | { kind: 'activity' };

let embedder: Embedder | undefined;
let modelKey: ModelKey = SHIPPED_MODEL;
let initializing: Promise<void> | undefined;
// Inits are serialized: a second init waits for the first instead of disposing the model under it.
let initChain: Promise<void> = Promise.resolve();

/** Query embeds in flight: the backfill never starts a batch while one is waiting (query priority). */
let queryPending = 0;
/** Epoch ms until which backfill batches stay small because the user is typing. */
let typingUntil = 0;
const TYPING_WINDOW_MS = 1500;

function idOf(e: Embedder): string {
  return embedderIdFor(e.key, TEXT_VERSION);
}

function currentId(): string {
  return embedderIdFor(modelKey, TEXT_VERSION);
}

function toBackend(backend: Backend): 'webgpu' | 'wasm' {
  return backend === 'webgpu' ? 'webgpu' : 'wasm';
}

// ---------------------------------------------------------------------------------------------
// Progress report (SRCH-05, D-14, D-15). Unsolicited `progress` messages carry the state of the model and the
// counts the status line shows; the offscreen main thread keeps the latest and answers `embed.status` from it.
// Only closed failure kinds ever leave this file.
// ---------------------------------------------------------------------------------------------
type ProgressState = 'loading' | 'building' | 'ready' | 'unavailable';
/** True from a reported failure until the next init: no backfill runs meanwhile (no retry loop, no flicker). */
let unavailable = false;
/** n: rows in the active embedderId; m: items with real text; k: items without. */
const counts = { n: 0, m: 0, k: 0 };

function activeBackend(): 'webgpu' | 'wasm' | null {
  return embedder?.ready ? toBackend(embedder.backend) : null;
}

function postProgress(state: ProgressState, failure?: FailureKind): void {
  unavailable = state === 'unavailable';
  scope.postMessage({
    kind: 'progress',
    state,
    n: counts.n,
    m: counts.m,
    k: counts.k,
    backend: activeBackend(),
    ...(unavailable && failure ? { failure } : {}),
  });
}

function reportFailure(failure: FailureKind): void {
  scope.postMessage({ kind: 'failed', failure });
  postProgress('unavailable', failure);
}

async function init(
  device: 'webgpu' | 'wasm' | undefined,
  model: ModelKey | undefined,
  failWith: FailureKind | undefined,
): Promise<void> {
  postProgress('loading');
  if (embedder) await embedder.dispose();
  embedder = undefined;
  modelKey = model ?? SHIPPED_MODEL;
  if (failWith) {
    reportFailure(failWith);
    throw new Error('injected failure');
  }
  const next = new Embedder({
    transformers: transformers as unknown as TransformersLike,
    modelKey,
    preferDevice: device,
    // A mid-run switch from WebGPU fp16 to WASM q8 stays in the same embedder space (shared by the 03-09
    // parity PASS, see embedderIdFor): announce it anyway, the host ignores an unchanged id, and plan again.
    onBackendChange: () => {
      scope.postMessage({ kind: 'space', embedderId: embedderIdFor(modelKey, TEXT_VERSION) });
      requestReconcile();
    },
  });
  try {
    await next.init();
  } catch (error) {
    reportFailure(classifyFailure(error));
    throw error;
  }
  embedder = next;
  scope.postMessage({ kind: 'ready', backend: toBackend(next.backend), embedderId: currentId() });
  requestReconcile();
}

function runInit(
  device: 'webgpu' | 'wasm' | undefined,
  model: ModelKey | undefined,
  failWith: FailureKind | undefined,
): Promise<void> {
  const run = initChain.then(() => init(device, model, failWith));
  initChain = run.catch(() => undefined);
  initializing = run;
  return run;
}

// ---------------------------------------------------------------------------------------------
// Backfill
// ---------------------------------------------------------------------------------------------

/** id -> srcDate and srcRev of the rows stored for the active embedderId (kept in step with Dexie by refreshKnown). */
let known = new Map<string, { date: number; rev: number }>();
let knownFor: string | null = null;
let dirty = false;
let running = false;

function requestReconcile(): void {
  dirty = true;
  if (!running) void runLoop();
}

async function runLoop(): Promise<void> {
  running = true;
  try {
    while (dirty) {
      dirty = false;
      await reconcileOnce();
    }
  } catch (error) {
    // A database fault ends this run; the next change signal or init starts another. Never a retry loop.
    if (import.meta.env.MODE !== 'production') console.warn('[embed] backfill run failed', classifyFailure(error));
  } finally {
    running = false;
  }
}

/**
 * Brings `known` in line with the stored rows of this space using an index-only read of the primary keys,
 * so a re-plan does not re-read every stored vector. Rows written by another context are picked up, rows
 * deleted elsewhere are forgotten.
 */
async function refreshKnown(id: string): Promise<void> {
  if (knownFor !== id) {
    known = new Map();
    knownFor = id;
  }
  const keys = new Set((await db.embeddings.where('embedderId').equals(id).primaryKeys()) as string[]);
  for (const key of [...known.keys()]) if (!keys.has(key)) known.delete(key);
  const missing = [...keys].filter((key) => !known.has(key));
  for (let i = 0; i < missing.length; i += 500) {
    const rows = await db.embeddings.bulkGet(missing.slice(i, i + 500));
    for (const row of rows) if (row) known.set(row.id, { date: row.srcDate, rev: row.srcRev ?? 0 });
  }
}

/** Lets a waiting query embed go first: one macrotask between batches, then until no query is in flight. */
async function yieldToQueries(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  while (queryPending > 0) await new Promise<void>((resolve) => setTimeout(resolve, 5));
}

interface BatchItem {
  id: string;
  text: string;
  sortDate: number;
  rev: number;
}

/** Embeds and persists one batch, then hands the vectors on. False means this run must stop. */
async function embedBatch(mine: Embedder, embedderId: string, batch: BatchItem[]): Promise<boolean> {
  const startedOnGpu = mine.backend === 'webgpu';
  let vectors: Float32Array[];
  try {
    vectors = await mine.embedDocs(batch.map((b) => b.text));
  } catch (error) {
    if (embedder !== mine) return false; // replaced meanwhile: the new init plans its own run
    // A run that started on WebGPU and failed leaves this Worker's ORT unusable (spike S4): ask the host to
    // replace the Worker. Anything else is reported by closed kind and not retried here.
    if (startedOnGpu) scope.postMessage({ kind: 'restart' });
    else reportFailure(classifyFailure(error));
    return false;
  }
  // The embedder may have switched space while this batch ran: those vectors do not belong to `embedderId`.
  if (embedder !== mine || !mine.ready || idOf(mine) !== embedderId) return false;
  const rows: EmbeddingRow[] = batch.map((b, i) => ({ id: b.id, embedderId, vec: vectors[i]!, srcDate: b.sortDate, srcRev: b.rev }));
  await db.embeddings.bulkPut(rows);
  for (const b of batch) known.set(b.id, { date: b.sortDate, rev: b.rev });
  counts.n += batch.length;
  postProgress(counts.n < counts.m ? 'building' : 'ready');
  const dim = vectors[0]?.length ?? 0;
  const flat = new Float32Array(dim * batch.length);
  vectors.forEach((vector, i) => flat.set(vector, i * dim));
  scope.postMessage({ kind: 'vectors', embedderId, ids: batch.map((b) => b.id), buffer: flat.buffer }, [flat.buffer]);
  return true;
}

async function reconcileOnce(): Promise<void> {
  const mine = embedder;
  // Only the shipped model has a backfill: the debug seam may load other candidates for experiments.
  if (!mine || !mine.ready || mine.key !== SHIPPED_MODEL || unavailable) return;
  const embedderId = idOf(mine);
  await refreshKnown(embedderId);

  // Eligible items need real text; an item that is already up to date keeps no text in memory (planBackfill only
  // tests for null).
  const items: ItemMeta[] = [];
  const revs = new Map((await db.revs.toArray()).map((r) => [r.id, r.rev] as const));
  await db.items
    .orderBy('sortDate')
    .reverse()
    .each((item) => {
      const text = buildEmbedText(item);
      const rev = revs.get(item.id) ?? 0;
      const stored = known.get(item.id);
      const current = text !== null && stored?.date === item.sortDate && stored.rev === rev;
      items.push({ id: item.id, sortDate: item.sortDate, rev, text: current ? '' : text });
    });
  const foreign = (await db.embeddings.where('embedderId').notEqual(embedderId).primaryKeys()) as string[];
  const rows: RowMeta[] = [
    ...[...known].map(([id, k]) => ({ id, embedderId, srcDate: k.date, srcRev: k.rev })),
    ...foreign.map((id) => ({ id, embedderId: '', srcDate: 0 })),
  ];
  const plan = planBackfill(items, rows, embedderId);
  counts.n = plan.n;
  counts.m = plan.m;
  counts.k = items.length - plan.m;
  postProgress(plan.todo.length > 0 ? 'building' : 'ready');

  if (plan.orphans.length > 0) {
    await db.embeddings.bulkDelete(plan.orphans);
    const dropped = plan.orphans.filter((id) => known.delete(id));
    // Rows of this space that no longer have a reason to exist must also leave the search Worker's index.
    if (dropped.length > 0) scope.postMessage({ kind: 'drop', embedderId, ids: dropped });
  }

  for (let start = 0; start < plan.todo.length; start += BUCKET_WINDOW) {
    if (embedder !== mine) return;
    const windowIds = plan.todo.slice(start, start + BUCKET_WINDOW);
    const byId = new Map<string, BatchItem>();
    // Revisions are read BEFORE the items: a merge landing between the two reads then leaves the row marked with
    // the older revision, so the next plan re-embeds it (the other order could mark old text as current).
    const windowRevs = await db.revs.bulkGet(windowIds);
    const revOf = new Map(windowRevs.filter((r) => r !== undefined).map((r) => [r.id, r.rev] as const));
    for (const item of await db.items.bulkGet(windowIds)) {
      if (!item) continue;
      const text = buildEmbedText(item);
      if (text !== null) byId.set(item.id, { id: item.id, text, sortDate: item.sortDate, rev: revOf.get(item.id) ?? 0 });
    }
    let remaining = windowIds.filter((id) => byId.has(id));
    while (remaining.length > 0) {
      await yieldToQueries();
      if (embedder !== mine || !mine.ready) return;
      // Recomputed per batch so a typing burst shrinks the very next batch.
      const [next] = bucketBatches(remaining, (id) => byId.get(id)!.text.length, toBackend(mine.backend), typingUntil, Date.now());
      const picked = new Set(next);
      remaining = remaining.filter((id) => !picked.has(id));
      if (!(await embedBatch(mine, embedderId, next!.map((id) => byId.get(id)!)))) return;
    }
    // New items may have arrived at the top: plan again between windows rather than after the whole backfill.
    if (dirty) return;
  }
}

// A change to the items (a sync page, the demo switch, a delete) re-plans. Created at start: until the model
// is ready the run is a no-op, and init requests one itself.
liveQuery(() => db.meta.get('seq')).subscribe({ next: () => requestReconcile(), error: () => undefined });

function validModel(value: unknown): ModelKey | undefined {
  return typeof value === 'string' && value in MODELS ? (value as ModelKey) : undefined;
}

// Re-ranker trial (03-09, non-production only): one cross-encoder per device, loaded on first use.
const trialRerankers = new Map<string, CrossEncoderReranker>();

async function debugRerank(msg: Extract<EmbedRequest, { kind: 'debug.rerank' }>): Promise<void> {
  let reranker = trialRerankers.get(msg.device);
  if (!reranker) {
    reranker = new CrossEncoderReranker({
      transformers: transformers as unknown as CrossEncoderTransformers,
      device: msg.device,
      dtype: msg.device === 'webgpu' ? 'fp16' : 'q8',
    });
    trialRerankers.set(msg.device, reranker);
  }
  reranker.maxLength = msg.maxLength;
  const rows = await db.items.bulkGet(msg.ids);
  const candidates: { id: string; text: string }[] = [];
  for (const row of rows) if (row) candidates.push({ id: row.id, text: buildEmbedText(row) ?? '' });
  const start = performance.now();
  const ids = await reranker.rerank(msg.query, candidates);
  scope.postMessage({ rid: msg.rid, ids, ms: performance.now() - start });
}

/**
 * `restart` tells the host to replace this Worker. After a destroyed WebGPU device the ORT runtime in this
 * Worker is unusable even for WASM sessions (measured in spike S4), so a run that started on WebGPU and then
 * failed can only be recovered by a fresh Worker on WASM q8.
 */
function fail(rid: number, error: unknown, restart = false): void {
  const failure: FailureKind = classifyFailure(error);
  scope.postMessage(restart ? { rid, failure, restart: true } : { rid, failure });
}

scope.onmessage = (event) => {
  const msg = event.data as EmbedRequest;
  if (msg.kind === 'init') {
    const device = msg.device === 'webgpu' || msg.device === 'wasm' ? msg.device : undefined;
    // Only a non-production build honours `failWith`; production never reads it.
    const failWith =
      import.meta.env.MODE !== 'production' && typeof msg.failWith === 'string' && msg.failWith in FAILURE_REASON
        ? msg.failWith
        : undefined;
    runInit(device, validModel(msg.model), failWith).then(
      () => scope.postMessage({ rid: msg.rid, backend: toBackend(embedder!.backend), embedderId: currentId() }),
      (error) => fail(msg.rid, error),
    );
  } else if (msg.kind === 'activity') {
    typingUntil = Date.now() + TYPING_WINDOW_MS;
  } else if (msg.kind === 'embedQuery') {
    let restart = false;
    const arrived = performance.now();
    queryPending += 1;
    (async () => {
      await initializing;
      if (!embedder) throw new Error('not initialised');
      restart = embedder.backend === 'webgpu';
      const vector = await embedder.embedQuery(msg.text);
      // S5 (query embed latency while a backfill runs) is read from this in non-production builds only.
      const timing =
        import.meta.env.MODE !== 'production' ? { ms: performance.now() - arrived, backfilling: running } : undefined;
      if (timing) console.info(`[embed] query ${timing.ms.toFixed(0)} ms (backfill running: ${timing.backfilling})`);
      scope.postMessage(
        { rid: msg.rid, backend: toBackend(embedder.backend), embedderId: currentId(), vector, ...(timing ? { timing } : {}) },
        [vector.buffer],
      );
    })()
      .catch((error) => fail(msg.rid, error, restart))
      .finally(() => {
        queryPending -= 1;
      });
  } else if (msg.kind === 'embedDocs') {
    let restart = false;
    (async () => {
      await initializing;
      if (!embedder) throw new Error('not initialised');
      restart = embedder.backend === 'webgpu';
      const vectors = await embedder.embedDocs(msg.texts);
      scope.postMessage(
        { rid: msg.rid, backend: toBackend(embedder.backend), embedderId: currentId(), vectors },
        vectors.map((v) => v.buffer),
      );
    })().catch((error) => fail(msg.rid, error, restart));
  } else if (import.meta.env.MODE !== 'production' && msg.kind === 'debug.loseDevice') {
    // Spike S4: destroy the WebGPU device under the live session so the next run throws and the Embedder
    // has to fall back. Absent device (WASM, or no adapter) reports destroyed: false.
    const webgpu = (transformers.env.backends.onnx as unknown as { webgpu?: { device?: { destroy?: () => void } } }).webgpu;
    const device = webgpu?.device;
    if (device?.destroy) device.destroy();
    scope.postMessage({ rid: msg.rid, destroyed: Boolean(device?.destroy) });
  } else if (import.meta.env.MODE !== 'production' && msg.kind === 'debug.rerank') {
    debugRerank(msg).catch((error) => fail(msg.rid, error));
  } else if (import.meta.env.MODE !== 'production' && msg.kind === 'debug.canary') {
    // EMB-01 control: the Worker's own global fetch (not the guarded env.fetch) to a remote origin. With the network
    // cut it must reject; the offline spec also sees the attempt in the Worker's own request log.
    // eslint-disable-next-line no-restricted-globals -- deliberate remote call: the EMB-01 control, test builds only
    fetch('https://example.com/canary').then(
      (response) => scope.postMessage({ rid: msg.rid, canary: 'resolved', status: response.status }),
      (error: unknown) => scope.postMessage({ rid: msg.rid, canary: 'rejected', message: String(error) }),
    );
  }
};
