import { MAX_CHARS, MODELS, type ModelKey } from '@/embed/config';
import { classifyFailure, type FailureKind } from '@/embed/failure';
import { searchMsg, type SearchResponse } from '@/messaging/protocol';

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

function startEmbedWorker(): Bridge {
  const worker = new Worker(new URL('../../embed/embed.worker.ts', import.meta.url), { type: 'module' });
  currentEmbedWorker = worker;
  return makeBridge(worker, {
    label: 'Embed worker',
    timeoutMs: EMBED_QUERY_TIMEOUT_MS,
    onEvent(msg) {
      if (worker !== currentEmbedWorker) return; // a replaced Worker may still deliver a late message
      if (msg.kind === 'space' && typeof msg.embedderId === 'string') announceSpace(msg.embedderId);
    },
    onCrash() {
      // Nothing is waiting on the model in this plan beyond pending calls, which the bridge already rejected.
    },
  });
}

let embed = startEmbedWorker();

/**
 * One call to the embed Worker. When a run that started on WebGPU fails (a lost device leaves the Worker's ORT
 * runtime unusable, spike S4), the Worker is replaced by a fresh one on WASM q8, the new embedder space is
 * announced, and the call is re-run once. Callers store vectors under the id the reply carries.
 */
async function embedCall(message: object, timeoutMs: number): Promise<Reply> {
  const reply = await embed.call(message, timeoutMs);
  if (reply.restart !== true) return reply;
  currentEmbedWorker.terminate();
  embed = startEmbedWorker();
  const init = await embed.call({ kind: 'init', device: 'wasm' }, EMBED_INIT_TIMEOUT_MS);
  if (typeof init.failure === 'string') return init;
  if (typeof init.embedderId === 'string') announceSpace(init.embedderId);
  return embed.call(message, timeoutMs);
}

const MAX_QUERY = 500;
const MAX_DEBUG_TEXTS = 32;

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

searchMsg.onMessage('search.status', async ({ sender }) => {
  assertOwn(sender);
  const reply = await search.call({ kind: 'status' });
  return {
    ready: reply.ready as boolean,
    indexed: reply.indexed as number,
    seq: reply.seq as number,
    failed: reply.failed as boolean,
  };
});

// Test seams. None of these handlers is registered in production builds.
if (import.meta.env.MODE !== 'production') {
  // Index-lag UI.
  searchMsg.onMessage('search.debug', async ({ data, sender }) => {
    assertOwn(sender);
    if (!data || typeof data.hold !== 'boolean') throw new Error('Rejected: malformed search.debug');
    const reply = await search.call({ kind: 'hold', hold: data.hold });
    return { held: reply.held as boolean };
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
        ...(deviceDestroyed === undefined ? {} : { deviceDestroyed }),
      };
    } catch (error) {
      return empty(classifyFailure(error));
    }
  });
}
