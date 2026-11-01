import { ConnectorError, type Connector } from '@/connectors/types';
import { createRedditConnector } from '@/connectors/reddit';
import type { Platform } from '@/db/db';
import { runSlice } from './engine';
import { REDDIT_API_ORIGIN, REDDIT_PATHS } from './registry';
import { upsertSyncState } from './store';
import { createFetchTransport } from './transport-fetch';

/** Storage key the e2e builds use to point the connector at the local fake Reddit server. */
export const E2E_ORIGIN_KEY = 'e2e.redditOrigin';

/**
 * Production always talks to reddit.com. Other modes may override the origin through
 * `browser.storage.local`, which survives service worker restarts.
 */
export async function resolveRedditOrigin(): Promise<string> {
  if (import.meta.env.MODE === 'production') return REDDIT_API_ORIGIN;
  const stored = (await browser.storage.local.get(E2E_ORIGIN_KEY))[E2E_ORIGIN_KEY];
  return typeof stored === 'string' && stored !== '' ? stored : REDDIT_API_ORIGIN;
}

async function buildConnector(platform: Platform): Promise<{ connector: Connector; origin: string }> {
  if (platform !== 'reddit') throw new Error(`No connector for ${platform}`);
  const origin = await resolveRedditOrigin();
  const transport = createFetchTransport({ origin, paths: REDDIT_PATHS });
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
