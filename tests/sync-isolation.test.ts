import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { ConnectorError, type Connector, type Page } from '@/connectors/types';
import { db, type Platform } from '@/db/db';
import { PLATFORMS } from '@/sync/registry';
import {
  connectorFactories,
  E2E_ORIGIN_KEY,
  e2eOriginKey,
  handleAccessRemoved,
  requestRun,
  resolveOrigin,
  resumeIfNeeded,
  runPlatform,
} from '@/sync/runtime';
import {
  commitPage,
  FAILURE_PAUSE_AT,
  getSyncState,
  isAutoRetryStopped,
  recordError,
  upsertSyncState,
  type SyncJob,
} from '@/sync/store';

/**
 * SYNC-04: one platform's failure must not stop, pause or slow another. The factories are stubs set on
 * `connectorFactories`, so no request ever leaves the test.
 */

const ORIGIN = 'https://example.invalid';
const VERSION = '1.0.0';

function page(platform: Platform, n: number): Page {
  return {
    items: [
      {
        id: `${platform}:${n}`,
        platform,
        kind: 'post',
        text: `saved text ${n}`,
        url: `${ORIGIN}/${platform}/${n}`,
        dateKind: 'saved',
        sortDate: 1_700_000_000_000 + n,
        nsfw: false,
      },
    ],
    next: null,
    childCount: 1,
    skipped: 0,
  };
}

type Step = 'ok' | ConnectorError | Error;

/** A connector whose getPage follows `steps` in order (the last step repeats). */
function scripted(platform: Platform, steps: Step[], calls: { getPage: number } = { getPage: 0 }): Connector {
  return {
    platform,
    account: async () => ({ name: 'acct' }),
    getPage: async () => {
      const step = steps[Math.min(calls.getPage, steps.length - 1)]!;
      calls.getPage += 1;
      if (step === 'ok') return page(platform, calls.getPage);
      throw step;
    },
  };
}

function install(platform: Platform, steps: Step[]): { factory: number; getPage: number } {
  const counts = { factory: 0, getPage: 0 };
  connectorFactories[platform] = async () => {
    counts.factory += 1;
    return { connector: scripted(platform, steps, counts), origin: ORIGIN };
  };
  return counts;
}

const backfillJob = (): SyncJob => ({
  id: crypto.randomUUID(),
  mode: 'backfill',
  cursor: null,
  pageIndex: 0,
  itemsSeen: 0,
  startedAt: 1,
});

async function seed(platform: Platform, patch: Parameters<typeof upsertSyncState>[1] = {}): Promise<void> {
  await upsertSyncState(platform, { connected: true, job: backfillJob(), ...patch });
}

const failure = (kind: ConnectorError['kind']) => new ConnectorError(kind, `stub ${kind}`);

const errorOpts = { userInitiated: false, version: VERSION, now: 1_000, random: () => 0.5 };

const originalFactories = { ...connectorFactories };
const originalAvailable = PLATFORMS.map((info) => info.available);

function makeAvailable(...platforms: Platform[]): void {
  for (const info of PLATFORMS) if (platforms.includes(info.id)) info.available = true;
}

/** Waits until the platform's walk finished (its job closed) after a background start. */
async function settled(platform: Platform): Promise<void> {
  await vi.waitFor(async () => {
    const row = await getSyncState(platform);
    expect(row?.job).toBeUndefined();
    expect(row?.lease).toBeUndefined();
  });
}

beforeEach(async () => {
  await db.open();
  await db.items.clear();
  await db.meta.clear();
  await db.syncState.clear();
  await browser.storage.local.set({ 'e2e.pacingMs': 0 });
  vi.spyOn(browser.alarms, 'create').mockImplementation((async () => undefined) as never);
  vi.spyOn(browser.alarms, 'clear').mockImplementation((async () => true) as never);
  vi.spyOn(browser.runtime, 'getManifest').mockImplementation((() => ({ version: VERSION })) as never);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('no network in this test')));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const key of Object.keys(connectorFactories) as Platform[]) delete connectorFactories[key];
  Object.assign(connectorFactories, originalFactories);
  PLATFORMS.forEach((info, i) => {
    info.available = originalAvailable[i]!;
  });
});

