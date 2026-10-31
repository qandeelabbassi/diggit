import { searchMsg, type SearchResponse } from '@/messaging/protocol';

// The offscreen main thread owns chrome.runtime; the module Worker owns the index.
const worker = new Worker(new URL('../../search/search.worker.ts', import.meta.url), { type: 'module' });

type Reply = Record<string, unknown> & { rid?: number; kind?: string };
const pending = new Map<number, (reply: Reply) => void>();
let nextRid = 0;
let markBooted!: () => void;
const booted = new Promise<void>((resolve) => (markBooted = resolve));

worker.onmessage = (event: MessageEvent<Reply>) => {
  const msg = event.data;
  if (msg.kind === 'ready') {
    markBooted();
  } else if (msg.rid !== undefined) {
    pending.get(msg.rid)?.(msg);
    pending.delete(msg.rid);
  }
};

function call(message: object): Promise<Reply> {
  return new Promise((resolve) => {
    const rid = ++nextRid;
    pending.set(rid, resolve);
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
  return { ready: reply.ready as boolean, indexed: reply.indexed as number, seq: reply.seq as number };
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
