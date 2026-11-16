import { ConnectorError, toErrorKind, type Connector, type Transport } from '@/connectors/types';
import { createRedditConnector } from '@/connectors/reddit';
import { createYouTubeConnector } from '@/connectors/youtube';
import { createXConnector, xAccountExtract, xScrollLastIntoView } from '@/connectors/x';
import { createLinkedInConnector, LINKEDIN_SOURCE, linkedinAccountExtract } from '@/connectors/linkedin';
import { domExtract, linkedinShowMore } from '@/connectors/linkedin/dom-extract';
import type { CaptureMode } from '@/connectors/types';
import type { Platform } from '@/db/db';
import { runSlice, type SliceResult, type SliceStatus } from './engine';
import {
  getPlatform,
  PLATFORMS,
  REDDIT_API_ORIGIN,
  REDDIT_PATHS,
  REDDIT_TAB_FALLBACK,
  REDDIT_TRANSPORT,
  X_PAGING,
  type PlatformInfo,
} from './registry';
import {
  disconnectPlatform,
  getSyncState,
  IDLE_MARKERS,
  isAutoRetryStopped,
  markDisconnected as markRowDisconnected,
  recordError,
  upsertSyncState,
} from './store';
import {
  acquireCaptureLock,
  closeCaptureSession,
  createCaptureSession,
  releaseCaptureLock,
} from './capture-session';
import { createFallbackTransport } from './transport-fallback';
import { createFetchTransport } from './transport-fetch';
import { createTabTransport } from './transport-tab';
import { createYouTubeTabTransport } from './transport-youtube';

/** Storage key the e2e builds use to point the connector at the local fake Reddit server. */
export const E2E_ORIGIN_KEY = 'e2e.redditOrigin';

/** Storage key the non-production builds use to pick the transport (default `sw-fetch`). */
export const E2E_TRANSPORT_KEY = 'e2e.transport';

/** Non-production storage keys: request pacing override (ms) and a named failpoint to throw at. */
export const E2E_PACING_KEY = 'e2e.pacingMs';
export const E2E_FAILPOINT_KEY = 'e2e.failpoint';
/** Non-production storage key: how long a capture session waits for a response before it reports a stall (ms). */
export const E2E_STALL_KEY = 'e2e.captureStallMs';

async function resolveStallMs(defaultMs: number): Promise<number> {
  if (import.meta.env.MODE === 'production') return defaultMs;
  const stored = (await browser.storage.local.get(E2E_STALL_KEY))[E2E_STALL_KEY];
  return typeof stored === 'number' && stored > 0 ? stored : defaultMs;
}

/** A Connect that gets no answer from the platform in this long fails as a network error. */
const CONNECT_TIMEOUT_MS = 20_000;

/** One id per service worker instance: a lease taken under another id belongs to a dead instance. */
export const SW_ID = crypto.randomUUID();

export const SYNC_ALARM = 'diggit-sync';
export const RESUME_ALARM = 'diggit-resume';

/** Delay of the alarm armed before a slice starts; a clean end replaces or clears it. */
const SLICE_SAFETY_ALARM_MIN = 1;

/** Alarms and restarts start an incremental sync only when the last one is at least this old. */
export const INCREMENTAL_MIN_AGE_MS = 25 * 60_000;

/** 'sw-fetch+tab' is sw-fetch with one retry through an already-open Reddit tab. */
export type TransportKind = 'sw-fetch' | 'tab-fetch' | 'sw-fetch+tab';

/**
 * Production always talks to reddit.com, and so does the live-account spike build. Other modes
 * may override the origin through `browser.storage.local`, which survives service worker restarts.
 */
export async function resolveRedditOrigin(): Promise<string> {
  if (import.meta.env.MODE === 'production' || import.meta.env.MODE === 'spike') return REDDIT_API_ORIGIN;
  const stored = (await browser.storage.local.get(E2E_ORIGIN_KEY))[E2E_ORIGIN_KEY];
  return typeof stored === 'string' && stored !== '' ? stored : REDDIT_API_ORIGIN;
}

