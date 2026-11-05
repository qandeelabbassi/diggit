import { MAX_CHARS, MODELS, SHIPPED_MODEL, type ModelKey } from '@/embed/config';
import { classifyFailure, type FailureKind } from '@/embed/failure';
import { searchMsg, type EmbedStatus, type SearchResponse } from '@/messaging/protocol';

type Reply = Record<string, unknown> & { rid?: number; kind?: string };
interface Pending {
  resolve: (reply: Reply) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | undefined;
}

interface BridgeOptions {
  /** Used in error text, e.g. "Search worker". */
  label: string;
  /** Default per-call timeout. */
  timeoutMs: number;
  /** Unsolicited (rid-less) messages from the Worker. */
  onEvent: (message: Reply) => void;
  /** The Worker crashed or sent an unreadable message; every pending call has already been rejected. */
  onCrash: (error: Error) => void;
}

interface Bridge {
  call(message: object, timeoutMs?: number): Promise<Reply>;
}

/** rid-tagged request/reply over one module Worker with timeouts and crash handling. */
function makeBridge(worker: Worker, options: BridgeOptions): Bridge {
  const pending = new Map<number, Pending>();
  let nextRid = 0;

  function rejectAll(error: Error): void {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    pending.clear();
  }

  function crash(error: Error): void {
    rejectAll(error);
    options.onCrash(error);
  }

  worker.onmessage = (event: MessageEvent<Reply>) => {
    const msg = event.data;
    if (msg.rid !== undefined) {
      const entry = pending.get(msg.rid);
      if (entry) {
        clearTimeout(entry.timer);
        entry.resolve(msg);
        pending.delete(msg.rid);
      }
    } else {
      options.onEvent(msg);
    }
  };
  worker.onerror = () => crash(new Error(`${options.label} crashed`));
  worker.onmessageerror = () => crash(new Error(`${options.label} sent an unreadable message`));

  return {
    call(message, timeoutMs = options.timeoutMs) {
      return new Promise((resolve, reject) => {
        const rid = ++nextRid;
        const timer = setTimeout(() => {
          pending.delete(rid);
          reject(new Error(`${options.label} timed out`));
        }, timeoutMs);
        pending.set(rid, { resolve, reject, timer });
        worker.postMessage({ ...message, rid });
      });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Search Worker: the offscreen main thread owns chrome.runtime; the module Worker owns the index.
// ---------------------------------------------------------------------------------------------
const searchWorker = new Worker(new URL('../../search/search.worker.ts', import.meta.url), { type: 'module' });

const CALL_TIMEOUT_MS = 10_000;

/** Fire-and-forget message to the search Worker (vectors and space changes carry no reply). */
function toSearch(message: object, transfer: Transferable[] = []): void {
  searchWorker.postMessage(message, transfer);
}

// `booted` resolves when the index is built. A failed boot rejects the current waiters and is
// re-armed (a later successful reconcile still flips it to ready); a crashed worker is terminal.
let booted: Promise<void>;
let isBooted = false;
let markBooted!: () => void;
let failBoot!: (error: Error) => void;
function armBoot(): void {
  booted = new Promise<void>((resolve, reject) => {
    markBooted = resolve;
    failBoot = reject;
  });
  booted.catch(() => undefined); // never an unhandled rejection when nobody is waiting
}
armBoot();

function failBootAttempt(error: Error): void {
  if (isBooted) return; // the index is built and still answers; only its freshness is affected
  failBoot(error);
  armBoot();
}

const search = makeBridge(searchWorker, {
  label: 'Search worker',
  timeoutMs: CALL_TIMEOUT_MS,
  onEvent(msg) {
    if (msg.kind === 'ready') {
      isBooted = true;
      markBooted();
    } else if (msg.kind === 'failed') {
      failBootAttempt(new Error(`Search index failed: ${String(msg.error)}`));
    }
  },
  onCrash(error) {
    isBooted = false;
    booted = Promise.reject(error);
    booted.catch(() => undefined);
  },
});

// ---------------------------------------------------------------------------------------------
// Embed Worker: hosts the on-device model. Created at document start, initialised on first use.
// ---------------------------------------------------------------------------------------------
const EMBED_INIT_TIMEOUT_MS = 60_000;
const EMBED_QUERY_TIMEOUT_MS = 5_000;
const EMBED_DOCS_TIMEOUT_MS = 30_000;

/** Every embedder-space change announced since this document started (consecutive repeats collapsed). */
const spaceChanges: string[] = [];
function announceSpace(id: string): void {
  if (spaceChanges[spaceChanges.length - 1] !== id) spaceChanges.push(id);
}

let currentEmbedWorker: Worker;

/** Spike S5: embed time of recent queries and whether a backfill was running (non-production builds only). */
const queryTimings: { ms: number; backfilling: boolean }[] = [];

// ---------------------------------------------------------------------------------------------
// Model status for the page (SRCH-05, D-14, D-15): the latest `progress` report of the embed Worker.
// ---------------------------------------------------------------------------------------------
const embeddingOff = import.meta.env.MODE !== 'production' && new URLSearchParams(location.search).get('embed') === 'off';

let latest: Omit<EmbedStatus, 'waiting'> = { state: embeddingOff ? 'off' : 'loading', n: 0, m: 0, k: 0, backend: null };

const PROGRESS_STATES: ReadonlySet<unknown> = new Set(['loading', 'building', 'ready', 'unavailable']);
const FAILURE_KINDS: ReadonlySet<unknown> = new Set<FailureKind>(['load', 'oom', 'lost', 'other']);
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);

function applyProgress(msg: Reply): void {
  if (!PROGRESS_STATES.has(msg.state)) return;
  const state = msg.state as EmbedStatus['state'];
  latest = {
    state,
    n: count(msg.n),
    m: count(msg.m),
    k: count(msg.k),
    backend: msg.backend === 'webgpu' || msg.backend === 'wasm' ? msg.backend : null,
    // Only the closed kind is kept; anything else becomes `other`, so no raw text can reach the page.
    ...(state === 'unavailable' ? { reason: FAILURE_KINDS.has(msg.failure) ? (msg.failure as FailureKind) : 'other' } : {}),
  };
}

/** Marks the model unavailable with a closed kind (a crash or a timeout that no Worker report covers). */
function markUnavailable(reason: FailureKind): void {
  if (latest.state === 'unavailable') return;
  latest = { ...latest, state: 'unavailable', backend: null, reason };
}

/** Non-production only: the next init fails with this kind (`failEmbed`). Always null in production. */
let injectedFailure: FailureKind | null = null;

function startEmbedWorker(): Bridge {
  const worker = new Worker(new URL('../../embed/embed.worker.ts', import.meta.url), { type: 'module' });
  currentEmbedWorker = worker;
  return makeBridge(worker, {
    label: 'Embed worker',
    timeoutMs: EMBED_QUERY_TIMEOUT_MS,
    onEvent(msg) {
      if (worker !== currentEmbedWorker) return; // a replaced Worker may still deliver a late message
      if (msg.kind === 'progress') {
        applyProgress(msg);
      } else if (msg.kind === 'space' && typeof msg.embedderId === 'string') {
        announceSpace(msg.embedderId);
        toSearch({ kind: 'space', embedderId: msg.embedderId });
      } else if (msg.kind === 'ready' && typeof msg.embedderId === 'string') {
        // The search Worker holds vectors of exactly one embedder space: the one the model is running in.
        toSearch({ kind: 'space', embedderId: msg.embedderId });
      } else if (msg.kind === 'vectors' && msg.buffer instanceof ArrayBuffer) {
        toSearch({ kind: 'vectors', embedderId: msg.embedderId, ids: msg.ids, buffer: msg.buffer }, [msg.buffer]);
      } else if (msg.kind === 'drop') {
        toSearch({ kind: 'drop', embedderId: msg.embedderId, ids: msg.ids });
      } else if (msg.kind === 'restart') {
        // The backfill hit a GPU failure: the Worker cannot recover, so replace it (spike S4).
        // A failed replacement already marked the model unavailable; nothing else awaits this promise.
        restartEmbedOnWasm().catch(() => undefined);
      }
    },
    onCrash() {
      // Pending calls were rejected by the bridge. A crash of the current Worker is a failure the page can show.
      if (worker === currentEmbedWorker) markUnavailable('other');
    },
  });
}

let embed = startEmbedWorker();

// One replacement at a time: a query and the backfill can both discover the same lost device.
let restarting: Promise<Reply> | undefined;

/** Replaces the embed Worker with a fresh one on WASM q8 and announces the new embedder space. */
function restartEmbedOnWasm(): Promise<Reply> {
  restarting ??= (async () => {
    currentEmbedWorker.terminate();
    embed = startEmbedWorker();
    let init: Reply;
    try {
      init = await embed.call({ kind: 'init', device: 'wasm' }, EMBED_INIT_TIMEOUT_MS);
    } catch (error) {
      // A timeout or crash of the replacement reports nothing through `progress`: without this the page would
      // show "building" forever. Callers still see the rejection.
      markUnavailable('other');
      throw error;
    }
    if (typeof init.embedderId === 'string') {
      announceSpace(init.embedderId);
      toSearch({ kind: 'space', embedderId: init.embedderId });
    }
    return init;
  })().finally(() => {
    restarting = undefined;
  });
  return restarting;
}

/**
 * One call to the embed Worker. When a run that started on WebGPU fails (a lost device leaves the Worker's ORT
 * runtime unusable, spike S4), the Worker is replaced by a fresh one on WASM q8, the new embedder space is
 * announced, and the call is re-run once. Callers store vectors under the id the reply carries.
 */
async function embedCall(message: object, timeoutMs: number): Promise<Reply> {
  const reply = await embed.call(message, timeoutMs);
  if (reply.restart !== true) return reply;
  const init = await restartEmbedOnWasm();
  if (typeof init.failure === 'string') return init;
  return embed.call(message, timeoutMs);
}

// At most one init runs at a time: a Retry while one is in flight is ignored (no init storm, T-03-18).
let initInFlight = false;

/** Initialises the current embed Worker on the preferred backend. Failures arrive as `progress` reports. */
async function initEmbed(): Promise<void> {
  initInFlight = true;
  try {
    const failWith = import.meta.env.MODE !== 'production' && injectedFailure !== null ? { failWith: injectedFailure } : {};
    const reply = await embed.call({ kind: 'init', ...failWith }, EMBED_INIT_TIMEOUT_MS);
    if (typeof reply.failure === 'string') markUnavailable(FAILURE_KINDS.has(reply.failure) ? (reply.failure as FailureKind) : 'other');
  } catch {
    // A timeout or a crash: the Worker reported nothing, so say so with the closed catch-all.
    markUnavailable('other');
  } finally {
    initInFlight = false;
  }
}

/**
 * Retry (D-15): replaces the Worker with a fresh one (a failed session can leave ORT unusable, spike S4) and
 * initialises it on the preferred backend. False means an init is already running and nothing was done.
 */
function retryEmbed(): boolean {
  if (initInFlight || restarting) return false;
  currentEmbedWorker.terminate();
  embed = startEmbedWorker();
  latest = { state: 'loading', n: 0, m: 0, k: 0, backend: null };
  void initEmbed();
  return true;
}

// Production start: load the model in the background so meaning search and the backfill are ready as soon as
// they can be. A failure is shown with Retry and never retried automatically; keyword search never depends on
// it. Test builds can open the document with `?embed=off` (specs of the keyword path and its performance would
// otherwise share the machine with a model load and a backfill).
if (!embeddingOff) void initEmbed();

const MAX_QUERY = 500;

// Test seams, read only under `MODE !== 'production'` (the whole branch is removed from production builds).
/** While set, `search.semantic` waits here before embedding (`holdSemantic`), so "meaning leg pending" is deterministic. */
let semanticGate: Promise<void> | null = null;
let releaseSemanticGate: (() => void) | null = null;
/** After `seedVectors`: queries get a deterministic pseudo-random vector in the seeded space instead of an embed. */
let syntheticQueries = false;

function syntheticVector(query: string): Float32Array {
  const dim = MODELS[SHIPPED_MODEL].dim;
  let state = 0x811c9dc5;
  for (const ch of query) state = Math.imul(state ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  const vec = new Float32Array(dim);
  let norm = 0;
  for (let d = 0; d < dim; d++) {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x297a2d39) >>> 0;
    vec[d] = state / 0x80000000 - 1;
    norm += vec[d]! * vec[d]!;
  }
  norm = Math.sqrt(norm);
  for (let d = 0; d < dim; d++) vec[d] = vec[d]! / norm;
  return vec;
}
const MAX_DEBUG_TEXTS = 32;
/** Re-ranker trial (03-09, non-production only): set through `search.debug`, applied after fusion in `search.semantic`. */
let rerankTrial: { enabled: boolean; topN: 10 | 20; maxLength: 128 | 256; device: 'wasm' | 'webgpu' } | null = null;
const RERANK_TIMEOUT_MS = 60_000;

function assertOwn(sender: { id?: string }): void {
  if (sender.id !== browser.runtime.id) throw new Error('Rejected: sender is not this extension');
}

// Registered synchronously at top level so they exist before the first message arrives.
searchMsg.onMessage('search.query', async ({ data, sender }) => {
  assertOwn(sender);
  if (!data || !Number.isFinite(data.queryId) || typeof data.query !== 'string') {
    throw new Error('Rejected: malformed search.query');
  }
  await booted;
  const reply = await search.call({ kind: 'query', queryId: data.queryId, query: data.query.slice(0, MAX_QUERY) });
  return reply as unknown as SearchResponse;
});

// Second stage (D-11): embed the query on-device, then fuse the meaning leg with the keyword leg.
searchMsg.onMessage('search.semantic', async ({ data, sender }) => {
  assertOwn(sender);
  if (!data || !Number.isFinite(data.queryId) || typeof data.query !== 'string') {
    throw new Error('Rejected: malformed search.semantic');
  }
  const query = data.query.slice(0, MAX_QUERY);
  // Evaluation and parity runs may pick a leg; a production build always runs the hybrid.
  const mode =
    import.meta.env.MODE !== 'production' && (data.mode === 'hybrid' || data.mode === 'keyword' || data.mode === 'meaning')
      ? data.mode
      : undefined;
  await booted;
  if (import.meta.env.MODE !== 'production' && semanticGate) await semanticGate;
  // Tell the backfill the user is typing so its next batches are small (D-10).
  currentEmbedWorker.postMessage({ kind: 'activity' });
  let vector: Float32Array | null = null;
  let embedderId: string | undefined;
  if (import.meta.env.MODE !== 'production' && syntheticQueries && mode !== 'keyword') {
    vector = syntheticVector(query.trim());
    embedderId = `${SHIPPED_MODEL}:seeded`;
  } else if (mode !== 'keyword') {
    const reply = await embedCall({ kind: 'embedQuery', text: query.trim() }, EMBED_QUERY_TIMEOUT_MS);
    if (typeof reply.failure === 'string') throw new Error('Meaning search unavailable');
    vector = reply.vector as Float32Array;
    embedderId = reply.embedderId as string;
    if (import.meta.env.MODE !== 'production' && reply.timing) {
      queryTimings.push(reply.timing as { ms: number; backfilling: boolean });
      if (queryTimings.length > 200) queryTimings.shift();
    }
  }
  const result = await search.call({ kind: 'semantic', queryId: data.queryId, query, vector, embedderId, mode });
  if (import.meta.env.MODE !== 'production' && rerankTrial?.enabled && mode !== 'keyword' && Array.isArray(result.ids)) {
    const { topN, maxLength, device } = rerankTrial;
    const ids = result.ids as string[];
    const reply = await embed.call({ kind: 'debug.rerank', query, ids: ids.slice(0, topN), maxLength, device }, RERANK_TIMEOUT_MS);
    if (typeof reply.failure === 'string') throw new Error('Re-ranker trial unavailable');
    result.ids = [...(reply.ids as string[]), ...ids.slice(topN)];
    result.rerankMs = reply.ms as number;
  }
  return result as unknown as SearchResponse & { meaningOnly: string[] };
});

searchMsg.onMessage('embed.status', ({ sender }) => {
  assertOwn(sender);
  return { ...latest, waiting: Math.max(0, latest.m - latest.n) } satisfies EmbedStatus;
});

searchMsg.onMessage('embed.retry', ({ sender }) => {
  assertOwn(sender);
  return { accepted: retryEmbed() };
});

searchMsg.onMessage('search.status', async ({ sender }) => {
  assertOwn(sender);
  const reply = await search.call({ kind: 'status' });
  return {
    ready: reply.ready as boolean,
    indexed: reply.indexed as number,
    seq: reply.seq as number,
    failed: reply.failed as boolean,
    vectors: reply.vectors as number,
  };
});

// Test seams. None of these handlers is registered in production builds.
if (import.meta.env.MODE !== 'production') {
  // Index-lag UI, and the injected model failure (`failEmbed`).
  let held = false;
  searchMsg.onMessage('search.debug', async ({ data, sender }) => {
    assertOwn(sender);
    if (
      !data ||
      (data.hold !== undefined && typeof data.hold !== 'boolean') ||
      (data.holdSemantic !== undefined && typeof data.holdSemantic !== 'boolean') ||
      (data.canary !== undefined && typeof data.canary !== 'boolean') ||
      (data.seedVectors !== undefined && !(Number.isFinite(data.seedVectors) && data.seedVectors >= 0)) ||
      (data.failEmbed !== undefined && data.failEmbed !== null && !FAILURE_KINDS.has(data.failEmbed)) ||
      (data.rerankTrial !== undefined &&
        !(
          typeof data.rerankTrial.enabled === 'boolean' &&
          (data.rerankTrial.topN === 10 || data.rerankTrial.topN === 20) &&
          (data.rerankTrial.maxLength === 128 || data.rerankTrial.maxLength === 256) &&
          (data.rerankTrial.device === undefined || data.rerankTrial.device === 'wasm' || data.rerankTrial.device === 'webgpu')
        ))
    ) {
      throw new Error('Rejected: malformed search.debug');
    }
    if (data.hold !== undefined) {
      const reply = await search.call({ kind: 'hold', hold: data.hold });
      held = reply.held as boolean;
    }
    if (data.holdSemantic !== undefined) {
      if (data.holdSemantic && !semanticGate) {
        semanticGate = new Promise<void>((resolve) => {
          releaseSemanticGate = resolve;
        });
      } else if (!data.holdSemantic) {
        releaseSemanticGate?.();
        semanticGate = null;
        releaseSemanticGate = null;
      }
    }
    let canary: { outcome: 'rejected' | 'resolved'; message?: string } | undefined;
    if (data.canary) {
      const reply = await embed.call({ kind: 'debug.canary' }, 30_000);
      canary = { outcome: reply.canary === 'rejected' ? 'rejected' : 'resolved', message: reply.message as string | undefined };
    }
    let seeded: number | undefined;
    if (data.seedVectors !== undefined) {
      await booted;
      const reply = await search.call({ kind: 'seed', count: data.seedVectors }, 120_000);
      seeded = reply.seeded as number;
      syntheticQueries = seeded > 0;
    }
    if (data.rerankTrial !== undefined) {
      rerankTrial = data.rerankTrial.enabled ? { ...data.rerankTrial, device: data.rerankTrial.device ?? 'wasm' } : null;
    }
    if (data.failEmbed !== undefined) {
      injectedFailure = data.failEmbed;
      // A kind makes the model fail now (so the unavailable state can be shown); null only clears it for the next init.
      if (injectedFailure !== null) retryEmbed();
    }
    return { held, ...(seeded !== undefined ? { seeded } : {}), ...(canary ? { canary } : {}) };
  });

  // The (device, model) the embed Worker was last initialised with by embed.debug; `keep` skips a repeat init.
  let lastDebugInit: string | undefined;

  // Embedding spike and e2e: initialise the embed Worker on the requested backend and embed the texts.
  searchMsg.onMessage('embed.debug', async ({ data, sender }) => {
    assertOwn(sender);
    if (
      !data ||
      !Array.isArray(data.texts) ||
      data.texts.length === 0 ||
      data.texts.length > MAX_DEBUG_TEXTS ||
      data.texts.some((t) => typeof t !== 'string') ||
      (data.device !== undefined && data.device !== 'webgpu' && data.device !== 'wasm') ||
      (data.model !== undefined && !(data.model in MODELS)) ||
      (data.loseDevice !== undefined && typeof data.loseDevice !== 'boolean') ||
      (data.keep !== undefined && typeof data.keep !== 'boolean')
    ) {
      throw new Error('Rejected: malformed embed.debug');
    }
    const texts = data.texts.map((t) => t.slice(0, MAX_CHARS));
    const model: ModelKey | undefined = data.model;
    const empty = (failure: FailureKind) => ({
      backend: null,
      embedderId: '',
      dims: 0,
      vectors: [],
      ms: 0,
      failure,
      spaceChanges: [...spaceChanges],
      queryTimings: [...queryTimings],
    });
    try {
      const key = `${data.device ?? ''}|${model ?? ''}`;
      if (!(data.keep === true && lastDebugInit === key)) {
        lastDebugInit = undefined;
        const init = await embed.call({ kind: 'init', device: data.device, model }, EMBED_INIT_TIMEOUT_MS);
        if (typeof init.failure === 'string') return empty(init.failure as FailureKind);
        lastDebugInit = key;
      }
      let deviceDestroyed: boolean | undefined;
      if (data.loseDevice) {
        const lost = await embed.call({ kind: 'debug.loseDevice' });
        deviceDestroyed = lost.destroyed === true;
      }
      const start = performance.now();
      const reply = await embedCall({ kind: 'embedDocs', texts }, EMBED_DOCS_TIMEOUT_MS);
      const ms = performance.now() - start;
      if (typeof reply.failure === 'string') return empty(reply.failure as FailureKind);
      const rows = reply.vectors as Float32Array[];
      return {
        backend: reply.backend as 'webgpu' | 'wasm',
        embedderId: reply.embedderId as string,
        dims: rows[0]?.length ?? 0,
        vectors: rows.map((row) => Array.from(row)),
        ms,
        spaceChanges: [...spaceChanges],
        queryTimings: [...queryTimings],
        ...(deviceDestroyed === undefined ? {} : { deviceDestroyed }),
      };
    } catch (error) {
      return empty(classifyFailure(error));
    }
  });
}
