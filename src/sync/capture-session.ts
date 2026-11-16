import { ConnectorError, type CaptureMode, type CaptureSession, type CapturedResponse } from '@/connectors/types';
import { db, type Platform, type SyncStateRow } from '@/db/db';
import type { SliceStatus } from './engine';
import { PLATFORMS } from './registry';
import { endCaptureWalk } from './store';

/**
 * The shared capture mechanism of the X and LinkedIn connectors. A capture session registers a page
 * hook only for the sync, opens a Diggit tab or window on the platform, and reads the responses the
 * page makes for itself. Diggit never issues a request: the hook (public/capture) only observes, and
 * this module makes no network call and no request of its own.
 *
 * Two tiers (04-CONTEXT "Tiered capture"): 'first-response' reads only what the page loads by itself in
 * an inactive tab and never scrolls; 'visible-window' opens an unfocused Diggit window and advances the
 * list one polite scroll step at a time. A session never reports an end of list: only a connector can,
 * from page content. A stall is a stall.
 *
 * This file holds no platform wording; the note shown while a window is open lives in PLATFORM_COPY
 * (status.ts), keyed off the `visible-window` mode stored on the sync row.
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
  /** Match patterns the hook is injected on (a match pattern has no port). */
  matches: string[];
  mode: CaptureMode;
  /** A tab URL matching one of these means the user is logged out (`auth_required`). */
  loginPatterns: RegExp[];
  /** A tab URL matching one of these is a checkpoint or challenge (`platform_blocked`). */
  blockedPatterns?: RegExp[];
  /** How long to wait for a matching response before reporting a stall. */
  stallMs: number;
  /** Polling interval while waiting (default 500 ms). */
  pollMs?: number;
  /** Self-contained function run once in the page (ISOLATED world) to read the account name or handle. */
  accountExtractor?: () => string | null;
  /**
   * Self-contained, read-only function run in the page (ISOLATED world) instead of a response hook: no
   * script is registered and nothing is patched. It receives `from`, the number of cards already delivered,
   * and returns plain JSON with only the cards after that offset. That JSON is the response text; a response
   * is returned when there are new cards or the end or empty-state marker newly appeared (LinkedIn dom source).
   */
  domExtractor?: (from: number) => unknown;
  /**
   * Self-contained function run in the page (ISOLATED world) to click the platform's one load-more control
   * (LinkedIn's "Show more results"). It returns `{ present, clicked }`, and must click nothing else. The dom
   * source runs it in a bounded, paced loop: at most two clicks that load nothing, then it only waits.
   */
  domAdvance?: () => unknown;
  /** The wait after each domAdvance click before the next one (default 2000 to 4000 ms, jittered). */
  advanceWaitMs?: { minMs: number; maxMs: number };
  /**
   * Self-contained, read-only function run in the page (ISOLATED world) whenever a visible-window session is
   * waiting for the next response: it moves the page so the PLATFORM's own code asks for its next page (for X,
   * scrolling the last loaded post into view). It runs on the first empty poll and again every
   * ADVANCE_RETRY_MS until a response arrives or `stallMs` passes. It must send no request of its own. A
   * first-response session never runs it. Without it a visible-window session only waits, then stalls.
   */
  advance?: () => void;
  /**
   * Aborts the running slice when the session tab or window is lost. The runtime wires this to its
   * slice controller, which is what makes the engine end the slice quietly instead of recording an error.
   */
  abortSlice?: () => void;
}

/** What the connector holds: the contract, plus the cleanup the runtime calls when the slice ends. */
export interface CaptureSessionHandle extends CaptureSession {
  /** Cleanup when the slice ends (the runtime's `dispose`). Keeps the session for a 'more' end. */
  dispose(status: SliceStatus): Promise<void>;
}