/** The storage key a non-production build reads to point a platform at its local fake server. */
export function e2eOriginKey(platform: Platform): string {
  return platform === 'reddit' ? E2E_ORIGIN_KEY : `e2e.${platform}Origin`;
}

/**
 * The origin a platform's connector talks to: production and the live-account spike build always use
 * the descriptor's origin; other modes may override it through `browser.storage.local`.
 */
export async function resolveOrigin(platform: Platform): Promise<string> {
  const { apiOrigin } = getPlatform(platform);
  if (import.meta.env.MODE === 'production' || import.meta.env.MODE === 'spike') return apiOrigin;
  const key = e2eOriginKey(platform);
  const stored = (await browser.storage.local.get(key))[key];
  return typeof stored === 'string' && stored !== '' ? stored : apiOrigin;
}

/**
 * Production uses `REDDIT_TRANSPORT`. Other builds read `e2e.transport` so the e2e engine specs
 * stay on the fake server (service-worker fetch) whatever production is set to.
 */
export async function resolveTransportKind(): Promise<TransportKind> {
  if (import.meta.env.MODE === 'production') {
    return REDDIT_TRANSPORT === 'sw-fetch' && REDDIT_TAB_FALLBACK ? 'sw-fetch+tab' : REDDIT_TRANSPORT;
  }
  const stored = (await browser.storage.local.get(E2E_TRANSPORT_KEY))[E2E_TRANSPORT_KEY];
  return stored === 'tab-fetch' || stored === 'sw-fetch+tab' ? stored : 'sw-fetch';
}

/** The one place a Reddit transport is built, for connect, every sync run and the probe. */
export function createRedditTransport(kind: TransportKind, origin: string): Transport {
  const allow = { origin, paths: REDDIT_PATHS };
  if (kind === 'tab-fetch') return createTabTransport(allow);
  if (kind === 'sw-fetch+tab') return createFallbackTransport(createFetchTransport(allow), createTabTransport(allow));
  return createFetchTransport(allow);
}

/** What a platform factory returns: the connector, its origin, and an optional end-of-slice cleanup. */
export interface ConnectorHandle {
  connector: Connector;
  origin: string;
  /**
   * The capture tier this run was built for (capture platforms only). A 'first-response' run reads only
   * the newest page: the engine replaces any job with a fresh newest-page read and stops after one page.
   */
  captureMode?: CaptureMode;
  /** Called once when the slice ends, whatever the outcome (for example to close a capture window). */
  dispose?: (status: SliceStatus) => void | Promise<void>;
}

/** What a factory may know about the run it builds for: whether a person started it (Connect, Sync now, Try again, Sync all). */
export interface FactoryContext {
  userInitiated?: boolean;
  /** Wall-clock budget of the slice; a user-started run waits for the capture lock at most this long. */
  budgetMs?: number;
}

export type ConnectorFactory = (ctx?: FactoryContext) => Promise<ConnectorHandle> | ConnectorHandle;

/**
 * Thrown by a capture factory when another platform holds the capture lock. It is not a failure: the
 * runtime ends the run without a lease, a slice, an error, a status change or a strike (04-CONTEXT).
 */
export class CaptureLockBusy extends Error {
  constructor(readonly platform: Platform) {
    super(`capture-lock-busy:${platform}`);
    this.name = 'CaptureLockBusy';
  }
}

/** How often a user-started run re-checks the capture lock while another platform holds it. */
export const CAPTURE_LOCK_POLL_MS = 2000;

/**
 * Takes the process-wide capture lock for a platform. An automatic run that finds it held is skipped
 * (throws CaptureLockBusy, never an error); a user-started run polls until the lock is free or the
 * slice budget is spent. Shared by every capture platform's factory (X here, LinkedIn in 04-09).
 */
