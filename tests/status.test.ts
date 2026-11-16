import { describe, expect, it } from 'vitest';
import type { SyncStateRow } from '@/db/db';
import { ATTENTION_KINDS, connectFailureMessage, deriveStatus, type StatusContext } from '@/sync/status';
// Phase 4 additions, kept on their own lines so the Phase 2 imports above stay untouched.
import type { Platform } from '@/db/db';
import {
  CAPTURE_WINDOW_MINIMIZABLE,
  IMPORT_MINUTES_PER_100,
  importingCopy,
  LIST_LABELS,
  PLATFORM_COPY,
  windowNoteFor,
  xCopyFor,
} from '@/sync/status';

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

// Formatted exactly like the implementation: local clock, short time, plain space before AM/PM.
const clock = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const at = (t: number) => clock.format(t).replace(/\u202f/g, ' ');

const RETRY = NOW + 14 * MIN;
type ErrKind = NonNullable<SyncStateRow['error']>['kind'];
const ALL_KINDS: ErrKind[] = [
  'auth_required',
  'rate_limited',
  'schema_changed',
  'network',
  'platform_blocked',
  'unknown',
];
const errRow = (kind: ErrKind, extra: Partial<SyncStateRow> = {}) =>
  row({ error: { kind, at: NOW - MIN, retryAt: RETRY }, job, ...extra });

describe('deriveStatus: error kinds', () => {
  it('auth_required: logged-out sentence, Log in primary, still searchable', () => {
    const s = deriveStatus(errRow('auth_required'), ctx({ count: 412 }));
    expect(s.kind).toBe('auth_required');
    expect(s.sentence).toBe("You're logged out of Reddit. Log in, then choose Sync now.");
    expect(s.finePrint).toBe('Items already imported are still searchable.');
    expect(s.actions).toEqual(['login', 'syncNow', 'disconnect']);
    expect(s.primary).toBe('login');
    expect(s.syncNowDisabled).toBe(false);
    expect(s.syncNowLabel).toBe('Sync now');
    expect(s.syncing).toBe(false);
    expect(s.attention).toBe(true);
    expect(s.account).toBe('u/diggit_tester');
  });

  it('rate_limited: names the retry time and disables Sync now until then', () => {
    const s = deriveStatus(errRow('rate_limited'), ctx({ count: 10 }));
    expect(s.kind).toBe('rate_limited');
    expect(s.sentence).toBe(`Reddit asked Diggit to slow down. Retrying at ${at(RETRY)}.`);
    expect(s.finePrint).toBeUndefined();
    expect(s.actions).toEqual(['syncNow', 'disconnect']);
    expect(s.primary).toBeUndefined();
    expect(s.syncNowDisabled).toBe(true);
    expect(s.retryAt).toBe(RETRY);
    expect(s.attention).toBe(false);
    expect(s.account).toBe('u/diggit_tester');
  });

  it('schema_changed: update sentence, Check for updates primary', () => {
    const s = deriveStatus(errRow('schema_changed'), ctx({ count: 0 }));
    expect(s.kind).toBe('schema_changed');
    expect(s.sentence).toBe('Diggit needs an update for Reddit. Your saved items are safe and nothing was removed.');
    expect(s.finePrint).toBe('Reddit changed how it sends your saves, so Diggit paused syncing it.');
    expect(s.actions).toEqual(['checkUpdates', 'syncNow', 'disconnect']);
    expect(s.primary).toBe('checkUpdates');
    expect(s.syncNowDisabled).toBe(false);
    expect(s.attention).toBe(true);
  });

  it('network: connection sentence with retry time, Sync now stays enabled', () => {
    const s = deriveStatus(errRow('network'), ctx({ count: 10 }));
    expect(s.kind).toBe('network');
    expect(s.sentence).toBe(
      `Diggit couldn't reach Reddit. Check your internet connection. It will try again at ${at(RETRY)}.`,
    );
    expect(s.finePrint).toBeUndefined();
    expect(s.actions).toEqual(['syncNow', 'disconnect']);
    expect(s.syncNowDisabled).toBe(false);
    expect(s.retryAt).toBe(RETRY);
    expect(s.attention).toBe(false);
  });

  it('platform_blocked: paused sentence with retry time, Sync now disabled, attention', () => {
    const s = deriveStatus(errRow('platform_blocked'), ctx({ count: 10 }));
    expect(s.kind).toBe('platform_blocked');
    expect(s.sentence).toBe(
      `Reddit is blocking requests from Diggit right now, so syncing is paused. Diggit will try again at ${at(RETRY)}.`,
    );
    expect(s.actions).toEqual(['syncNow', 'disconnect']);
    expect(s.syncNowDisabled).toBe(true);
    expect(s.retryAt).toBe(RETRY);
    expect(s.attention).toBe(true);
  });

  it('unknown: generic sentence and a Try syncing again button', () => {
    const s = deriveStatus(errRow('unknown'), ctx({ count: 10 }));
    expect(s.kind).toBe('unknown');
    expect(s.sentence).toBe('Something went wrong while syncing Reddit. Your saved items are safe.');
    expect(s.finePrint).toBeUndefined();
    expect(s.actions).toEqual(['syncNow', 'disconnect']);
    expect(s.syncNowLabel).toBe('Try syncing again');
    expect(s.syncNowDisabled).toBe(false);
    expect(s.attention).toBe(true);
  });

  it('never shows 0 items for an error row with a count of 0', () => {
    for (const kind of ALL_KINDS) {
      const s = deriveStatus(errRow(kind), ctx({ count: 0 }));
      expect(s.sentence).not.toMatch(/0 items/);
      expect(s.kind).toBe(kind);
    }
  });

  it('has at most one primary action in every error state, and it is one of the actions', () => {
    for (const kind of ALL_KINDS) {
      const s = deriveStatus(errRow(kind), ctx());
      expect(s.primary === undefined || s.actions.includes(s.primary)).toBe(true);
    }
  });

  it('shows the error over a stale job, but a live lease still reads as syncing', () => {
    const lease = { holder: 'a', swId: 'sw', expiresAt: NOW + MIN };
    expect(deriveStatus(errRow('unknown'), ctx()).syncing).toBe(false);
    expect(deriveStatus(errRow('unknown', { lease }), ctx()).kind).toBe('syncing');
  });

  it('keeps showing an error on a row with no job and no sync time yet', () => {
    const s = deriveStatus(errRow('auth_required', { job: undefined, lastSyncedAt: undefined }), ctx());
    expect(s.kind).toBe('auth_required');
  });
});

