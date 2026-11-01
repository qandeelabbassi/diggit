import { ConnectorError, type Connector, type Transport } from '@/connectors/types';
import { createRedditConnector } from '@/connectors/reddit';
import type { Platform } from '@/db/db';
import { runSlice } from './engine';
import { REDDIT_API_ORIGIN, REDDIT_PATHS, REDDIT_TAB_FALLBACK, REDDIT_TRANSPORT } from './registry';
import { upsertSyncState } from './store';
import { createFallbackTransport } from './transport-fallback';
import { createFetchTransport } from './transport-fetch';
import { createTabTransport } from './transport-tab';

/** Storage key the e2e builds use to point the connector at the local fake Reddit server. */
export const E2E_ORIGIN_KEY = 'e2e.redditOrigin';

/** Storage key the non-production builds use to pick the transport (default `sw-fetch`). */
export const E2E_TRANSPORT_KEY = 'e2e.transport';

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

  const controller = new AbortController();
  let account: { name: string };
  try {
    account = await connector.account(controller.signal);
  } catch (error) {
    await recordError(platform, error);
    return { ok: false };
  }

  await upsertSyncState(platform, {
    connected: true,
    accountName: account.name,
    firstImportDone: false,
    skipped: 0,
    error: undefined,
    job: { id: crypto.randomUUID(), mode: 'backfill', cursor: null, pageIndex: 0, itemsSeen: 0, startedAt: Date.now() },
  });

  void runSlice({ connector, platform, now: Date.now, signal: controller.signal }).catch((error: unknown) =>
    recordError(platform, error),
  );
  return { ok: true };
}

async function recordError(platform: Platform, error: unknown): Promise<void> {
  const kind = error instanceof ConnectorError ? error.kind : 'unknown';
  await upsertSyncState(platform, { error: { kind, at: Date.now() } });
}