export async function takeCaptureLock(
  platform: Platform,
  opts: { userInitiated?: boolean; budgetMs?: number; pollMs?: number } = {},
): Promise<void> {
  if (acquireCaptureLock(platform)) return;
  if (!opts.userInitiated) throw new CaptureLockBusy(platform);
  const pollMs = opts.pollMs ?? CAPTURE_LOCK_POLL_MS;
  const deadline = Date.now() + (opts.budgetMs ?? 120_000);
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    if (acquireCaptureLock(platform)) return;
  }
  throw new CaptureLockBusy(platform);
}

/**
 * The capture tier of one run (04-UI-SPEC open item 4). A visible window opens only when a person
 * started the run, or when the run re-attaches to a visible-window session that a person started and
 * whose tab is still open. Every other automatic run is a first-response read in an inactive tab, so
 * Diggit never opens a window by itself. With X_PAGING 'newest-only' (the fallback while X paging is not
 * confirmed) every X run is a first-response read, a user-started one included.
 */
export async function chooseCaptureMode(
  platform: Platform,
  userInitiated: boolean,
  paging: typeof X_PAGING = X_PAGING,
): Promise<CaptureMode> {
  if (platform === 'x' && paging === 'newest-only') return 'first-response';
  if (userInitiated) return 'visible-window';
  const stored = (await getSyncState(platform))?.session;
  if (stored?.mode !== 'visible-window') return 'first-response';
  const alive = await browser.tabs.get(stored.tabId).then(
    () => true,
    () => false,
  );
  return alive ? 'visible-window' : 'first-response';
}