const DEFAULT_POLL_MS = 500;
const LOAD_TIMEOUT_MS = 30_000;
const LOAD_POLL_MS = 100;
const ACCOUNT_WAIT_CAP_MS = 6_000;
/** The buffer key the hook files use. */
const BUFFER_KEY = 'diggit.capture';
/** The advance step runs again this often while no new response has arrived. */
const ADVANCE_RETRY_MS = 2_500;
/** The dom source reads the list as ended once its load-more button has stayed gone this long with no click waiting for its cards. */
export const SHOW_MORE_SETTLE_MS = 5_000;
/** Clicks of the load-more button that load nothing before the session stops clicking. */
const MAX_IDLE_CLICKS = 2;
const DEFAULT_ADVANCE_WAIT = { minMs: 2_000, maxMs: 4_000 };
/** Below 500px wide X serves its narrow layout without side navigation, where the account handle lives. */
const WINDOW_SIZE = { width: 600, height: 720 };

/** Runs in the page (MAIN world): self-contained, returns plain JSON. */
function drainInPage(key: string, afterSeq: number): { total: number; entries: unknown[] } | null {
  const buffer = (window as unknown as Record<symbol, unknown>)[Symbol.for(key)];
  if (!Array.isArray(buffer)) return null;
  return {
    total: buffer.length,
    entries: buffer.filter(
      (entry) => typeof entry === 'object' && entry !== null && (entry as { seq?: number }).seq! > afterSeq,
    ),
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

const abortError = () => new DOMException('The capture session ended', 'AbortError');

/** Resolves after `ms`, or sooner when any of the signals aborts (the caller re-checks its state). */
function wait(ms: number, ...signals: AbortSignal[]): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      for (const s of signals) s.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    for (const s of signals) {
      if (s.aborted) return done();
      s.addEventListener('abort', done, { once: true });
    }
  });
}

/** One open session of this service worker instance. */
interface Live {
  spec: CaptureSpec;
  tabId: number;
  windowId?: number;
  epoch: number;
  startedAt: number;
  loadedAt: number;
  captured: number;
  account: string | null | undefined;
  /** A slice owns the session between its open() and its dispose(). */
  inSlice: boolean;
  lost: boolean;
  disposed: boolean;
  /** Aborted when the session is lost or retired, so a waiting next() wakes at once. */
  wake: AbortController;
  /** The dom source's walk state; cleared when a walk starts again from the top (afterSeq 0). */
  dom?: DomState;
}

/** What a dom-source session remembers between next() calls. */
interface DomState {
  /** Cards already delivered; the extractor is asked for the cards after this offset. */
  returned: number;
  /** Cards the page held at the last read. */
  total: number;
  /** An end marker or the empty state has been delivered. */
  end: boolean;
  empty: boolean;
  /** Clicks whose wait passed with no new cards. */
  idleClicks: number;
  /** A click was made and no new cards have arrived since. Only new cards clear it. */
  pendingClick: boolean;
  /** The wait after the last click was already counted as idle. */
  waitCounted: boolean;
  /** When the first click since the last new cards was made. */
  firstClickAt: number | null;
  lastClickAt: number | null;
  /** The wait after the last click (jittered). */
  waitMs: number;
  /** Since when the load-more button has been absent without a break. */
  absentSince: number | null;
}

const freshDom = (): DomState => ({
  returned: 0,
  total: 0,
  end: false,
  empty: false,
  idleClicks: 0,
  pendingClick: false,
  waitCounted: false,
  firstClickAt: null,
  lastClickAt: null,
  waitMs: 0,
  absentSince: null,
});

const live = new Map<Platform, Live>();

// --- capture lock ---------------------------------------------------------------------------------

/** One capture platform runs at a time (X and LinkedIn share the page-capture machinery). */
let lockHolder: Platform | null = null;

/**
 * Takes the capture lock. Returns false when another platform holds it; never throws and never waits.
 * Contention is not an error: automatic callers skip until the next alarm, user-started callers wait.
 */
export function acquireCaptureLock(platform: Platform): boolean {
  if (lockHolder !== null && lockHolder !== platform) return false;
  lockHolder = platform;
  return true;
}

/** Frees the lock when `platform` holds it. */
export function releaseCaptureLock(platform: Platform): void {
  if (lockHolder === platform) lockHolder = null;
}

// --- session plumbing -----------------------------------------------------------------------------

