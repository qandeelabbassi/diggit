import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { db } from '@/db/db';
import { acquireCaptureLock, releaseCaptureLock } from '@/sync/capture-session';
import { chooseCaptureMode, runPlatform, takeCaptureLock, CaptureLockBusy } from '@/sync/runtime';
import { getSyncState, upsertSyncState } from '@/sync/store';

const FAILURE_PAUSE_AT = 3;

let windowsCreate: ReturnType<typeof vi.fn>;
let tabsCreate: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  await db.open();
  await db.items.clear();
  await db.meta.clear();
  await db.syncState.clear();
  releaseCaptureLock('x');
  releaseCaptureLock('linkedin');
  vi.spyOn(browser.alarms, 'create').mockImplementation((async () => undefined) as never);
  vi.spyOn(browser.alarms, 'clear').mockImplementation((async () => true) as never);
  vi.spyOn(browser.runtime, 'getManifest').mockImplementation((() => ({ version: '1.0.0' })) as never);
  // Any attempt to open a capture tab or window is recorded and refused, so a run that gets past the lock ends fast.
  windowsCreate = vi.fn(async () => {
    throw new Error('refused-by-test');
  });
  tabsCreate = vi.fn(async () => {
    throw new Error('refused-by-test');
  });
  (browser as unknown as { windows: { create: unknown } }).windows = { create: windowsCreate };
  (browser as unknown as { scripting: unknown }).scripting = {
    getRegisteredContentScripts: async () => [],
    registerContentScripts: async () => undefined,
    unregisterContentScripts: async () => undefined,
    executeScript: async () => [],
  };
  vi.spyOn(browser.tabs, 'create').mockImplementation(tabsCreate as never);
  vi.spyOn(browser.permissions, 'contains').mockImplementation((async () => true) as never);
  await upsertSyncState('x', {
    connected: true,
    accountName: 'X account',
    firstImportDone: false,
    skipped: 0,
    job: { id: 'job-1', mode: 'backfill', cursor: null, pageIndex: 0, itemsSeen: 0, startedAt: 1 },
  });
});

afterEach(() => {
  releaseCaptureLock('x');
  releaseCaptureLock('linkedin');
  vi.restoreAllMocks();
});

describe('capture lock contention in the runtime', () => {
  it('lock contention consumes no strike', async () => {
    expect(acquireCaptureLock('linkedin')).toBe(true);
    for (let run = 0; run < FAILURE_PAUSE_AT; run += 1) {
      const result = await runPlatform('x');
      // Skipped quietly: no error is returned either.
      expect(result.status).not.toBe('error');
    }
    const row = await getSyncState('x');
    expect(row?.consecutiveFailures ?? 0).toBe(0);
    expect(row?.error).toBeUndefined();
    expect(row?.backoff).toBeUndefined();
    expect(row?.lease).toBeUndefined();
    expect(row?.connected).toBe(true);
    // The job is untouched, so the next free run continues it.
    expect(row?.job?.id).toBe('job-1');
  });

  it('a held lock never produces a ConnectorError', async () => {
    expect(acquireCaptureLock('linkedin')).toBe(true);
    await expect(takeCaptureLock('x', { userInitiated: false })).rejects.toBeInstanceOf(CaptureLockBusy);
    const result = await runPlatform('x');
    expect(result.error).toBeUndefined();
  });

  it('automatic run never opens a window', async () => {
    // Free lock, no stored session, first import not finished: the run is first-response, so it opens a tab, never a window.
    await runPlatform('x').catch(() => undefined);
    expect(windowsCreate).not.toHaveBeenCalled();
    expect(tabsCreate).toHaveBeenCalled();
  });

  it('a user-started run waits for the lock and then runs', async () => {
    expect(acquireCaptureLock('linkedin')).toBe(true);
    setTimeout(() => releaseCaptureLock('linkedin'), 30);
    await takeCaptureLock('x', { userInitiated: true, budgetMs: 5000, pollMs: 10 });
    // It now holds the lock itself.
    expect(acquireCaptureLock('linkedin')).toBe(false);
  });

  it('a user-started run gives up when the lock stays busy for the whole budget', async () => {
    expect(acquireCaptureLock('linkedin')).toBe(true);
    await expect(takeCaptureLock('x', { userInitiated: true, budgetMs: 40, pollMs: 10 })).rejects.toBeInstanceOf(CaptureLockBusy);
  });

  it('after release, a user-started run proceeds into a visible window', async () => {
    expect(acquireCaptureLock('linkedin')).toBe(true);
    releaseCaptureLock('linkedin');
    await runPlatform('x', { userInitiated: true }).catch(() => undefined);
    expect(windowsCreate).toHaveBeenCalled();
    expect(windowsCreate.mock.calls[0]?.[0]).toMatchObject({ focused: false });
  });
});

describe('the capture tier of a run (04-UI-SPEC open item 4)', () => {
  it('an automatic run with firstImportDone false and no live session picks first-response', async () => {
    expect((await getSyncState('x'))?.firstImportDone).toBe(false);
    expect(await chooseCaptureMode('x', false)).toBe('first-response');
  });

  it('an automatic run with a live user-started visible-window session picks visible-window', async () => {
    await upsertSyncState('x', { session: { tabId: 77, epoch: 1, startedAt: 1, mode: 'visible-window' } });
    vi.spyOn(browser.tabs, 'get').mockImplementation((async (id: number) => ({ id })) as never);
    expect(await chooseCaptureMode('x', false)).toBe('visible-window');
  });

  it('an automatic run whose visible window is gone falls back to first-response', async () => {
    await upsertSyncState('x', { session: { tabId: 77, epoch: 1, startedAt: 1, mode: 'visible-window' } });
    vi.spyOn(browser.tabs, 'get').mockImplementation((async () => {
      throw new Error('No tab with id: 77');
    }) as never);
    expect(await chooseCaptureMode('x', false)).toBe('first-response');
  });

  it('a user-initiated run picks visible-window', async () => {
    expect(await chooseCaptureMode('x', true)).toBe('visible-window');
  });
});