describe('deriveStatus: retry time edges', () => {
  it('a retry time equal to now yields the next state, never Retrying at', () => {
    const s = deriveStatus(
      errRow('rate_limited', { error: { kind: 'rate_limited', at: NOW - MIN, retryAt: NOW } }),
      ctx({ count: 7 }),
    );
    expect(s.sentence).not.toMatch(/Retrying at/);
    expect(s.kind).toBe('syncing');
    expect(s.retryAt).toBeUndefined();
  });

  it('a retry time in the past yields the next state for network and platform_blocked too', () => {
    for (const kind of ['network', 'platform_blocked'] as const) {
      const s = deriveStatus(
        errRow(kind, { job: undefined, error: { kind, at: NOW - 2 * MIN, retryAt: NOW - MIN } }),
        ctx({ count: 7 }),
      );
      expect(s.sentence).toBe('Synced 5 min ago · 7 items');
      expect(s.attention).toBe(false);
      expect(s.syncNowDisabled).toBe(false);
    }
  });

  it('falls back to the persisted back-off time when the error carries no retryAt', () => {
    const until = NOW + 5 * MIN;
    const s = deriveStatus(
      errRow('rate_limited', { error: { kind: 'rate_limited', at: NOW }, backoff: { attempts: 1, until } }),
      ctx(),
    );
    expect(s.sentence).toBe(`Reddit asked Diggit to slow down. Retrying at ${at(until)}.`);
    expect(s.retryAt).toBe(until);
  });

  it('a timed error with no retry time at all reads as the next state', () => {
    const s = deriveStatus(
      errRow('network', { job: undefined, error: { kind: 'network', at: NOW } }),
      ctx({ count: 3 }),
    );
    expect(s.kind).toBe('synced');
  });
});