async function tabOf(tabId: number) {
  return browser.tabs.get(tabId).then(
    (tab) => tab,
    () => undefined,
  );
}

export async function closeSessionTab(session: { tabId: number; windowId?: number }): Promise<void> {
  if (session.windowId !== undefined) await browser.windows.remove(session.windowId).catch(() => undefined);
  await browser.tabs.remove(session.tabId).catch(() => undefined);
}

/**
 * Opens (or re-attaches to) an inactive Diggit tab on a platform origin for a transport that makes its
 * requests from inside the page (YouTube). The tab is recorded in `syncState.session` so the reaper
 * (`reapCaptureSessions`) and `tabs.onRemoved` cover it like a capture session. A stored session whose
 * tab is still on the origin is adopted (a service worker restart inside the lease); anything else is
 * closed and replaced. The row may not exist yet (Connect reads the account before it creates one):
 * then the tab is simply not recorded, and its owner closes it.
 */
export async function openSessionTab(
  platform: Platform,
  options: { url: string; origin: string; mode?: CaptureMode },
): Promise<{ tabId: number; adopted: boolean }> {
  const stored = (await db.syncState.get(platform))?.session;
  if (stored) {
    const tab = await tabOf(stored.tabId);
    if (tab && (tab.url ?? tab.pendingUrl ?? '').startsWith(options.origin)) return { tabId: stored.tabId, adopted: true };
    await closeSessionTab(stored);
    await persistSession(platform, undefined).catch(() => undefined);
  }
  const tab = await browser.tabs.create({ url: options.url, active: false });
  if (tab.id === undefined) throw new ConnectorError('network', 'session-tab-open-failed');
  const startedAt = Date.now();
  await persistSession(platform, {
    tabId: tab.id,
    epoch: startedAt,
    startedAt,
    mode: options.mode ?? 'first-response',
    captured: 0,
  }).catch(() => undefined);
  return { tabId: tab.id, adopted: false };
}

/**
 * Closes a tab opened by `openSessionTab`. The stored record is cleared first, so the tab closing is
 * never taken for a lost session by `tabs.onRemoved`. Idempotent.
 */
export async function releaseSessionTab(platform: Platform, tabId: number): Promise<void> {
  const stored = (await db.syncState.get(platform))?.session;
  if (stored?.tabId === tabId) await persistSession(platform, undefined).catch(() => undefined);
  await closeSessionTab({ tabId });
}

/**
 * Ends one session record: it leaves the map and the row first (so its own tab closing is never taken
 * for a lost session), then its script is unregistered and its tab or window closed. A lost session
 * also ends the walk quietly: no error, no strike, and the next Sync now starts again from the top.
 */
async function retire(l: Live, options: { endWalk: boolean }): Promise<void> {
  if (live.get(l.spec.platform) === l) live.delete(l.spec.platform);
  l.disposed = true;
  l.wake.abort();
  await persistSession(l.spec.platform, undefined).catch(() => undefined);
  await browser.scripting.unregisterContentScripts({ ids: [l.spec.scriptId] }).catch(() => undefined);
  await closeSessionTab(l);
  if (options.endWalk) {
    const now = Date.now();
    await endCaptureWalk(l.spec.platform, now, { visible: l.spec.mode === 'visible-window' }).catch(() => undefined);
  }
}

/**
 * The session tab went away by anything other than dispose (the user closed the window, the browser
 * did). A running slice is aborted and its dispose ends the walk; with no slice running the walk ends
 * at once.
 */
async function markLost(l: Live): Promise<void> {
  if (l.lost || l.disposed) return;
  l.lost = true;
  // The slice is told to stop BEFORE the waiting call is woken: a woken call throws at once, and an
  // error that reaches the engine while its signal is not yet aborted would be recorded as a failure.
  if (l.inSlice) l.spec.abortSlice?.();
  l.wake.abort();
  await persistSession(l.spec.platform, undefined).catch(() => undefined);
  if (l.inSlice) return;
  await retire(l, { endWalk: true });
}

