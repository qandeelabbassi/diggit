import { liveQuery } from 'dexie';
import { db } from '@/db/db';
import { KeywordEngine } from './engine';

// WXT's tsconfig has no WebWorker lib, so type `self` through a minimal local interface.
interface WorkerScope {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent) => void) | null;
}
const scope = self as unknown as WorkerScope;

const engine = new KeywordEngine();
const indexed = new Set<string>();
let indexedSeq = 0;
let ready = false;

// reconcile() calls are serialized on one chain: overlapping runs would compute the same
// "fresh" ids and double-add them (the engine's has() guard is the second line of defence).
let chain: Promise<void> = Promise.resolve();
function reconcile(): Promise<void> {
  chain = chain.then(async () => {
    const seq = (await db.meta.get('seq'))?.value ?? 0;
    const keys = (await db.items.toCollection().primaryKeys()) as string[];
    const keySet = new Set(keys);
    const gone = [...indexed].filter((id) => !keySet.has(id));
    if (gone.length) {
      engine.remove(gone);
      for (const id of gone) indexed.delete(id);
    }
    const fresh = keys.filter((k) => !indexed.has(k));
    for (let i = 0; i < fresh.length; i += 2000) {
      const docs = (await db.items.bulkGet(fresh.slice(i, i + 2000))).filter((d) => d !== undefined);
      engine.add(docs);
      for (const doc of docs) indexed.add(doc.id);
    }
    indexedSeq = seq;
  });
  return chain;
}

// Test seam (only ever sent by non-production builds): while held, change signals are queued
// and reconciled on release, which makes "the index is behind" deterministic for E2E tests.
let held = false;
let queued = false;
function requestReconcile(): void {
  if (held) queued = true;
  else void reconcile();
}

interface Request {
  kind: 'query' | 'status' | 'hold';
  rid: number;
  queryId?: number;
  query?: string;
  hold?: boolean;
}

scope.onmessage = (event) => {
  const msg = event.data as Request;
  if (msg.kind === 'query') {
    const { ids, terms } = engine.search(msg.query ?? '');
    scope.postMessage({ rid: msg.rid, queryId: msg.queryId, seq: indexedSeq, total: ids.length, ids, terms });
  } else if (msg.kind === 'status') {
    scope.postMessage({ rid: msg.rid, ready, indexed: engine.size(), seq: indexedSeq });
  } else if (msg.kind === 'hold') {
    held = msg.hold === true;
    if (!held && queued) {
      queued = false;
      void reconcile();
    }
    scope.postMessage({ rid: msg.rid, held });
  }
};

void reconcile().then(() => {
  ready = true;
  scope.postMessage({ kind: 'ready' });
  liveQuery(() => db.meta.get('seq')).subscribe({ next: requestReconcile });
});