/** x.com's login flow and checkpoint pages; the fake X server serves the same paths. */
const X_LOGIN_PATTERNS = [/\/i\/flow\/login/, /\/login(?:[/?#]|$)/];
const X_BLOCKED_PATTERNS = [/\/account\/access/, /\/i\/flow\/(?:consent|verify|challenge)/];

/**
 * One factory per platform. A new platform is one entry here plus its connector; nothing else in the
 * sync layer names a platform. Tests replace entries with stubs.
 */
export const connectorFactories: Partial<Record<Platform, ConnectorFactory>> = {
  reddit: async () => {
    const origin = await resolveRedditOrigin();
    const transport = createRedditTransport(await resolveTransportKind(), origin);
    return { connector: createRedditConnector({ origin, transport }), origin };
  },
  // YouTube reads through an inactive Diggit tab on youtube.com; the factory closes it when the slice ends.
  youtube: async () => {
    const origin = await resolveOrigin('youtube');
    const transport = createYouTubeTabTransport({ origin, abortSlice: () => abortRunning('youtube') });
    return { connector: createYouTubeConnector({ origin, transport }), origin, dispose: () => transport.dispose() };
  },
  // X is read from the page's own responses (04-04 capture session). The tier comes from who started the run.
  x: async (ctx) => {
    const userInitiated = ctx?.userInitiated === true;
    const origin = await resolveOrigin('x');
    const mode = await chooseCaptureMode('x', userInitiated);
    const stallMs = await resolveStallMs(mode === 'visible-window' ? 30_000 : 20_000);
    await takeCaptureLock('x', { userInitiated, budgetMs: ctx?.budgetMs ?? getPlatform('x').budgetMs });
    try {
      const session = createCaptureSession({
        platform: 'x',
        origin,
        listUrl: `${origin}/i/bookmarks`,
        hookFile: 'capture/x-hook.js',
        scriptId: 'diggit-capture-x',
        // X serves the bookmarks list on the History page's Bookmarks tab too, so the hook covers both.
        matches: [`${origin}/i/bookmarks*`, `${origin}/i/history*`].map((pattern) => pattern.replace(/:\d+(?=\/)/, '')),
        mode,
        loginPatterns: X_LOGIN_PATTERNS,
        blockedPatterns: X_BLOCKED_PATTERNS,
        stallMs,
        accountExtractor: xAccountExtract,
        advance: xScrollLastIntoView,
        abortSlice: () => abortRunning('x'),
      });
      return {
        connector: createXConnector({ session }),
        origin,
        captureMode: mode,
        dispose: async (status) => {
          try {
            await session.dispose(status);
          } finally {
            releaseCaptureLock('x');
          }
        },
      };
    } catch (error) {
      releaseCaptureLock('x');
      throw error;
    }
  },
  // LinkedIn has no background sync: every run is user-started and always in the visible window.
  linkedin: async (ctx) => {
    const userInitiated = ctx?.userInitiated === true;
    const origin = await resolveOrigin('linkedin');
    const stallMs = await resolveStallMs(30_000);
    await takeCaptureLock('linkedin', { userInitiated, budgetMs: ctx?.budgetMs ?? getPlatform('linkedin').budgetMs });
    try {
      const json = LINKEDIN_SOURCE === 'json';
      const session = createCaptureSession({
        platform: 'linkedin',
        origin,
        listUrl: `${origin}/my-items/saved-posts/`,
        hookFile: 'capture/linkedin-hook.js',
        scriptId: 'diggit-capture-linkedin',
        matches: [`${origin}/my-items/saved-posts*`.replace(/:\d+(?=\/)/, '')],
        mode: 'visible-window',
        loginPatterns: LINKEDIN_LOGIN_PATTERNS,
        blockedPatterns: LINKEDIN_BLOCKED_PATTERNS,
        stallMs,
        accountExtractor: linkedinAccountExtract,
        // The dom source registers no hook at all: nothing is injected beyond the card reader and the one
        // clicker of the "Show more results" button.
        ...(json ? {} : { domExtractor: domExtract, domAdvance: linkedinShowMore }),
        abortSlice: () => abortRunning('linkedin'),
      });
      return {
        connector: createLinkedInConnector({ session }),
        origin,
        captureMode: 'visible-window',
        dispose: async (status) => {
          try {
            await session.dispose(status);
          } finally {
            releaseCaptureLock('linkedin');
          }
        },
      };
    } catch (error) {
      releaseCaptureLock('linkedin');
      throw error;
    }
  },
};

/** linkedin.com's login wall and checkpoint pages; the fake LinkedIn server serves the same paths. */
const LINKEDIN_LOGIN_PATTERNS = [/\/login(?:[/?#]|$)/, /\/uas\/login/, /\/authwall/, /\/signup/];
const LINKEDIN_BLOCKED_PATTERNS = [/\/checkpoint\//, /\/challenge/];

async function buildConnector(platform: Platform, ctx?: FactoryContext): Promise<ConnectorHandle> {
  const factory = connectorFactories[platform];
  if (!factory) throw new Error(`No connector for ${platform}`);
  return factory(ctx);
}

/**
 * Connects a platform: re-checks the host permission (the message is not trusted), reads the
 * account name, stores the row with a backfill job, then starts the import without awaiting it
 * so the caller gets its reply immediately. The UI watches Dexie for progress.
 */
export async function connectPlatform(platform: Platform, consentAt?: number): Promise<{ ok: boolean }> {
  const info = PLATFORMS.find((candidate) => candidate.id === platform);
  // A platform whose plan has not flipped `available` yet cannot be connected outside tests.
  if (!info || (!info.available && import.meta.env.MODE !== 'test')) return { ok: false };
  // An opt-in platform is never turned on without the stored acceptance of its notice.
  if (info.requiresConsent && !(typeof consentAt === 'number' && Number.isFinite(consentAt) && consentAt > 0)) {
    return { ok: false };
  }
  let handle: ConnectorHandle;
  try {
    handle = await buildConnector(platform, { userInitiated: true, budgetMs: info.budgetMs });
  } catch (error) {
    // The capture lock stayed busy for the whole wait: nothing was started and nothing is an error.
    if (error instanceof CaptureLockBusy) return { ok: false };
    throw error;
  }
  const { connector, origin } = handle;
  // The connector may hold a tab (YouTube) while it reads the account; this attempt is over once it answers.
  const release = () =>
    Promise.resolve(handle.dispose?.('done')).catch(() => {
      console.error('Diggit: connector cleanup failed');
    });
  const granted = await browser.permissions.contains({ origins: [`${origin}/*`] });
  if (!granted) {
    await release();
    return { ok: false };
  }

  // Already connected: keep the job, lease, account name and items; just make sure it is running.
  if ((await getSyncState(platform))?.connected) {
    await release();
    await requestRun(platform);
    return { ok: true };
  }

  let account: { name: string };
  try {
    // A hung request must not leave the Connect button on "Connecting…" forever.
    account = await connector.account(AbortSignal.timeout(CONNECT_TIMEOUT_MS));
  } catch (error) {
    await release();
    await recordError(platform, toErrorKind(error), {
      ...(error instanceof ConnectorError && error.status !== undefined ? { status: error.status } : {}),
      ...(error instanceof ConnectorError && error.retryAfterSec !== undefined
        ? { retryAfterSec: error.retryAfterSec }
        : {}),
      userInitiated: true,
      version: currentVersion(),
      now: Date.now(),
      random: Math.random,
    });
    return { ok: false };
  }
  await release();

  await upsertSyncState(platform, {
    // Failure markers from a failed earlier attempt (back-off, 403 counters) must not carry over.
    ...IDLE_MARKERS,
    ...(info.requiresConsent ? { consentAt } : {}),
    connected: true,
    accountName: account.name,
    firstImportDone: false,
    skipped: 0,
    job: { id: crypto.randomUUID(), mode: 'backfill', cursor: null, pageIndex: 0, itemsSeen: 0, startedAt: Date.now() },
  });

  runInBackground(platform, { userInitiated: true });
  return { ok: true };
}

/**
 * Starts a slice without awaiting it. A failure before the engine runs (building the connector,
 * reading the row) has no row to record on, so it is logged by name only, never with a payload.
 */
function runInBackground(platform: Platform, opts: { userInitiated?: boolean }): void {
  void runPlatform(platform, opts).catch((error: unknown) => {
    console.error('Diggit: sync run failed to start', error instanceof Error ? error.name : 'unknown');
  });
}

/**
 * Starts a slice for each eligible platform without awaiting it, and returns the started list.
 * Eligibility comes from Dexie only: connected, not syncing (a live lease of this service worker)
 * and not backing off. 'all' resolves in PLATFORMS order and leaves out platforms whose descriptor
 * has autoSync false (one Sync all click never opens an unattended LinkedIn window); naming such a
 * platform runs it. The engine's lease still guards against a racing second start.
 */
export async function requestRun(target: Platform | 'all'): Promise<Platform[]> {
  const wanted = PLATFORMS.filter(
    (info) => info.available && (target === 'all' ? info.autoSync : info.id === target),
  );
  const started: Platform[] = [];
  for (const info of wanted) {
    const row = await getSyncState(info.id);
    const at = Date.now();
    if (!row?.connected || hasLiveLease(row, at)) continue;
    if (row.backoff && row.backoff.until > at) continue;
    started.push(info.id);
    runInBackground(info.id, { userInitiated: true });
  }
  return started;
}

/** Pacing from the non-production override, else undefined (the engine default of 2-5 s). */
async function resolvePacing(): Promise<{ minMs: number; maxMs: number } | undefined> {
  if (import.meta.env.MODE === 'production') return undefined;
  const stored = (await browser.storage.local.get(E2E_PACING_KEY))[E2E_PACING_KEY];
  return typeof stored === 'number' && stored >= 0 ? { minMs: stored, maxMs: stored } : undefined;
}

async function resolveFailpoint(): Promise<((name: string) => void) | undefined> {
  if (import.meta.env.MODE === 'production') return undefined;
  const stored = (await browser.storage.local.get(E2E_FAILPOINT_KEY))[E2E_FAILPOINT_KEY];
  if (typeof stored !== 'string' || stored === '') return undefined;
  return (name) => {
    if (name === stored) throw new Error(`failpoint:${name}`);
  };
}

/** True when another slice in THIS service worker instance holds an unexpired lease. */
function hasLiveLease(row: Awaited<ReturnType<typeof getSyncState>>, at: number): boolean {
  return row?.lease !== undefined && row.lease.swId === SW_ID && row.lease.expiresAt > at;
}

/**
 * Runs one slice for a platform with the real clock, sleep and random. A 'more' or 'leased' end
 * arms the one-shot resume alarm so the work continues after this service worker goes idle.
 */
export async function runPlatform(
  platform: Platform,
  opts: { budgetMs?: number; signal?: AbortSignal; userInitiated?: boolean; forceBackfill?: boolean } = {},
): Promise<SliceResult> {
  // Every slice gets its own controller, registered so a disconnect can stop it (a normal end).
  const controller = new AbortController();
  opts.signal?.addEventListener('abort', () => controller.abort(), { once: true });
  if (opts.signal?.aborted) controller.abort();
  running.set(platform, (running.get(platform) ?? new Set()).add(controller));
  try {
    return await runPlatformSlice(platform, { ...opts, signal: controller.signal });
  } finally {
    running.get(platform)?.delete(controller);
  }
}

/** The abort controllers of the slices currently running in this service worker, per platform. */
const running = new Map<Platform, Set<AbortController>>();

/** Slices running in this service worker other than the caller's own (which is still registered). */
function otherSlicesRunning(): number {
  let total = 0;
  for (const controllers of running.values()) total += controllers.size;
  return Math.max(0, total - 1);
}

/** Aborts every slice running for the platform; the engine ends them without an error row. */
function abortRunning(platform: Platform): void {
  for (const controller of running.get(platform) ?? []) controller.abort();
}

async function runPlatformSlice(
  platform: Platform,
  opts: { budgetMs?: number; signal: AbortSignal; userInitiated?: boolean; forceBackfill?: boolean },
): Promise<SliceResult> {
  const info = getPlatform(platform);
  // Building the connector is inside this platform's own try: a factory that throws is recorded on
  // this platform's row only and never reaches another platform's slice (SYNC-04).
  let handle: ConnectorHandle;
  try {
    const waitBudgetMs = opts.budgetMs ?? info.budgetMs;
    handle = await buildConnector(platform, {
      userInitiated: opts.userInitiated ?? false,
      ...(waitBudgetMs !== undefined ? { budgetMs: waitBudgetMs } : {}),
    });
  } catch (error) {
    // Another platform holds the capture lock: not a failure, so no lease, slice, error, status change or strike.
    if (error instanceof CaptureLockBusy) return { status: 'leased' };
    await recordError(platform, toErrorKind(error), {
      ...(error instanceof ConnectorError && error.status !== undefined ? { status: error.status } : {}),
      userInitiated: opts.userInitiated ?? false,
      version: currentVersion(),
      now: Date.now(),
      random: Math.random,
      onlyIfConnected: true,
    }).catch(() => undefined);
    return { status: 'error', error };
  }
  let ended: SliceStatus = 'error';
  try {
    // The non-production override wins over the descriptor's pacing.
    const pacing = (await resolvePacing()) ?? info.pacing;
    const budgetMs = opts.budgetMs ?? info.budgetMs;
    const failpoint = await resolveFailpoint();
    // Armed BEFORE the slice: if Chrome kills the service worker mid-slice, nothing after this line
    // runs, and without a pending alarm the job would wait for the 30-minute sync alarm.
    await browser.alarms.create(RESUME_ALARM, { delayInMinutes: SLICE_SAFETY_ALARM_MIN });
    const result = await runSlice({
      connector: handle.connector,
      platform,
      now: Date.now,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      random: Math.random,
      holder: crypto.randomUUID(),
      swId: SW_ID,
      signal: opts.signal,
      version: currentVersion(),
      userInitiated: opts.userInitiated ?? false,
      startIfIdle: opts.forceBackfill ? { forceBackfill: true } : {},
      // An automatic capture run is a newest-page read; a run that re-attaches to a live visible session keeps walking.
      newestOnly: handle.captureMode === 'first-response',
      // Capture platforms skip fully known pages quickly and stop at the first known item once the first import is done.
      ...(info.transport === 'capture' ? { fastSkipKnown: true, stopAtFirstKnown: true } : {}),
      ...(budgetMs !== undefined ? { budgetMs } : {}),
      ...(pacing ? { pacing } : {}),
      ...(info.capHint !== undefined ? { capHint: info.capHint } : {}),
      ...(failpoint ? { failpoint } : {}),
    }).catch((error: unknown): SliceResult => ({ status: 'error', error }));
    ended = result.status;
    // The engine already persisted the error; this only schedules the wake-up.
    const row = await getSyncState(platform);
    const backoffUntil = row?.backoff?.until;
    if (backoffUntil !== undefined && backoffUntil > Date.now() && result.status !== 'done') {
      // One-shot resume exactly when the back-off ends (alarms are the only wake-up that survives).
      await browser.alarms.create(RESUME_ALARM, { when: backoffUntil });
    } else if (result.status === 'more' || result.status === 'leased') {
      await browser.alarms.create(RESUME_ALARM, { delayInMinutes: 0.5 });
    } else if (otherSlicesRunning() === 0) {
      // A clean end needs no wake-up. The alarm name is shared, so it is cleared only when no other
      // slice in this service worker is relying on it.
      await browser.alarms.clear(RESUME_ALARM);
    }
    return result;
  } finally {
    try {
      await handle.dispose?.(ended);
    } catch (error) {
      console.error('Diggit: connector cleanup failed', error instanceof Error ? error.name : 'unknown');
    }
  }
}

/**
 * Disconnects a platform. The running slice is aborted first, then ONE Dexie transaction clears the
 * job, lease and back-off (and, with `deleteData`, deletes the platform's real items), and last the
 * optional host permission is given back. Nothing is ever sent to the platform. A permission that
 * is already gone, or one `remove` refuses, does not fail the disconnect.
 */
export async function disconnect(platform: Platform, deleteData: boolean): Promise<{ deleted: number }> {
  // Throws "No connector for <id>" for an id without a descriptor, before anything is touched.
  const info = getPlatform(platform);
  (await resolveFailpoint())?.('disconnect');
  abortRunning(platform);
  // Before the row is wiped (the stored session is read first): no capture tab or window outlives a disconnect.
  await closeCaptureSession(platform).catch(() => undefined);
  const { deleted } = await disconnectPlatform(platform, { deleteData });
  await revokeAccess(info.permissionOrigin);
  return { deleted };
}

/**
 * Marks a platform disconnected (keeping its items) and stops any slice running for it. A no-op when
 * it is already disconnected, so it is safe to call from Diggit's own disconnect and from the
 * browser event that follows.
 */
export async function markDisconnected(platform: Platform): Promise<boolean> {
  abortRunning(platform);
  return markRowDisconnected(platform);
}

/**
 * `permissions.onRemoved`: the user revoked Reddit's site access (for example in chrome://extensions),
 * or Diggit's own disconnect gave it back. Either way the platform is marked disconnected and the
 * items stay. A stale event for access that has been granted again since is ignored.
 */
export async function handleAccessRemoved(removed: { origins?: string[] }): Promise<void> {
  for (const info of PLATFORMS) {
    if (!removed.origins?.some((origin) => origin === info.permissionOrigin)) continue;
    if (await browser.permissions.contains({ origins: [info.permissionOrigin] })) continue;
    await markDisconnected(info.id);
  }
}

async function revokeAccess(permissionOrigin: string): Promise<void> {
  // E2E builds hold localhost as a REQUIRED host permission, which `remove` rejects.
  if (import.meta.env.MODE === 'e2e') return;
  try {
    await browser.permissions.remove({ origins: [permissionOrigin] });
  } catch {
    // Already revoked (for example from chrome://extensions): nothing left to give back.
  }
}

function currentVersion(): string {
  return browser.runtime.getManifest().version;
}

/** Creates the periodic sync alarm when it is missing; called on every service worker start. */
export async function ensureAlarms(): Promise<void> {
  const existing = await browser.alarms.get(SYNC_ALARM);
  if (!existing) {
    await browser.alarms.create(SYNC_ALARM, { periodInMinutes: 30, persistAcrossSessions: true });
  }
}

let resuming: Promise<void> | null = null;

/**
 * Continues every connected platform that has an unfinished job, is not backing off and is not
 * already being worked on by this service worker instance. Single-flight, so the top-level call,
 * onStartup, onInstalled and alarms share one pass. A connected platform whose full import is done
 * and whose last sync is older than INCREMENTAL_MIN_AGE_MS gets an incremental sync (new saves only).
 */
export function resumeIfNeeded(): Promise<void> {
  resuming ??= (async () => {
    // Every platform runs on its own: a throw (reading its row, building its connector, its slice)
    // is caught here and never reaches another platform's slice (SYNC-04).
    await Promise.allSettled(
      PLATFORMS.map(async (info) => {
        try {
          await resumePlatform(info);
        } catch (error) {
          console.error('Diggit: sync resume failed', info.id, error instanceof Error ? error.name : 'unknown');
        }
      }),
    );
  })().finally(() => {
    resuming = null;
  });
  return resuming;
}

async function resumePlatform(info: PlatformInfo): Promise<void> {
  if (!info.available) return;
  const row = await getSyncState(info.id);
  const at = Date.now();
  if (!row?.connected) return;
  if (!row.job) {
    // Idle: a finished import that has gone stale starts a new (incremental) job. A capture platform
    // also checks its newest items when its first import never finished (its automatic tier is a
    // cheap first-response read). A manual-only platform (autoSync false) never starts by itself.
    const stale = at - (row.lastSyncedAt ?? 0) >= INCREMENTAL_MIN_AGE_MS;
    const staleImport = row.lastFullImport !== undefined && stale;
    const captureCheck = info.transport === 'capture' && row.lastFullImport === undefined && stale;
    // A partial import (YouTube refused loading more) never recorded a full import; the next automatic run
    // is a backfill again, which reads the first pages anew and tries each refused continuation once.
    const partialRetry = row.partialImport !== undefined && row.lastFullImport === undefined && stale;
    if (!info.autoSync || !(staleImport || captureCheck || partialRetry)) return;
  }
  // A manual-only platform (LinkedIn) never starts from the alarm. An unfinished user-started job resumes only
  // while its session tab is still open; otherwise the next Connect or Sync now starts a new walk from the top.
  if (!info.autoSync) {
    const stored = row.session;
    const alive =
      stored !== undefined &&
      (await browser.tabs.get(stored.tabId).then(
        () => true,
        () => false,
      ));
    if (!alive) return;
  }
  if (row.backoff && row.backoff.until > at) return;
  // The format changed under this extension version, the platform paused after repeated failures or
  // is waiting on a checkpoint: wait for the user (a manual sync still tries).
  if (isAutoRetryStopped(row, currentVersion())) return;
  if (hasLiveLease(row, at)) {
    await browser.alarms.create(RESUME_ALARM, { delayInMinutes: 0.5 });
    return;
  }
  await runPlatform(info.id);
}
