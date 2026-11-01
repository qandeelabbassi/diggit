import { ConnectorError, toErrorKind, type Connector, type Transport } from '@/connectors/types';
import { createRedditConnector } from '@/connectors/reddit';
import type { Platform } from '@/db/db';
import { runSlice, type SliceResult } from './engine';
import {
  PLATFORMS,
  REDDIT_API_ORIGIN,
  REDDIT_PATHS,
  REDDIT_PERMISSION_ORIGIN,
  REDDIT_TAB_FALLBACK,
  REDDIT_TRANSPORT,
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
import { createFallbackTransport } from './transport-fallback';
import { createFetchTransport } from './transport-fetch';
import { createTabTransport } from './transport-tab';

/** Storage key the e2e builds use to point the connector at the local fake Reddit server. */
export const E2E_ORIGIN_KEY = 'e2e.redditOrigin';

/** Storage key the non-production builds use to pick the transport (default `sw-fetch`). */
export const E2E_TRANSPORT_KEY = 'e2e.transport';

/** Non-production storage keys: request pacing override (ms) and a named failpoint to throw at. */
export const E2E_PACING_KEY = 'e2e.pacingMs';
export const E2E_FAILPOINT_KEY = 'e2e.failpoint';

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

async function buildConnector(platform: Platform): Promise<{ connector: Connector; origin: string }> {
  if (platform !== 'reddit') throw new Error(`No connector for ${platform}`);
  const origin = await resolveRedditOrigin();
  const transport = createRedditTransport(await resolveTransportKind(), origin);
  return { connector: createRedditConnector({ origin, transport }), origin };
}

/**
 * Connects a platform: re-checks the host permission (the message is not trusted), reads the
 * account name, stores the row with a backfill job, then starts the import without awaiting it
 * so the caller gets its reply immediately. The UI watches Dexie for progress.
 */
export async function connectPlatform(platform: Platform): Promise<{ ok: boolean }> {
  if (platform !== 'reddit') return { ok: false };
  const { connector, origin } = await buildConnector(platform);
  const granted = await browser.permissions.contains({ origins: [`${origin}/*`] });
  if (!granted) return { ok: false };

  // Already connected: keep the job, lease, account name and items; just make sure it is running.
  if ((await getSyncState(platform))?.connected) {
    await requestRun(platform);
    return { ok: true };
  }

  let account: { name: string };
  try {
    // A hung request must not leave the Connect button on "Connecting…" forever.
    account = await connector.account(AbortSignal.timeout(CONNECT_TIMEOUT_MS));
  } catch (error) {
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

  await upsertSyncState(platform, {
    // Failure markers from a failed earlier attempt (back-off, 403 counters) must not carry over.
    ...IDLE_MARKERS,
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
 * and not backing off. 'all' resolves in PLATFORMS order. The engine's lease still guards against
 * a racing second start.
 */
export async function requestRun(target: Platform | 'all'): Promise<Platform[]> {
  const wanted = PLATFORMS.filter((info) => info.available && (target === 'all' || info.id === target));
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
  const { connector } = await buildConnector(platform);
  const pacing = await resolvePacing();
  const failpoint = await resolveFailpoint();
  // Armed BEFORE the slice: if Chrome kills the service worker mid-slice, nothing after this line
  // runs, and without a pending alarm the job would wait for the 30-minute sync alarm.
  await browser.alarms.create(RESUME_ALARM, { delayInMinutes: SLICE_SAFETY_ALARM_MIN });
  const result = await runSlice({
    connector,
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
    ...(opts.budgetMs !== undefined ? { budgetMs: opts.budgetMs } : {}),
    ...(pacing ? { pacing } : {}),
    ...(failpoint ? { failpoint } : {}),
  }).catch((error: unknown): SliceResult => ({ status: 'error', error }));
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
}

/**
 * Disconnects a platform. The running slice is aborted first, then ONE Dexie transaction clears the
 * job, lease and back-off (and, with `deleteData`, deletes the platform's real items), and last the
 * optional host permission is given back. Nothing is ever sent to the platform. A permission that
 * is already gone, or one `remove` refuses, does not fail the disconnect.
 */
export async function disconnect(platform: Platform, deleteData: boolean): Promise<{ deleted: number }> {
  if (platform !== 'reddit') throw new Error(`No connector for ${platform}`);
  (await resolveFailpoint())?.('disconnect');
  abortRunning(platform);
  const { deleted } = await disconnectPlatform(platform, { deleteData });
  await revokeAccess();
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
  if (!removed.origins?.some((origin) => origin === REDDIT_PERMISSION_ORIGIN)) return;
  if (await browser.permissions.contains({ origins: [REDDIT_PERMISSION_ORIGIN] })) return;
  await markDisconnected('reddit');
}

async function revokeAccess(): Promise<void> {
  // E2E builds hold localhost as a REQUIRED host permission, which `remove` rejects.
  if (import.meta.env.MODE === 'e2e') return;
  try {
    await browser.permissions.remove({ origins: [REDDIT_PERMISSION_ORIGIN] });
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
    for (const info of PLATFORMS) {
      if (!info.available) continue;
      const row = await getSyncState(info.id);
      const at = Date.now();
      if (!row?.connected) continue;
      // Idle: only a finished import that has gone stale starts a new (incremental) job.
      if (!row.job && !(row.lastFullImport && at - (row.lastSyncedAt ?? 0) >= INCREMENTAL_MIN_AGE_MS)) continue;
      if (row.backoff && row.backoff.until > at) continue;
      // The format changed under this extension version: wait for an update (a manual sync still tries).
      if (isAutoRetryStopped(row, currentVersion())) continue;
      if (hasLiveLease(row, at)) {
        await browser.alarms.create(RESUME_ALARM, { delayInMinutes: 0.5 });
        continue;
      }
      await runPlatform(info.id);
    }
  })().finally(() => {
    resuming = null;
  });
  return resuming;
}