describe('ATTENTION_KINDS', () => {
  it('lists exactly the four attention kinds', () => {
    expect([...ATTENTION_KINDS].sort()).toEqual(['auth_required', 'platform_blocked', 'schema_changed', 'unknown']);
  });

  it('leaves rate_limited and network out', () => {
    expect(ATTENTION_KINDS).not.toContain('rate_limited');
    expect(ATTENTION_KINDS).not.toContain('network');
  });
});

describe('connectFailureMessage (a granted Connect that failed)', () => {
  it('tells a logged-out user to log in and names no declined access', () => {
    expect(connectFailureMessage('auth_required')).toContain('logged out of Reddit');
    expect(connectFailureMessage('auth_required')).not.toContain('Nothing was connected');
  });

  it('has distinct wording for network, rate limit and a changed format, and a safe default', () => {
    const messages = [
      connectFailureMessage('network'),
      connectFailureMessage('rate_limited'),
      connectFailureMessage('schema_changed'),
      connectFailureMessage(undefined),
    ];
    expect(new Set(messages).size).toBe(4);
  });
});

// Phase 4: wording is a per-platform lookup. Reddit's strings above stay byte-identical; these cases
// cover X, YouTube and LinkedIn (04-UI-SPEC Copywriting Contract).
const px = (platform: Platform, over: Partial<SyncStateRow> = {}) => row({ platform, accountName: 'ada', ...over });

describe('deriveStatus: untimed platform_blocked (a login checkpoint)', () => {
  it('X: names the check, promises no retry, keeps Sync now enabled and not primary', () => {
    const s = deriveStatus(
      px('x', { error: { kind: 'platform_blocked', at: NOW - MIN }, job }),
      ctx({ platform: 'x', count: 9 }),
    );
    expect(s.kind).toBe('platform_blocked');
    expect(s.sentence).toBe(
      "X is asking you to confirm it's you, so Diggit stopped. Open X, finish the check, then choose Sync now.",
    );
    expect(s.finePrint).toBe("Diggit won't try again by itself.");
    expect(s.syncNowDisabled).toBe(false);
    expect(s.primary).toBeUndefined();
    expect(s.attention).toBe(true);
    expect(s.retryAt).toBeUndefined();
  });

  it('a retry time that has passed still yields the next state', () => {
    const s = deriveStatus(
      px('x', { error: { kind: 'platform_blocked', at: NOW - 2 * MIN, retryAt: NOW - MIN } }),
      ctx({ platform: 'x' }),
    );
    expect(s.kind).toBe('synced');
  });
});