/**
 * `tabs.onRemoved` handler (registered synchronously at the top of the service worker). Ends only the
 * platform whose session tab this was; every other tab is ignored.
 */
export async function handleCaptureTabRemoved(tabId: number): Promise<void> {
  for (const l of live.values()) {
    if (l.tabId === tabId) {
      await markLost(l);
      return;
    }
  }
  // No session in this service worker instance: a stored session whose tab was closed while nothing ran.
  const rows = await db.syncState.filter((row) => row.session?.tabId === tabId).toArray();
  for (const row of rows) {
    const now = Date.now();
    await persistSession(row.platform, undefined).catch(() => undefined);
    await endCaptureWalk(row.platform, now, { visible: row.session?.mode === 'visible-window' }).catch(() => undefined);
  }
}

/**
 * Closes a platform's capture session whatever state it is in (04-UI-SPEC open item 14: disconnecting
 * closes the window even between slices). Unregisters the platform's `diggit-` script, closes its tab or
 * window and clears `syncState.session`. Idempotent and silent when nothing is open. The row's session
 * is read before it is cleared, so call this before the disconnect transaction wipes the row.
 */
export async function closeCaptureSession(platform: Platform): Promise<void> {
  const l = live.get(platform);
  const stored = (await db.syncState.get(platform))?.session;
  if (l) {
    live.delete(platform);
    l.disposed = true;
    l.wake.abort();
  }
  const ids = new Set([`diggit-capture-${platform}`]);
  if (l) ids.add(l.spec.scriptId);
  await browser.scripting.unregisterContentScripts({ ids: [...ids] }).catch(() => undefined);
  // The row is cleared first, so the tab closing below is never taken for a lost session.
  if (stored) await persistSession(platform, undefined).catch(() => undefined);
  if (l) await closeSessionTab(l);
  if (stored && stored.tabId !== l?.tabId) await closeSessionTab(stored);
}

/**
 * Runs on every service worker start, before sync resumes (T-04-09). A killed service worker leaves
 * its registered hooks, possibly a Diggit tab or window, and no memory of either:
 * - every `diggit-` content script is unregistered (a session that is still alive re-registers it);
 * - a stored session whose tab no longer exists ended its walk (the user closed it while no worker
 *   ran): the walk ends quietly, as in handleCaptureTabRemoved;
 * - a stored session whose platform holds no live lease has its tab or window closed and the field
 *   cleared (a lease from the dead worker that has not expired yet still counts, so a quick restart
 *   re-attaches to its tab);
 * - the in-memory capture lock is cleared.
 * Every step is best-effort and isolated: the reaper never throws.
 */
export async function reapCaptureSessions(): Promise<void> {
  lockHolder = null;
  try {
    const scripts = await browser.scripting.getRegisteredContentScripts();
    const ids = scripts.map((script) => script.id).filter((id) => id.startsWith('diggit-'));
    if (ids.length > 0) await browser.scripting.unregisterContentScripts({ ids });
  } catch {
    // Nothing registered, or the API refused: nothing to clean.
  }
  const rows: SyncStateRow[] = await db.syncState
    .filter((row) => row.session !== undefined)
    .toArray()
    .catch(() => []);
  for (const row of rows) {
    try {
      const session = row.session;
      if (!session || live.has(row.platform)) continue;
      const visible = session.mode === 'visible-window';
      if (!(await tabOf(session.tabId))) {
        await persistSession(row.platform, undefined);
        const closedAt = Date.now();
        await endCaptureWalk(row.platform, closedAt, { visible });
        continue;
      }
      if (row.lease !== undefined && row.lease.expiresAt > Date.now()) continue;
      await persistSession(row.platform, undefined);
      await closeSessionTab(session);
      // The tab was still open but nothing owns it: a capture walk it carried is over. Left behind, an automatic
      // run would replace the job and lose the fact that a walk was cut short. Another transport's job (a
      // YouTube backfill keeps its cursor) is not a capture walk and stays resumable.
      if (PLATFORMS.find((info) => info.id === row.platform)?.transport === 'capture') {
        const leftAt = Date.now();
        await endCaptureWalk(row.platform, leftAt, { visible });
      }
    } catch {
      // One platform's cleanup never stops another's.
    }
  }
}

