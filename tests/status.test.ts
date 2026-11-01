import { describe, expect, it } from 'vitest';
import type { SyncStateRow } from '@/db/db';
import { deriveStatus, type StatusContext } from '@/sync/status';

const NOW = new Date(2026, 10, 1, 12, 0, 0).getTime();
const MIN = 60_000;

const ctx = (over: Partial<StatusContext> = {}): StatusContext => ({
  now: NOW,
  count: 0,
  connecting: false,
  declined: false,
  ...over,
});

function row(over: Partial<SyncStateRow> = {}): SyncStateRow {
  return {
    platform: 'reddit',
    connected: true,
    accountName: 'diggit_tester',
    firstImportDone: true,
    skipped: 0,
    lastSyncedAt: NOW - 5 * MIN,
    ...over,
  };
}

const job = {
  id: 'job-1',
  mode: 'backfill' as const,
  cursor: null,
  pageIndex: 0,
  itemsSeen: 0,
  startedAt: NOW - MIN,
};

describe('deriveStatus: not connected', () => {
  it('says Not connected with the permission note and a single primary Connect', () => {
    const s = deriveStatus(undefined, ctx());
    expect(s.kind).toBe('not_connected');
    expect(s.sentence).toBe('Not connected');
    expect(s.finePrint).toBe(
      'Diggit will ask Chrome for access to reddit.com. It only reads your saved posts and comments, using the Reddit login you already have.',
    );
    expect(s.actions).toEqual(['connect']);
    expect(s.primary).toBe('connect');
    expect(s.connectLabel).toBe('Connect Reddit');
    expect(s.connectDisabled).toBe(false);
    expect(s.attention).toBe(false);
    expect(s.syncing).toBe(false);
  });

  it('treats a disconnected row the same as no row, with no account', () => {
    const s = deriveStatus(row({ connected: false }), ctx());
    expect(s.sentence).toBe('Not connected');
    expect(s.account).toBeUndefined();
  });
});

describe('deriveStatus: connecting', () => {
  it('waits for Chrome with a disabled Connecting… button', () => {
    const s = deriveStatus(undefined, ctx({ connecting: true }));
    expect(s.kind).toBe('connecting');
    expect(s.sentence).toBe('Waiting for Chrome…');
    expect(s.finePrint).toBeUndefined();
    expect(s.connectLabel).toBe('Connecting…');
    expect(s.connectDisabled).toBe(true);
    expect(s.primary).toBeUndefined();
    expect(s.account).toBeUndefined();
  });

  it('wins over a stale declined flag', () => {
    expect(deriveStatus(undefined, ctx({ connecting: true, declined: true })).kind).toBe('connecting');
  });
});

describe('deriveStatus: declined', () => {
  it('explains nothing was connected and keeps a primary Connect', () => {
    const s = deriveStatus(undefined, ctx({ declined: true }));
    expect(s.kind).toBe('declined');
    expect(s.sentence).toBe('Diggit needs access to reddit.com to read your saves. Nothing was connected.');
    expect(s.finePrint).toBeUndefined();
    expect(s.actions).toEqual(['connect']);
    expect(s.primary).toBe('connect');
    expect(s.attention).toBe(false);
  });
});

