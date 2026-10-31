import { searchMsg, type SearchResponse } from '@/messaging/protocol';

// The offscreen main thread owns chrome.runtime; the module Worker owns the index.
const worker = new Worker(new URL('../../search/search.worker.ts', import.meta.url), { type: 'module' });

type Reply = Record<string, unknown> & { rid?: number; kind?: string };
interface Pending {
  resolve: (reply: Reply) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | undefined;
}
const pending = new Map<number, Pending>();
let nextRid = 0;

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

function rejectAll(error: Error): void {
  for (const entry of pending.values()) {
    clearTimeout(entry.timer);
    entry.reject(error);
  }
  pending.clear();
}

function failBootAttempt(error: Error): void {
  if (isBooted) return; // the index is built and still answers; only its freshness is affected
  failBoot(error);
  armBoot();
}

function crash(error: Error): void {
  isBooted = false;
  booted = Promise.reject(error);
  booted.catch(() => undefined);
  rejectAll(error);
}

worker.onmessage = (event: MessageEvent<Reply>) => {
  const msg = event.data;
  if (msg.kind === 'ready') {
    isBooted = true;
    markBooted();
  } else if (msg.kind === 'failed') {
    failBootAttempt(new Error(`Search index failed: ${String(msg.error)}`));
  } else if (msg.rid !== undefined) {
    const entry = pending.get(msg.rid);
    if (entry) {
      clearTimeout(entry.timer);
      entry.resolve(msg);
      pending.delete(msg.rid);
    }
  }
};
worker.onerror = () => crash(new Error('Search worker crashed'));
worker.onmessageerror = () => crash(new Error('Search worker sent an unreadable message'));

function call(message: object): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const rid = ++nextRid;
    const timer = setTimeout(() => {
      pending.delete(rid);
      reject(new Error('Search worker timed out'));
    }, CALL_TIMEOUT_MS);
    pending.set(rid, { resolve, reject, timer });
    worker.postMessage({ ...message, rid });
  });
}

const MAX_QUERY = 500;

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
  const reply = await call({ kind: 'query', queryId: data.queryId, query: data.query.slice(0, MAX_QUERY) });
  return reply as unknown as SearchResponse;
});

searchMsg.onMessage('search.status', async ({ sender }) => {
  assertOwn(sender);
  const reply = await call({ kind: 'status' });
  return {
    ready: reply.ready as boolean,
    indexed: reply.indexed as number,
    seq: reply.seq as number,
    failed: reply.failed as boolean,
  };
});

// Test seam for the index-lag UI. The handler is not registered in production builds.
if (import.meta.env.MODE !== 'production') {
  searchMsg.onMessage('search.debug', async ({ data, sender }) => {
    assertOwn(sender);
    if (!data || typeof data.hold !== 'boolean') throw new Error('Rejected: malformed search.debug');
    const reply = await call({ kind: 'hold', hold: data.hold });
    return { held: reply.held as boolean };
  });
}
