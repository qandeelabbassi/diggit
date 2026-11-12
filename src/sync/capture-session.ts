import { ConnectorError, type CaptureMode, type CaptureSession, type CapturedResponse } from '@/connectors/types';
import { db, type Platform, type SyncStateRow } from '@/db/db';

/**
 * The shared capture mechanism of the X and LinkedIn connectors. A capture session registers a page
 * hook only for the sync, opens a Diggit tab on the platform, and reads the responses the page makes
 * for itself. Diggit never issues a request: the hook (public/capture) only observes.
 *
 * This module makes no network call and holds no platform wording: copy for a visible window lives
 * in PLATFORM_COPY (status.ts).
 */

type StoredSession = NonNullable<SyncStateRow['session']>;

export interface CaptureSpec {
  platform: Platform;
  /** The platform origin the page lives on. */
  origin: string;
  /** The page opened for the session. */
  listUrl: string;
  /** Packaged hook file, relative to the extension root (for example `capture/x-hook.js`). */
  hookFile: string;
  /** Registered content script id; always starts with `diggit-` so the reaper can find it. */
  scriptId: string;
  /** Match patterns the hook is injected on (no port). */
  matches: string[];
  mode: CaptureMode;
  /** How long to wait for a matching response before reporting a stall. */
  stallMs: number;
  /** Polling interval while waiting (default 500 ms). */
  pollMs?: number;
}

/** What the connector holds: the contract, plus the cleanup the runtime calls when the slice ends. */
export interface CaptureSessionHandle extends CaptureSession {
  /** Cleanup when the slice ends (the runtime's `dispose`). */
  dispose(status: 'done' | 'more' | 'leased' | 'error' | 'aborted'): Promise<void>;
}

const DEFAULT_POLL_MS = 500;
const LOAD_TIMEOUT_MS = 30_000;
const LOAD_POLL_MS = 100;
/** The buffer key the hook files use. */
const BUFFER_KEY = 'diggit.capture';

/** Runs in the page (MAIN world): self-contained, returns plain JSON. */
function drainInPage(key: string, afterSeq: number): { total: number; entries: unknown[] } | null {
  const buffer = (window as unknown as Record<symbol, unknown>)[Symbol.for(key)];
  if (!Array.isArray(buffer)) return null;
  return {
    total: buffer.length,
    entries: buffer.filter((entry) => typeof entry === 'object' && entry !== null && (entry as { seq?: number }).seq! > afterSeq),
  };
}

/**
 * The page's buffer is hostile-writable (T-04-08): every entry is rebuilt field by field and anything
 * that is not exactly the expected shape is dropped.
 */
function sanitize(raw: unknown): CapturedResponse | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.seq !== 'number' || !Number.isInteger(e.seq) || e.seq < 1) return null;
  if (typeof e.url !== 'string' || typeof e.text !== 'string' || typeof e.status !== 'number') return null;
  const out: CapturedResponse = { seq: e.seq, url: e.url, status: e.status, text: e.text };
  if (typeof e.rateReset === 'number' && Number.isFinite(e.rateReset)) out.rateReset = e.rateReset;
  return out;
}

async function persistSession(platform: Platform, session: StoredSession | undefined): Promise<void> {
  await db.transaction('rw', db.syncState, async () => {
    const row = await db.syncState.get(platform);
    if (!row) return;
    await db.syncState.put({ ...row, session });
  });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The open sessions of this service worker instance, one per platform. */
const live = new Map<Platform, { tabId: number; epoch: number; loadedAt: number; captured: number }>();

export function createCaptureSession(spec: CaptureSpec): CaptureSessionHandle {
  const pollMs = spec.pollMs ?? DEFAULT_POLL_MS;

  async function waitForLoad(tabId: number, signal: AbortSignal): Promise<void> {
    const started = Date.now();
    for (;;) {
      signal.throwIfAborted();
      const tab = await browser.tabs.get(tabId);
      if (tab.status === 'complete') return;
      if (Date.now() - started >= LOAD_TIMEOUT_MS) throw new ConnectorError('network', 'capture-load-timeout');
      await sleep(LOAD_POLL_MS);
    }
  }

  async function drain(tabId: number, afterSeq: number): Promise<{ total: number; entries: CapturedResponse[] }> {
    let injected;
    try {
      injected = await browser.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: drainInPage,
        args: [BUFFER_KEY, afterSeq],
      });
    } catch (error) {
      throw new ConnectorError('network', `capture-script-failed: ${String(error)}`);
    }
    const result = injected[0]?.result as { total: number; entries: unknown[] } | null | undefined;
    if (!result || typeof result.total !== 'number' || !Array.isArray(result.entries)) return { total: 0, entries: [] };
    const entries = result.entries
      .map(sanitize)
      .filter((entry): entry is CapturedResponse => entry !== null && entry.seq > afterSeq)
      .sort((a, b) => a.seq - b.seq);
    return { total: result.total, entries };
  }

  return {
    async open(signal) {
      signal.throwIfAborted();
      const existing = live.get(spec.platform);
      if (existing) {
        const alive = await browser.tabs.get(existing.tabId).then(
          () => true,
          () => false,
        );
        if (alive) return { epoch: existing.epoch };
        live.delete(spec.platform);
      }

      await browser.scripting.unregisterContentScripts({ ids: [spec.scriptId] }).catch(() => undefined);
      await browser.scripting.registerContentScripts([
        {
          id: spec.scriptId,
          js: [spec.hookFile],
          matches: spec.matches,
          world: 'MAIN',
          runAt: 'document_start',
          persistAcrossSessions: false,
        },
      ]);

      const tab = await browser.tabs.create({ url: spec.listUrl, active: false });
      if (tab.id === undefined) throw new ConnectorError('network', 'capture-open-failed');
      const epoch = Date.now();
      await persistSession(spec.platform, { tabId: tab.id, epoch, startedAt: epoch, mode: spec.mode, captured: 0 });
      await waitForLoad(tab.id, signal);
      live.set(spec.platform, { tabId: tab.id, epoch, loadedAt: Date.now(), captured: 0 });
      return { epoch };
    },

    async next(afterSeq, signal) {
      const session = live.get(spec.platform);
      if (!session) throw new ConnectorError('network', 'capture-not-open');
      for (;;) {
        signal.throwIfAborted();
        const { total, entries } = await drain(session.tabId, afterSeq);
        session.captured = Math.max(session.captured, total);
        const first = entries[0];
        if (first) return { response: first };
        if (total > 0) return { drained: true };
        if (Date.now() - session.loadedAt >= spec.stallMs) return { stalled: true, captured: session.captured };
        await sleep(pollMs);
      }
    },

    async dispose() {
      live.delete(spec.platform);
    },
  };
}