describe('failure isolation across platforms', () => {
  it('reddit completes its slice although youtube throws mid-slice', async () => {
    makeAvailable('youtube');
    install('reddit', ['ok']);
    install('youtube', [failure('auth_required')]);
    await seed('reddit');
    await seed('youtube');

    await resumeIfNeeded();

    expect(await db.items.where('platform').equals('reddit').count()).toBe(1);
    expect((await getSyncState('reddit'))?.job).toBeUndefined();
    expect((await getSyncState('reddit'))?.error).toBeUndefined();
    expect((await getSyncState('youtube'))?.error?.kind).toBe('auth_required');
  });

  it('reddit completes its slice although youtube factory throws before the engine starts', async () => {
    makeAvailable('youtube');
    install('reddit', ['ok']);
    connectorFactories.youtube = async () => {
      throw new Error('factory boom');
    };
    await seed('reddit');
    await seed('youtube');

    await resumeIfNeeded();

    expect(await db.items.where('platform').equals('reddit').count()).toBe(1);
    expect((await getSyncState('reddit'))?.job).toBeUndefined();
    expect((await getSyncState('youtube'))?.error?.kind).toBe('unknown');
    expect((await getSyncState('youtube'))?.lease).toBeUndefined();
  });

  it('a platform with no registered factory reports "No connector for x" without affecting the others', async () => {
    makeAvailable('x');
    install('reddit', ['ok']);
    delete connectorFactories.x;
    await seed('reddit');
    await seed('x');

    const result = await runPlatform('x');
    expect(result.status).toBe('error');
    expect((result.error as Error).message).toBe('No connector for x');

    await resumeIfNeeded();
    expect((await getSyncState('reddit'))?.job).toBeUndefined();
    expect(await db.items.where('platform').equals('reddit').count()).toBe(1);
  });
});

describe('the 3-strike pause', () => {
  it.each(['auth_required', 'schema_changed', 'unknown', 'platform_blocked'] as const)(
    'three automatic %s failures stop automatic retries of that platform only',
    async (kind) => {
      await seed('youtube');
      await seed('reddit');
      for (let i = 0; i < FAILURE_PAUSE_AT; i += 1) {
        // A new version each time, so a repeated schema_changed under one version (one event) is not the case here.
        await recordError('youtube', kind, { ...errorOpts, version: `1.0.${i}`, now: 1_000 + i });
      }
      const row = (await getSyncState('youtube'))!;
      expect(row.consecutiveFailures).toBe(FAILURE_PAUSE_AT);
      // A version that was never pinned, so only the counter can be the reason.
      expect(isAutoRetryStopped(row, '0.0.0')).toBe(true);
      expect(isAutoRetryStopped((await getSyncState('reddit'))!, '0.0.0')).toBe(false);
    },
  );

  it('two counted failures do not pause yet', async () => {
    await seed('youtube');
    await recordError('youtube', 'auth_required', errorOpts);
    await recordError('youtube', 'auth_required', errorOpts);
    expect(isAutoRetryStopped((await getSyncState('youtube'))!, '0.0.0')).toBe(false);
  });

  it('the fourth automatic pass skips a paused platform and leaves reddit running', async () => {
    makeAvailable('youtube');
    const reddit = install('reddit', ['ok']);
    const youtube = install('youtube', [failure('auth_required')]);
    await seed('youtube');
    for (let i = 0; i < FAILURE_PAUSE_AT; i += 1) await resumeIfNeeded();
    expect(youtube.factory).toBe(FAILURE_PAUSE_AT);
    expect(isAutoRetryStopped((await getSyncState('youtube'))!, '0.0.0')).toBe(true);

    await seed('reddit');
    await resumeIfNeeded();
    expect(youtube.factory).toBe(FAILURE_PAUSE_AT);
    expect(reddit.factory).toBe(1);
    expect((await getSyncState('reddit'))?.job).toBeUndefined();
  });

  it.each(['network', 'rate_limited'] as const)('%s failures never count toward the pause', async (kind) => {
    await seed('youtube');
    for (let i = 0; i < FAILURE_PAUSE_AT; i += 1) {
      await recordError('youtube', kind, { ...errorOpts, now: 1_000 + i });
    }
    const row = (await getSyncState('youtube'))!;
    expect(row.consecutiveFailures ?? 0).toBe(0);
    expect(isAutoRetryStopped(row, '0.0.0')).toBe(false);
  });

  it('a user-initiated failing run restarts the count at 1, and a committed page clears it', async () => {
    await seed('youtube', { consecutiveFailures: 2 });
    await recordError('youtube', 'auth_required', { ...errorOpts, userInitiated: true });
    expect((await getSyncState('youtube'))?.consecutiveFailures).toBe(1);

    const job = (await getSyncState('youtube'))!.job!;
    await commitPage('youtube', page('youtube', 1), job);
    expect((await getSyncState('youtube'))?.consecutiveFailures).toBeUndefined();
  });

  it('fail, fail, success, fail leaves the platform syncing (only consecutive failures count)', async () => {
    makeAvailable('youtube');
    install('youtube', [failure('auth_required'), failure('auth_required'), 'ok', failure('auth_required')]);
    await seed('youtube');
    await runPlatform('youtube');
    await runPlatform('youtube');
    await runPlatform('youtube');
    expect((await getSyncState('youtube'))?.consecutiveFailures).toBeUndefined();
    await runPlatform('youtube');
    const row = (await getSyncState('youtube'))!;
    expect(row.consecutiveFailures).toBe(1);
    expect(isAutoRetryStopped(row, '0.0.0')).toBe(false);
  });
});