describe('deriveStatus: syncing', () => {
  const firstImport = 'The first import can take a few minutes. You can keep searching while it runs.';

  it('shows plain Syncing… with the first-import note at 0 items', () => {
    const s = deriveStatus(row({ job, firstImportDone: false, lastSyncedAt: undefined }), ctx({ count: 0 }));
    expect(s.kind).toBe('syncing');
    expect(s.syncing).toBe(true);
    expect(s.sentence).toBe('Syncing…');
    expect(s.finePrint).toBe(firstImport);
    expect(s.actions).toEqual(['syncNow', 'disconnect']);
    expect(s.syncNowDisabled).toBe(true);
    expect(s.syncNowLabel).toBe('Syncing…');
    expect(s.primary).toBeUndefined();
  });

  it('uses the singular for 1 item', () => {
    const s = deriveStatus(row({ job, firstImportDone: false }), ctx({ count: 1 }));
    expect(s.sentence).toBe('Syncing… 1 item');
  });

  it('formats larger counts with thousands separators', () => {
    expect(deriveStatus(row({ job, firstImportDone: false }), ctx({ count: 412 })).sentence).toBe(
      'Syncing… 412 items',
    );
    expect(deriveStatus(row({ job, firstImportDone: false }), ctx({ count: 1000 })).sentence).toBe(
      'Syncing… 1,000 items',
    );
  });

  it('drops the first-import note once the first import is done', () => {
    const s = deriveStatus(row({ job, firstImportDone: true }), ctx({ count: 5 }));
    expect(s.sentence).toBe('Syncing… 5 items');
    expect(s.finePrint).toBeUndefined();
  });

  it('is syncing while a lease is live, even without a job', () => {
    const lease = { holder: 'a', swId: 'sw', expiresAt: NOW + MIN };
    expect(deriveStatus(row({ lease }), ctx({ count: 3 })).syncing).toBe(true);
  });

  it('ignores an expired lease', () => {
    const lease = { holder: 'a', swId: 'sw', expiresAt: NOW - 1 };
    const s = deriveStatus(row({ lease }), ctx({ count: 3 }));
    expect(s.syncing).toBe(false);
    expect(s.kind).toBe('synced');
  });

  it('does not count a job as syncing while a back-off lies in the future', () => {
    const s = deriveStatus(row({ job, backoff: { attempts: 1, until: NOW + MIN } }), ctx({ count: 3 }));
    expect(s.syncing).toBe(false);
  });

  it('shows the account while connected', () => {
    expect(deriveStatus(row({ job }), ctx()).account).toBe('u/diggit_tester');
  });

  it('reads as syncing for a connected row that has never synced', () => {
    const s = deriveStatus(row({ lastSyncedAt: undefined, firstImportDone: false }), ctx());
    expect(s.kind).toBe('syncing');
  });
});

describe('deriveStatus: synced', () => {
  it('words the last sync and the live count', () => {
    const s = deriveStatus(row(), ctx({ count: 412 }));
    expect(s.kind).toBe('synced');
    expect(s.sentence).toBe('Synced 5 min ago · 412 items');
    expect(s.finePrint).toBeUndefined();
    expect(s.actions).toEqual(['syncNow', 'disconnect']);
    expect(s.primary).toBeUndefined();
    expect(s.syncNowDisabled).toBe(false);
    expect(s.syncNowLabel).toBe('Sync now');
    expect(s.attention).toBe(false);
  });

  it('says just now, and 0 items is still a count', () => {
    expect(deriveStatus(row({ lastSyncedAt: NOW - 10_000 }), ctx({ count: 0 })).sentence).toBe(
      'Synced just now · 0 items',
    );
  });

  it('uses the singular for 1 item and separators above 999', () => {
    expect(deriveStatus(row(), ctx({ count: 1 })).sentence).toBe('Synced 5 min ago · 1 item');
    expect(deriveStatus(row(), ctx({ count: 1000 })).sentence).toBe('Synced 5 min ago · 1,000 items');
  });

  it('adds the 1,000-save cap note when the last full import hit the cap', () => {
    const s = deriveStatus(row({ lastFullImport: { at: NOW - MIN, outcome: 'hitCap' } }), ctx({ count: 1000 }));
    expect(s.finePrint).toBe(
      'Reddit only lists your most recent 1,000 saves. Diggit keeps everything it has seen, even after Reddit stops listing it.',
    );
  });

  it('has no cap note when the last full import reached the end', () => {
    const s = deriveStatus(row({ lastFullImport: { at: NOW - MIN, outcome: 'reachedEnd' } }), ctx({ count: 40 }));
    expect(s.finePrint).toBeUndefined();
  });
});

describe('deriveStatus: account line', () => {
  it('is u/{accountName} when connected with a name', () => {
    expect(deriveStatus(row(), ctx({ count: 2 })).account).toBe('u/diggit_tester');
  });

  it('is absent when connected but the name is unknown', () => {
    expect(deriveStatus(row({ accountName: undefined }), ctx()).account).toBeUndefined();
  });

  it('is absent in every not-connected state', () => {
    expect(deriveStatus(undefined, ctx()).account).toBeUndefined();
    expect(deriveStatus(undefined, ctx({ connecting: true })).account).toBeUndefined();
    expect(deriveStatus(undefined, ctx({ declined: true })).account).toBeUndefined();
    expect(deriveStatus(row({ connected: false }), ctx()).account).toBeUndefined();
  });
});