// --- the session ----------------------------------------------------------------------------------

export function createCaptureSession(spec: CaptureSpec): CaptureSessionHandle {
  const pollMs = spec.pollMs ?? DEFAULT_POLL_MS;
  /** True once this handle opened or adopted a session; only such a handle may dispose it. */
  let owned = false;

  function current(): Live {
    const l = live.get(spec.platform);
    if (!l) throw new ConnectorError('network', 'capture-not-open');
    return l;
  }

  function guard(l: Live, signal: AbortSignal): void {
    if (l.lost || l.disposed) throw abortError();
    if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : abortError();
  }

  /** The tab, or a lost session: a vanished tab ends the slice quietly (the user closed it). */
  async function tabOrLost(l: Live) {
    const tab = await tabOf(l.tabId);
    if (!tab) {
      await markLost(l);
      throw abortError();
    }
    return tab;
  }

  /** Login check first: a logged-out page is `auth_required`, a checkpoint or challenge `platform_blocked`. */
  function checkWalls(url: string | undefined): void {
    if (!url) return;
    if (spec.blockedPatterns?.some((pattern) => pattern.test(url))) throw new ConnectorError('platform_blocked', 'capture-checkpoint');
    if (spec.loginPatterns.some((pattern) => pattern.test(url))) throw new ConnectorError('auth_required', 'capture-login');
  }

  async function waitForLoad(l: Live, signal: AbortSignal): Promise<void> {
    const started = Date.now();
    for (;;) {
      guard(l, signal);
      const tab = await tabOrLost(l);
      if (tab.status === 'complete') {
        l.loadedAt = Date.now();
        return;
      }
      if (Date.now() - started >= LOAD_TIMEOUT_MS) throw new ConnectorError('network', 'capture-load-timeout');
      await wait(LOAD_POLL_MS, signal, l.wake.signal);
    }
  }

  async function readAccount(l: Live, signal: AbortSignal): Promise<string | null> {
    const extractor = spec.accountExtractor;
    if (!extractor) return null;
    const deadline = Date.now() + Math.min(spec.stallMs, ACCOUNT_WAIT_CAP_MS);
    for (;;) {
      guard(l, signal);
      const tab = await tabOrLost(l);
      // A login wall has no account: next() raises auth_required, so there is nothing to wait for.
      const url = tab.url ?? '';
      if (spec.loginPatterns.some((pattern) => pattern.test(url)) || spec.blockedPatterns?.some((pattern) => pattern.test(url))) {
        return null;
      }
      let value: unknown;
      try {
        const injected = await browser.scripting.executeScript({ target: { tabId: l.tabId }, world: 'ISOLATED', func: extractor });
        value = injected[0]?.result;
      } catch {
        value = null;
      }
      if (typeof value === 'string' && value.trim() !== '' && value.length <= 200) return value.trim();
      if (Date.now() >= deadline) return null;
      await wait(pollMs, signal, l.wake.signal);
    }
  }

  async function drain(l: Live, afterSeq: number): Promise<{ total: number; entries: CapturedResponse[] }> {
    let injected;
    try {
      injected = await browser.scripting.executeScript({
        target: { tabId: l.tabId },
        world: 'MAIN',
        func: drainInPage,
        args: [BUFFER_KEY, afterSeq],
      });
    } catch (error) {
      // A tab that vanished mid-call is a lost session, not a network problem.
      await tabOrLost(l);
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

  /** Runs the dom extractor for the cards after `from` and reduces its JSON to what the walk needs; null when the page gave nothing. */
  async function readDom(
    l: Live,
    extractor: (from: number) => unknown,
    from: number,
  ): Promise<{ cards: number; total: number; more: boolean; end: boolean; empty: boolean; text: string } | null> {
    let value: unknown;
    try {
      const injected = await browser.scripting.executeScript({
        target: { tabId: l.tabId },
        world: 'ISOLATED',
        func: extractor,
        args: [from],
      });
      value = injected[0]?.result;
    } catch {
      await tabOrLost(l);
      return null;
    }
    if (typeof value !== 'object' || value === null) return null;
    const v = value as { cards?: unknown; total?: unknown; moreButton?: unknown; endMarker?: unknown; emptyState?: unknown };
    const cards = Array.isArray(v.cards) ? v.cards.length : 0;
    return {
      cards,
      total: typeof v.total === 'number' ? v.total : from + cards,
      more: v.moreButton === true,
      end: v.endMarker === true,
      empty: v.emptyState === true,
      text: JSON.stringify(value),
    };
  }

  /** Runs the load-more clicker once. Anything but a clear `clicked: true` counts as no click. */
  async function clickMore(l: Live, advance: () => unknown): Promise<boolean> {
    try {
      const injected = await browser.scripting.executeScript({ target: { tabId: l.tabId }, world: 'ISOLATED', func: advance });
      const result = injected[0]?.result as { clicked?: unknown } | null | undefined;
      return result?.clicked === true;
    } catch {
      // The tab is navigating or gone: the next poll finds out which.
      return false;
    }
  }

  async function noteCaptured(l: Live, total: number): Promise<void> {
    if (total <= l.captured) return;
    l.captured = total;
    await db
      .transaction('rw', db.syncState, async () => {
        const row = await db.syncState.get(spec.platform);
        if (row?.session && row.session.tabId === l.tabId) {
          await db.syncState.put({ ...row, session: { ...row.session, captured: total } });
        }
      })
      .catch(() => undefined);
  }

  async function ensureScript(): Promise<void> {
    if (spec.domExtractor) return;
    const present = await browser.scripting.getRegisteredContentScripts({ ids: [spec.scriptId] }).catch(() => []);
    if (present.length > 0) return;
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
  }

  async function createPage(): Promise<{ tabId: number; windowId?: number }> {
    if (spec.mode === 'visible-window') {
      const win = await browser.windows.create({
        url: spec.listUrl,
        type: 'normal',
        focused: false,
        state: 'normal',
        ...WINDOW_SIZE,
      });
      const windowId = win?.id;
      const tabId = win?.tabs?.[0]?.id ?? (windowId !== undefined ? (await browser.tabs.query({ windowId }))[0]?.id : undefined);
      if (tabId === undefined || windowId === undefined) throw new ConnectorError('network', 'capture-open-failed');
      return { tabId, windowId };
    }
    const tab = await browser.tabs.create({ url: spec.listUrl, active: false });
    if (tab.id === undefined) throw new ConnectorError('network', 'capture-open-failed');
    return { tabId: tab.id };
  }

  return {
    async open(signal) {
      signal.throwIfAborted();

      // The same slice chain re-opening (a 'more' end kept the session): adopt it.
      const existing = live.get(spec.platform);
      if (existing && !existing.lost && !existing.disposed) {
        if (await tabOf(existing.tabId)) {
          existing.spec = spec;
          existing.inSlice = true;
          owned = true;
          existing.account ??= await readAccount(existing, signal);
          return { epoch: existing.epoch, ...(spec.accountExtractor ? { account: existing.account ?? null } : {}) };
        }
        await retire(existing, { endWalk: false });
      }

      // A service-worker restart with the tab still alive re-attaches with the same epoch (CONN-06 note).
      const stored = (await db.syncState.get(spec.platform))?.session;
      if (stored) {
        const tab = await tabOf(stored.tabId);
        if (tab && (tab.url ?? '').startsWith(spec.origin)) {
          const l: Live = {
            spec,
            tabId: stored.tabId,
            ...(stored.windowId !== undefined ? { windowId: stored.windowId } : {}),
            epoch: stored.epoch,
            startedAt: stored.startedAt,
            loadedAt: Date.now(),
            captured: stored.captured ?? 0,
            account: undefined,
            inSlice: true,
            lost: false,
            disposed: false,
            wake: new AbortController(),
          };
          live.set(spec.platform, l);
          owned = true;
          await ensureScript().catch(() => undefined);
          l.account = await readAccount(l, signal);
          return { epoch: l.epoch, ...(spec.accountExtractor ? { account: l.account } : {}) };
        }
        // The tab is gone (or navigated off the platform): the old session is retired, a new epoch starts.
        await closeSessionTab(stored);
        await persistSession(spec.platform, undefined);
      }

      if (!spec.domExtractor) {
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
      }

      let page: { tabId: number; windowId?: number };
      try {
        page = await createPage();
      } catch (error) {
        await browser.scripting.unregisterContentScripts({ ids: [spec.scriptId] }).catch(() => undefined);
        throw error instanceof ConnectorError ? error : new ConnectorError('network', `capture-open-failed: ${String(error)}`);
      }
      const startedAt = Date.now();
      const l: Live = {
        spec,
        tabId: page.tabId,
        ...(page.windowId !== undefined ? { windowId: page.windowId } : {}),
        epoch: startedAt,
        startedAt,
        loadedAt: startedAt,
        captured: 0,
        account: undefined,
        inSlice: true,
        lost: false,
        disposed: false,
        wake: new AbortController(),
      };
      live.set(spec.platform, l);
      owned = true;
      await persistSession(spec.platform, {
        tabId: l.tabId,
        ...(l.windowId !== undefined ? { windowId: l.windowId } : {}),
        epoch: l.epoch,
        startedAt: l.startedAt,
        mode: spec.mode,
        captured: 0,
      });
      await waitForLoad(l, signal);
      l.account = await readAccount(l, signal);
      return { epoch: l.epoch, ...(spec.accountExtractor ? { account: l.account } : {}) };
    },

    async next(afterSeq, signal) {
      const l = current();
      let scrolledAt: number | null = null;
      let lastAdvanceAt: number | null = null;
      let notLoadedSince: number | null = null;
      const callStartedAt = Date.now();
      for (;;) {
        guard(l, signal);
        const tab = await tabOrLost(l);
        checkWalls(tab.url ?? tab.pendingUrl);

        if (tab.status !== 'complete') {
          notLoadedSince ??= Date.now();
          if (Date.now() - notLoadedSince >= LOAD_TIMEOUT_MS) throw new ConnectorError('network', 'capture-load-timeout');
          await wait(LOAD_POLL_MS, signal, l.wake.signal);
          continue;
        }
        notLoadedSince = null;

        if (spec.domExtractor) {
          // The dom source: read the cards the page holds beyond those already delivered, and drive the
          // platform's one load-more button in a bounded, paced loop (domAdvance).
          if (afterSeq === 0) delete l.dom;
          const d = (l.dom ??= freshDom());
          const read = await readDom(l, spec.domExtractor, d.returned);
          const now = Date.now();
          const respond = (text: string) => ({ response: { seq: afterSeq + 1, url: tab.url ?? spec.listUrl, status: 200, text } });

          if (read) {
            d.total = read.total;
            // 1. New cards: they are the response. Any click's cards arrived, so nothing is pending any more.
            if (read.cards > 0) {
              d.returned += read.cards;
              d.end ||= read.end;
              d.empty ||= read.empty;
              d.idleClicks = 0;
              d.pendingClick = false;
              d.waitCounted = false;
              d.firstClickAt = null;
              d.absentSince = read.more ? null : now;
              await noteCaptured(l, l.captured + 1);
              return respond(read.text);
            }
            // 2. An end marker or the empty state newly appeared.
            if ((read.end && !d.end) || (read.empty && !d.empty)) {
              d.end ||= read.end;
              d.empty ||= read.empty;
              await noteCaptured(l, l.captured + 1);
              return respond(read.text);
            }
            if (read.more) d.absentSince = null;
            else d.absentSince ??= now;
          }
          const present = read?.more === true;

          // The wait after the last click ended with no new cards: that click was idle.
          if (d.pendingClick && !d.waitCounted && d.lastClickAt !== null && now - d.lastClickAt >= d.waitMs) {
            d.idleClicks += 1;
            d.waitCounted = true;
          }

          // 3. A click is waiting for its cards (the button is hidden while a batch loads, so its absence says
          // nothing). Only new cards or the stall limit end that wait.
          if (d.pendingClick && d.firstClickAt !== null && now - d.firstClickAt >= spec.stallMs) {
            return { stalled: true, captured: l.captured };
          }
          // Nothing was ever delivered and nothing explains why: a missing or changed page, never an empty list.
          if (d.returned === 0 && !d.end && !d.empty && now - l.loadedAt >= spec.stallMs) {
            return { stalled: true, captured: l.captured };
          }

          // 4. The button is there: one click per wait, at most MAX_IDLE_CLICKS that loaded nothing.
          if (present && spec.domAdvance && d.idleClicks < MAX_IDLE_CLICKS && (d.lastClickAt === null || now - d.lastClickAt >= d.waitMs)) {
            const clicked = await clickMore(l, spec.domAdvance);
            const range = spec.advanceWaitMs ?? DEFAULT_ADVANCE_WAIT;
            d.lastClickAt = Date.now();
            d.waitMs = range.minMs + Math.random() * Math.max(0, range.maxMs - range.minMs);
            d.waitCounted = false;
            if (clicked && !d.pendingClick) {
              d.pendingClick = true;
              d.firstClickAt = d.lastClickAt;
            }
          } else if (present && !d.pendingClick && now - Math.max(callStartedAt, d.lastClickAt ?? 0) >= spec.stallMs) {
            // The button shows but nothing can click it (an ambiguous page): not an end, a stall.
            return { stalled: true, captured: l.captured };
          }

          // 6. The button stayed gone, with no click waiting for its cards: the list ended. This is the only way
          // the dom source reports an end besides the page's own end marker and empty state.
          if (
            read &&
            !present &&
            !d.pendingClick &&
            d.returned > 0 &&
            d.absentSince !== null &&
            now - d.absentSince >= SHOW_MORE_SETTLE_MS
          ) {
            await noteCaptured(l, l.captured + 1);
            return respond(
              JSON.stringify({
                source: 'dom',
                cards: [],
                total: d.total,
                moreButton: false,
                endMarker: d.end,
                emptyState: d.empty,
                endSettled: true,
              }),
            );
          }
          await wait(pollMs, signal, l.wake.signal);
          continue;
        }

        const { total, entries } = await drain(l, afterSeq);
        await noteCaptured(l, total);
        const first = entries[0];
        if (first) return { response: first };

        // Nothing newer than afterSeq. In first-response mode, having seen at least one response and
        // read them all is the whole read: drained, never an end of list.
        if (total > 0 && spec.mode === 'first-response') return { drained: true };

        // The wait for the next response starts here. A visible-window session runs the spec's advance step
        // (the platform's own page then asks for its next page) on the first empty poll and every
        // ADVANCE_RETRY_MS after; without one it only waits. A failed injection (the tab is navigating) is
        // ignored for that step.
        if (spec.mode === 'visible-window' && total > 0) {
          scrolledAt ??= Date.now();
          if (spec.advance && (lastAdvanceAt === null || Date.now() - lastAdvanceAt >= ADVANCE_RETRY_MS)) {
            await browser.scripting
              .executeScript({ target: { tabId: l.tabId }, world: 'ISOLATED', func: spec.advance })
              .catch(() => undefined);
            lastAdvanceAt = Date.now();
          }
        }

        // A stalled read: nothing arrived in time. Zero responses is `captured: 0` (never a finished read); the
        // clock starts at the page load, or when the wait for the next response began.
        const since = scrolledAt ?? l.loadedAt;
        if (Date.now() - since >= spec.stallMs) return { stalled: true, captured: Math.max(l.captured, total) };
        await wait(pollMs, signal, l.wake.signal);
      }
    },

    async dispose(status) {
      const l = live.get(spec.platform);
      if (!owned || !l) return;
      if (status === 'more' && !l.lost) {
        // The next slice re-attaches to this session (same epoch, same tab).
        l.inSlice = false;
        return;
      }
      // done / error / aborted / leased close the session. A lost session also ends the walk quietly.
      await retire(l, { endWalk: l.lost });
      owned = false;
    },
  };
}