describe('deriveStatus: LinkedIn is opt-in', () => {
  it('reads Off with an outline Turn on… (no primary action) and the terms note', () => {
    const s = deriveStatus(undefined, ctx({ platform: 'linkedin' }));
    expect(s.kind).toBe('not_connected');
    expect(s.sentence).toBe('Off');
    expect(s.connectLabel).toBe('Turn on…');
    expect(s.connectAriaLabel).toBe('Turn on LinkedIn');
    expect(s.actions).toEqual(['connect']);
    expect(s.primary).toBeUndefined();
    expect(s.finePrint).toBe(
      "LinkedIn's terms don't allow automated access, so Diggit shows a notice before it turns on. It only reads your saved posts, slowly, when you ask.",
    );
  });

  it('declined says nothing was turned on', () => {
    const s = deriveStatus(undefined, ctx({ platform: 'linkedin', declined: true }));
    expect(s.sentence).toBe('Diggit needs access to linkedin.com to read your saved posts. Nothing was turned on.');
    expect(s.primary).toBeUndefined();
  });

  it('synced says it only syncs when asked; syncing shows its window note and no first-import note', () => {
    expect(deriveStatus(px('linkedin'), ctx({ platform: 'linkedin', count: 4 })).finePrint).toBe(
      'LinkedIn only syncs when you choose Sync now.',
    );
    const syncing = deriveStatus(
      px('linkedin', {
        job,
        firstImportDone: false,
        lastSyncedAt: undefined,
        session: { tabId: 1, epoch: 1, startedAt: NOW, mode: 'visible-window' },
      }),
      ctx({ platform: 'linkedin' }),
    );
    expect(syncing.kind).toBe('syncing');
    expect(syncing.finePrint).toBeUndefined();
    expect(syncing.windowNote).toBe(
      windowNoteFor('linkedin', CAPTURE_WINDOW_MINIMIZABLE.linkedin, IMPORT_MINUTES_PER_100.linkedin),
    );
  });

  it('a first import that reached the 5,000 post cap says what LinkedIn reads, and keeps what was imported', () => {
    const s = deriveStatus(
      px('linkedin', { lastFullImport: { at: NOW - MIN, outcome: 'hitCap' } }),
      ctx({ platform: 'linkedin', count: 5000 }),
    );
    expect(s.kind).toBe('synced');
    expect(s.finePrint).toBe(
      'Diggit reads your 5,000 most recent saved posts. It keeps everything it has already imported.',
    );
  });

  it('a LinkedIn walk that stalled says LinkedIn did not load more, never that Diggit could not reach it', () => {
    const s = deriveStatus(
      px('linkedin', {
        firstImportDone: false,
        lastSyncedAt: NOW - MIN,
        partialImport: { at: NOW - MIN, lists: [], reason: 'stalled' },
      }),
      ctx({ platform: 'linkedin', count: 20 }),
    );
    expect(s.kind).toBe('synced');
    expect(s.finePrint).toBe("Imported your newest 20 items; LinkedIn didn't load more");
    expect(`${s.sentence} ${s.finePrint}`).not.toContain("couldn't reach");
  });

  it('carries the Sync all note and its own disconnect wording', () => {
    expect(PLATFORM_COPY.linkedin.syncAllNote).toBe('Sync all skips LinkedIn. Use its own Sync now.');
    expect(deriveStatus(px('linkedin'), ctx({ platform: 'linkedin' })).disconnectLabel).toBe('Turn off LinkedIn');
  });
});

describe('the capture-window note: one switch, both wordings, an estimated time', () => {
  it('pins all four exact strings', () => {
    expect(windowNoteFor('x', false, 1)).toBe(
      'Diggit opened a small window on x.com. Keep it open until the import finishes. It takes about a minute per 100 bookmarks.',
    );
    expect(windowNoteFor('x', true, 1)).toBe(
      'Diggit opened a small window on x.com. You can minimize it, but keep it open until the import finishes. It takes about a minute per 100 bookmarks.',
    );
    expect(windowNoteFor('linkedin', false, 2)).toBe(
      'Diggit opened a small window on linkedin.com to read your saved posts slowly. Keep it open until it finishes. It takes about 2 minutes per 100 saved posts.',
    );
    expect(windowNoteFor('linkedin', true, 2)).toBe(
      'Diggit opened a small window on linkedin.com to read your saved posts slowly. You can minimize it, but keep it open until it finishes. It takes about 2 minutes per 100 saved posts.',
    );
  });

  it('writes the minutes phrase for 1 and for any other number', () => {
    expect(windowNoteFor('x', false, 1)).toContain('about a minute per 100');
    expect(windowNoteFor('x', false, 3)).toContain('about 3 minutes per 100');
    expect(windowNoteFor('linkedin', true, 2)).toContain('about 2 minutes per 100');
  });

  it('the shipped constants are what the rows show', () => {
    expect(CAPTURE_WINDOW_MINIMIZABLE).toEqual({ x: false, linkedin: false });
    expect(IMPORT_MINUTES_PER_100).toEqual({ x: 1, linkedin: 2 });
    expect(PLATFORM_COPY.x.windowNote).toBe(windowNoteFor('x', CAPTURE_WINDOW_MINIMIZABLE.x, IMPORT_MINUTES_PER_100.x));
    expect(PLATFORM_COPY.linkedin.windowNote).toBe(
      windowNoteFor('linkedin', CAPTURE_WINDOW_MINIMIZABLE.linkedin, IMPORT_MINUTES_PER_100.linkedin),
    );
  });
});

