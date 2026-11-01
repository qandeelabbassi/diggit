import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { db } from '@/db/db';
import { connectPlatform } from '@/sync/runtime';
import { getSyncState, upsertSyncState } from '@/sync/store';

const ME = readFileSync(new URL('./fixtures/reddit/me.json', import.meta.url), 'utf8');
const JSON_HEADERS = { 'content-type': 'application/json' };

beforeEach(async () => {
  await db.open();
  await db.items.clear();
  await db.meta.clear();
  await db.syncState.clear();
  vi.spyOn(browser.permissions, 'contains').mockImplementation((async () => true) as never);
  vi.spyOn(browser.runtime, 'getManifest').mockImplementation((() => ({ version: '1.0.0' })) as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('connectPlatform (WR-06)', () => {
  it('a network failure during connect is recorded as network, not unknown, and nothing is connected', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    expect(await connectPlatform('reddit')).toEqual({ ok: false });
    const row = (await getSyncState('reddit'))!;
    expect(row.connected).toBe(false);
    expect(row.error?.kind).toBe('network');
    expect(row.backoff?.attempts).toBe(1);
  });

  it('a successful connect clears failure markers left by an earlier failed attempt', async () => {
    await upsertSyncState('reddit', {
      error: { kind: 'platform_blocked', at: 1 },
      backoff: { attempts: 3, until: Date.now() + 3_600_000 },
      consecutive403: 2,
      consecutive403UserRuns: 2,
      consecutiveUnknown: 2,
      failedVersion: '0.0.1',
    });
    // The account lookup answers; the background import that follows never gets a response.
    const fetchStub = vi
      .fn()
      .mockResolvedValueOnce(new Response(ME, { status: 200, headers: JSON_HEADERS }))
      .mockReturnValue(new Promise(() => undefined));
    vi.stubGlobal('fetch', fetchStub);

    expect(await connectPlatform('reddit')).toEqual({ ok: true });
    const row = (await getSyncState('reddit'))!;
    expect(row.connected).toBe(true);
    expect(row.error).toBeUndefined();
    expect(row.backoff).toBeUndefined();
    expect(row.consecutive403).toBeUndefined();
    expect(row.consecutive403UserRuns).toBeUndefined();
    expect(row.consecutiveUnknown).toBeUndefined();
    expect(row.failedVersion).toBeUndefined();
  });
});
