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
let failed = false; // the most recent reconcile failed (cleared by the next success)

// reconcile() calls are serialized on one chain: overlapping runs would compute the same
// "fresh" ids and double-add them (the engine's has() guard is the second line of defence).
let chain: Promise<void> = Promise.resolve();
function reconcile(): Promise<void> {
  const run = chain.then(async () => {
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
  // A failed run must not poison the chain: later runs still execute once the fault clears.
  chain = run.catch(() => undefined);
  return run; // callers still see the failure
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
    scope.postMessage({ rid: msg.rid, ready, failed, indexed: engine.size(), seq: indexedSeq });
  } else if (msg.kind === 'hold') {
    held = msg.hold === true;
    if (!held && queued) {
      queued = false;
      reconcileAndReport();
    }
    scope.postMessage({ rid: msg.rid, held });
  }
};

// The live-query subscription is created whether or not the first reconcile succeeds, so a
// transient boot failure heals on the next change signal.
reconcile()
  .then(markReady, reportFailure)
  .finally(() => {
    liveQuery(() => db.meta.get('seq')).subscribe({ next: requestReconcile, error: reportFailure });
  });