describe('xCopyFor: the X paging switch', () => {
  it("'scroll-last' keeps the visible-window copy", () => {
    const copy = xCopyFor('scroll-last');
    expect(copy.windowNote).toBe(windowNoteFor('x', CAPTURE_WINDOW_MINIMIZABLE.x, IMPORT_MINUTES_PER_100.x));
    expect(copy.connectNote).toContain('The first import opens a small window and scrolls through them slowly.');
    expect(copy.syncedNote).toBe('Automatic syncs check your newest bookmarks. Choose Sync now to read the whole list.');
    expect(copy.firstImportNote).toBe('The first import can take several minutes. You can keep searching while it runs.');
  });

  it("'newest-only' has no window note and says X does not load older bookmarks yet", () => {
    const copy = xCopyFor('newest-only');
    expect(copy.windowNote).toBeUndefined();
    expect(copy.connectNote).toBe(
      'Diggit will ask Chrome for access to x.com. It only reads your bookmarks, using the X login you already have.',
    );
    expect(copy.firstImportNote).toBe('The first import can take a few minutes. You can keep searching while it runs.');
    expect(copy.syncedNote).toBe("Diggit reads your newest bookmarks each time it syncs. X doesn't let it load older ones yet.");
  });
});

describe('deriveStatus: X and YouTube rows', () => {
  it('X syncing in a visible window shows the window note and the several-minutes first-import note', () => {
    const s = deriveStatus(
      px('x', {
        job,
        firstImportDone: false,
        lastSyncedAt: undefined,
        session: { tabId: 1, epoch: 1, startedAt: NOW, mode: 'visible-window' },
      }),
      ctx({ platform: 'x' }),
    );
    expect(s.windowNote).toBe(windowNoteFor('x', CAPTURE_WINDOW_MINIMIZABLE.x, IMPORT_MINUTES_PER_100.x));
    expect(s.finePrint).toBe('The first import can take several minutes. You can keep searching while it runs.');
  });

  it('an automatic X run (no window) has no window note', () => {
    const s = deriveStatus(px('x', { job }), ctx({ platform: 'x' }));
    expect(s.windowNote).toBeUndefined();
  });

  it('X synced explains the automatic tier', () => {
    expect(deriveStatus(px('x'), ctx({ platform: 'x' })).finePrint).toBe(
      'Automatic syncs check your newest bookmarks. Choose Sync now to read the whole list.',
    );
  });

  it('X auth_required says Log in to X and names no Reddit wording', () => {
    const s = deriveStatus(px('x', { error: { kind: 'auth_required', at: NOW - MIN }, job }), ctx({ platform: 'x' }));
    expect(s.sentence).toBe("You're logged out of X. Log in at x.com, then choose Sync now.");
    expect(s.loginLabel).toBe('Log in to X');
    expect(JSON.stringify(s)).not.toMatch(/Reddit|1,000 saves|u\//);
  });

  it('YouTube auth_required covers a logout and the consent redirect in one sentence', () => {
    const s = deriveStatus(
      px('youtube', { error: { kind: 'auth_required', at: NOW - MIN }, job }),
      ctx({ platform: 'youtube' }),
    );
    expect(s.sentence).toBe(
      "You're logged out of YouTube, or it's asking you to accept its terms. Open YouTube, sort that out, then choose Sync now.",
    );
  });

  it('YouTube syncing with a partialImport shows no first-import note', () => {
    const s = deriveStatus(
      px('youtube', { job, firstImportDone: false, partialImport: { at: NOW, lists: ['watch_later'] } }),
      ctx({ platform: 'youtube' }),
    );
    expect(s.kind).toBe('syncing');
    expect(s.finePrint).toBeUndefined();
  });

  it.each([
    [['watch_later'], 'Imported the first part of Watch Later; YouTube didn\'t allow loading more yet'],
    [['watch_later', 'liked'], 'Imported the first part of Watch Later and Liked; YouTube didn\'t allow loading more yet'],
  ])('YouTube partial %j reads as synced with the honest note, never an error or a pause', (lists, note) => {
    const s = deriveStatus(
      px('youtube', { firstImportDone: false, lastSyncedAt: NOW - MIN, partialImport: { at: NOW - MIN, lists } }),
      ctx({ platform: 'youtube', count: 30 }),
    );
    expect(s.kind).toBe('synced');
    expect(s.attention).toBe(false);
    expect(s.finePrint).toBe(note);
  });

  it.each([
    [20, "Imported your newest 20 items; X didn't load more"],
    [1, "Imported your newest 1 item; X didn't load more"],
  ])('an X walk that stalled (%i items) reads as synced with the honest note, never an error or a pause', (count, note) => {
    const s = deriveStatus(
      px('x', { firstImportDone: false, lastSyncedAt: NOW - MIN, partialImport: { at: NOW - MIN, lists: [], reason: 'stalled' } }),
      ctx({ platform: 'x', count }),
    );
    expect(s.kind).toBe('synced');
    expect(s.attention).toBe(false);
    expect(s.finePrint).toBe(note);
    expect(s.finePrint).not.toMatch(/couldn't reach|internet/i);
  });

  it.each([
    [50, 'Imported 50 items; the window was closed. Sync now to continue'],
    [1, 'Imported 1 item; the window was closed. Sync now to continue'],
    [0, 'The window was closed before anything was imported. Sync now to continue'],
  ])('a walk whose window was closed (%i items) says so exactly, as synced and never an error', (count, note) => {
    const s = deriveStatus(
      px('x', { firstImportDone: false, lastSyncedAt: NOW - MIN, partialImport: { at: NOW - MIN, lists: [], reason: 'window_closed' } }),
      ctx({ platform: 'x', count }),
    );
    expect(s.kind).toBe('synced');
    expect(s.attention).toBe(false);
    expect(s.finePrint).toBe(note);
  });

  it("an 'overflow' note falls through to the platform's standing note", () => {
    const s = deriveStatus(
      px('x', { firstImportDone: true, lastSyncedAt: NOW - MIN, partialImport: { at: NOW - MIN, lists: [], reason: 'overflow' } }),
      ctx({ platform: 'x', count: 40 }),
    );
    expect(s.kind).toBe('synced');
    expect(s.finePrint).toBe('Automatic syncs check your newest bookmarks. Choose Sync now to read the whole list.');
  });

  it('an X row without a partial import keeps its standing note', () => {
    const s = deriveStatus(px('x', { firstImportDone: true, lastSyncedAt: NOW - MIN }), ctx({ platform: 'x', count: 20 }));
    expect(s.finePrint).toBe('Automatic syncs check your newest bookmarks. Choose Sync now to read the whole list.');
  });

  it('exports the list labels the YouTube row reuses', () => {
    expect(LIST_LABELS).toEqual({ watch_later: 'Watch Later', liked: 'Liked' });
  });
});

describe('deriveStatus: paused after repeated errors', () => {
  it('derives paused from the failure counter when no job is live', () => {
    const s = deriveStatus(
      px('youtube', { job: undefined, consecutiveFailures: 3, error: { kind: 'auth_required', at: NOW - MIN } }),
      ctx({ platform: 'youtube', count: 12 }),
    );
    expect(s.kind).toBe('paused');
    expect(s.sentence).toBe('Paused after repeated errors');
    expect(s.finePrint).toBe(
      "YouTube kept failing, so Diggit stopped trying automatically. If you're logged out of YouTube, log in first, then choose Try again. Items already imported are still searchable.",
    );
    expect(s.actions).toEqual(['syncNow', 'disconnect']);
    expect(s.primary).toBe('syncNow');
    expect(s.syncNowLabel).toBe('Try again');
    expect(s.syncNowDisabled).toBe(false);
    expect(s.attention).toBe(true);
  });

  it('two failures are not a pause', () => {
    const s = deriveStatus(px('youtube', { consecutiveFailures: 2 }), ctx({ platform: 'youtube' }));
    expect(s.kind).toBe('synced');
  });
});

describe('deriveStatus: the account line per platform', () => {
  it.each([
    ['reddit', 'ada', 'u/ada'],
    ['x', 'ada', '@ada'],
    ['x', '@ada', '@ada'],
    ['x', 'X account', 'X account'],
    ['youtube', 'Ada Channel', 'Ada Channel'],
    ['linkedin', 'Ada Lovelace', 'Ada Lovelace'],
  ] as const)('%s "%s" reads %s', (platform, name, expected) => {
    expect(deriveStatus(px(platform, { accountName: name }), ctx({ platform })).account).toBe(expected);
  });

  it.each([
    ['x', 'X account'],
    ['youtube', 'YouTube account'],
    ['linkedin', 'LinkedIn account'],
  ] as const)('an unknown %s account name shows the fixed label', (platform, label) => {
    const s = deriveStatus(px(platform, { accountName: undefined }), ctx({ platform }));
    expect(s.account).toBe(label);
  });
});

describe('importingCopy', () => {
  it('with Reddit alone is byte-identical to Phase 2', () => {
    expect(importingCopy(['Reddit'])).toEqual({
      placeholder: 'Importing from Reddit…',
      status: 'Importing your Reddit saves',
      suffix: ' · Still importing from Reddit',
    });
  });

  it('names several platforms with a long conjunction list', () => {
    expect(importingCopy(['Reddit', 'X'])).toEqual({
      placeholder: 'Importing from Reddit and X…',
      status: 'Importing your saves from Reddit and X',
      suffix: ' · Still importing from Reddit and X',
    });
    expect(importingCopy(['Reddit', 'X', 'YouTube']).placeholder).toBe('Importing from Reddit, X, and YouTube…');
  });
});

describe('no Reddit wording leaks into X, YouTube or LinkedIn (04-UI-SPEC Enforcement)', () => {
  const platforms = ['x', 'youtube', 'linkedin'] as const;
  const FORBIDDEN = /Reddit|1,000 saves|u\//;

  it.each(platforms)('%s: every string reachable from PLATFORM_COPY and deriveStatus is clean', (platform) => {
    const strings: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'string') strings.push(value);
      else if (typeof value === 'function') {
        for (const arg of ['10:00 AM', 'Watch Later', '3 items', ['watch_later', 'liked']]) {
          try {
            const out = (value as (a: unknown) => unknown)(arg);
            walk(out);
          } catch {
            // A helper that does not take this argument shape is skipped.
          }
        }
      } else if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(PLATFORM_COPY[platform]);
    for (const kind of ALL_KINDS) strings.push(connectFailureMessage(kind, platform));
    strings.push(connectFailureMessage(undefined, platform));
    for (const kind of ALL_KINDS) {
      const s = deriveStatus(
        px(platform, { job, error: { kind, at: NOW - MIN, retryAt: RETRY } }),
        ctx({ platform, count: 5 }),
      );
      walk(s);
    }
    walk(deriveStatus(undefined, ctx({ platform })));
    walk(deriveStatus(undefined, ctx({ platform, declined: true })));
    walk(deriveStatus(px(platform, { consecutiveFailures: 3 }), ctx({ platform })));
    walk(deriveStatus(px(platform, { lastFullImport: { at: 1, outcome: 'hitCap' } }), ctx({ platform })));
    expect(strings.length).toBeGreaterThan(30);
    expect(strings.filter((text) => FORBIDDEN.test(text))).toEqual([]);
  });

  it('X and LinkedIn connect failures name Sync now or turning on again, not Connect', () => {
    expect(connectFailureMessage('auth_required', 'x')).toBe("You're logged out of X. Log in at x.com, then choose Sync now.");
    expect(connectFailureMessage('auth_required', 'linkedin')).toBe(
      "You're logged out of LinkedIn. Log in, then turn it on again.",
    );
  });

  it('Reddit keeps its Phase 2 connect failure strings', () => {
    expect(connectFailureMessage('auth_required')).toBe("You're logged out of Reddit. Log in, then choose Connect Reddit.");
    expect(connectFailureMessage(undefined, 'reddit')).toBe("Diggit couldn't connect Reddit. Try again.");
  });
});