describe('Sync all and the capture rules', () => {
  it('Sync all skips autoSync false platforms', async () => {
    makeAvailable('linkedin');
    install('reddit', ['ok']);
    const linkedin = install('linkedin', ['ok']);
    await seed('reddit');
    await seed('linkedin');

    expect(await requestRun('all')).toEqual(['reddit']);
    await settled('reddit');
    expect(linkedin.factory).toBe(0);
    expect((await getSyncState('linkedin'))?.job).toBeDefined();

    expect(await requestRun('linkedin')).toEqual(['linkedin']);
    await settled('linkedin');
    expect(linkedin.factory).toBe(1);
  });

  it('checkpoint platform_blocked is never retried automatically', async () => {
    makeAvailable('x');
    const x = install('x', [failure('platform_blocked')]);
    await seed('x');

    await runPlatform('x');
    const blocked = (await getSyncState('x'))!;
    expect(blocked.error?.kind).toBe('platform_blocked');
    expect(blocked.error?.retryAt).toBeUndefined();
    expect(blocked.backoff).toBeUndefined();
    expect(isAutoRetryStopped(blocked, '0.0.0')).toBe(true);

    const before = x.factory;
    await resumeIfNeeded();
    expect(x.factory).toBe(before);

    // A person starting a run still runs, and its committed page clears the error.
    connectorFactories.x = async () => ({ connector: scripted('x', ['ok']), origin: ORIGIN });
    expect(await requestRun('x')).toEqual(['x']);
    await settled('x');
    expect((await getSyncState('x'))?.error).toBeUndefined();
    expect(await db.items.where('platform').equals('x').count()).toBe(1);
  });

  it("a platform_blocked escalated from reddit's 403s keeps its back-off", async () => {
    await seed('reddit', { consecutive403: 2, consecutive403UserRuns: 1 });
    const row = await recordError('reddit', 'auth_required', { ...errorOpts, status: 403, userInitiated: true });
    expect(row?.error?.kind).toBe('platform_blocked');
    expect(row?.error?.retryAt).toBeGreaterThan(errorOpts.now);
    expect(row?.backoff).toBeDefined();
    expect(isAutoRetryStopped(row!, '0.0.0')).toBe(false);
  });

  it('an idle capture platform with a stale or missing lastSyncedAt gets an automatic run; reddit and youtube keep the old rule', async () => {
    makeAvailable('x', 'youtube');
    const x = install('x', ['ok']);
    const youtube = install('youtube', ['ok']);
    const reddit = install('reddit', ['ok']);
    await seed('x', { job: undefined });
    await seed('youtube', { job: undefined });
    await seed('reddit', { job: undefined });

    await resumeIfNeeded();

    expect(x.factory).toBe(1);
    expect(youtube.factory).toBe(0);
    expect(reddit.factory).toBe(0);
  });

  it('a capture platform that synced recently is left alone', async () => {
    makeAvailable('x');
    const x = install('x', ['ok']);
    await seed('x', { job: undefined, lastSyncedAt: Date.now() });
    await resumeIfNeeded();
    expect(x.factory).toBe(0);
  });
});

describe('per-platform access and origins', () => {
  it('losing youtube.com access marks only youtube disconnected', async () => {
    await seed('reddit');
    await seed('youtube');
    vi.spyOn(browser.permissions, 'contains').mockImplementation((async () => false) as never);
    await handleAccessRemoved({ origins: ['https://www.youtube.com/*'] });
    expect((await getSyncState('youtube'))?.connected).toBe(false);
    expect((await getSyncState('reddit'))?.connected).toBe(true);
  });

  it('e2eOriginKey keeps Reddit\'s key and gives each other platform its own', () => {
    expect(e2eOriginKey('reddit')).toBe(E2E_ORIGIN_KEY);
    expect(new Set([e2eOriginKey('x'), e2eOriginKey('youtube'), e2eOriginKey('linkedin'), E2E_ORIGIN_KEY]).size).toBe(4);
  });

  it('resolveOrigin reads the platform\'s own override in test builds and falls back to its descriptor origin', async () => {
    expect(await resolveOrigin('youtube')).toBe('https://www.youtube.com');
    await browser.storage.local.set({ [e2eOriginKey('youtube')]: 'http://localhost:9999' });
    expect(await resolveOrigin('youtube')).toBe('http://localhost:9999');
    expect(await resolveOrigin('x')).toBe('https://x.com');
    await browser.storage.local.remove(e2eOriginKey('youtube'));
  });
});
