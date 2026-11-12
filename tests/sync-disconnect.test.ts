import { beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { db, type Platform } from '@/db/db';
import { REDDIT_PERMISSION_ORIGIN } from '@/sync/registry';
import { disconnect, handleAccessRemoved } from '@/sync/runtime';
import { getSyncState, upsertSyncState } from '@/sync/store';

beforeEach(async () => {
  vi.restoreAllMocks();
  await db.open();
  await db.items.clear();
  await db.meta.clear();
  await db.syncState.clear();
  await upsertSyncState('reddit', { connected: true, accountName: 'someone', firstImportDone: true });
  await db.items.put({
    id: 'reddit:a',
    platform: 'reddit',
    author: 'a',
    text: 't',
    url: 'https://example.invalid',
    dateKind: 'saved',
    sortDate: 1,
    isDemo: 0,
  });
});

function stubRemove(outcome: 'false' | 'reject' | 'true') {
  const remove = vi.fn(async () => {
    if (outcome === 'reject') throw new Error('You cannot remove permissions that are not set');
    return outcome === 'true';
  });
  vi.spyOn(browser.permissions, 'remove').mockImplementation(remove as never);
  return remove;
}

function stubContains(held: boolean) {
  vi.spyOn(browser.permissions, 'contains').mockImplementation((async () => held) as never);
}

describe('disconnect (CONN-01)', () => {
  it('gives back the reddit site access and deletes the real items on request', async () => {
    const remove = stubRemove('true');
    expect(await disconnect('reddit', true)).toEqual({ deleted: 1 });
    expect(remove).toHaveBeenCalledWith({ origins: [REDDIT_PERMISSION_ORIGIN] });
    expect((await getSyncState('reddit'))?.connected).toBe(false);
    expect(await db.items.count()).toBe(0);
  });

  it.each(['false', 'reject'] as const)('still succeeds when permissions.remove %s', async (outcome) => {
    stubRemove(outcome);
    expect(await disconnect('reddit', false)).toEqual({ deleted: 0 });
    expect((await getSyncState('reddit'))?.connected).toBe(false);
    expect(await db.items.count()).toBe(1);
  });

  it('refuses a platform that has no connector', async () => {
    stubRemove('true');
    await expect(disconnect('nope' as Platform, true)).rejects.toThrow('No connector for nope');
    expect(await db.items.count()).toBe(1);
  });
});

describe('permissions.onRemoved', () => {
  it('marks reddit disconnected and keeps its items when the site access is revoked', async () => {
    stubContains(false);
    await handleAccessRemoved({ origins: [REDDIT_PERMISSION_ORIGIN] });
    expect((await getSyncState('reddit'))?.connected).toBe(false);
    expect(await db.items.count()).toBe(1);
  });

  it('ignores a removal of other origins', async () => {
    stubContains(false);
    await handleAccessRemoved({ origins: ['https://example.com/*'] });
    await handleAccessRemoved({});
    expect((await getSyncState('reddit'))?.connected).toBe(true);
  });

  it('ignores a stale event when the access has been granted again since', async () => {
    stubContains(true);
    await handleAccessRemoved({ origins: [REDDIT_PERMISSION_ORIGIN] });
    expect((await getSyncState('reddit'))?.connected).toBe(true);
  });
});
