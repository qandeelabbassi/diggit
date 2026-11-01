import type { ErrorKind } from '@/connectors/types';
import type { SyncStateRow } from '@/db/db';
import { syncedAgo } from '@/lib/dates';
import { formatCount } from '@/lib/format';

/**
 * Pure derivation of a platform row's wording (SYNC-03) from persisted sync state. No `browser.*`:
 * the Platforms sheet reads the Dexie row and a live count, calls this, and renders the result.
 * The count is always an input from Dexie, never computed from a response.
 */

export type StatusKind = 'not_connected' | 'connecting' | 'declined' | 'syncing' | 'synced' | ErrorKind;

/**
 * Error kinds that raise the header attention icon (CONTEXT Post-Research Decisions, amending the
 * UI-SPEC default: `platform_blocked` can last hours). `rate_limited` and `network` heal on their
 * own and show only inside the sheet.
 */
export const ATTENTION_KINDS: readonly ErrorKind[] = ['auth_required', 'schema_changed', 'unknown', 'platform_blocked'];

/** Kinds whose sentence names the time the engine will retry. */
const TIMED_KINDS: readonly ErrorKind[] = ['rate_limited', 'network', 'platform_blocked'];

export type StatusAction = 'connect' | 'login' | 'checkUpdates' | 'syncNow' | 'disconnect';

export interface StatusContext {
  now: number;
  /** Live Dexie count of this platform's real (non-demo) items. */
  count: number;
  /** The Chrome permission prompt is open. */
  connecting: boolean;
  /** The last permission request was declined or dismissed. */
  declined: boolean;
}

export interface DerivedStatus {
  kind: StatusKind;
  sentence: string;
  finePrint?: string;
  /** `u/{accountName}` while connected and the name is known. */
  account?: string;
  actions: StatusAction[];
  /** The single primary (accent) action, if the state has one. */
  primary?: StatusAction;
  syncNowDisabled: boolean;
  syncNowLabel: string;
  /** Label and disabled flag of the Connect button (only meaningful when `actions` has `connect`). */
  connectLabel: string;
  connectDisabled: boolean;
  syncing: boolean;
  attention: boolean;
  retryAt?: number;
}

const plural = new Intl.PluralRules('en');

/** `1 item`, `412 items`, `1,000 items`. */
function items(n: number): string {
  return `${formatCount(n)} ${plural.select(n) === 'one' ? 'item' : 'items'}`;
}

const clock = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

/** Local short time (`14:05` / `2:05 PM`); recent ICU puts a narrow no-break space before AM/PM, so normalise it. */
function timeOf(t: number): string {
  return clock.format(t).replace(/\u202f/g, ' ');
}

const FIRST_IMPORT_NOTE = 'The first import can take a few minutes. You can keep searching while it runs.';
const HIT_CAP_NOTE =
  'Reddit only lists your most recent 1,000 saves. Diggit keeps everything it has seen, even after Reddit stops listing it.';
const CONNECT_NOTE =
  'Diggit will ask Chrome for access to reddit.com. It only reads your saved posts and comments, using the Reddit login you already have.';

export function deriveStatus(row: SyncStateRow | undefined, ctx: StatusContext): DerivedStatus {
  const base = {
    syncNowDisabled: false,
    syncNowLabel: 'Sync now',
    connectLabel: 'Connect Reddit',
    connectDisabled: false,
    syncing: false,
    attention: false,
  };

  if (!row?.connected) {
    if (ctx.connecting) {
      return {
        ...base,
        kind: 'connecting',
        sentence: 'Waiting for Chrome…',
        actions: ['connect'],
        connectLabel: 'Connecting…',
        connectDisabled: true,
      };
    }
    if (ctx.declined) {
      return {
        ...base,
        kind: 'declined',
        sentence: 'Diggit needs access to reddit.com to read your saves. Nothing was connected.',
        actions: ['connect'],
        primary: 'connect',
      };
    }
    return {
      ...base,
      kind: 'not_connected',
      sentence: 'Not connected',
      finePrint: CONNECT_NOTE,
      actions: ['connect'],
      primary: 'connect',
    };
  }

  const account = row.accountName ? `u/${row.accountName}` : undefined;
  const leased = row.lease !== undefined && row.lease.expiresAt > ctx.now;
  const backingOff = row.backoff !== undefined && row.backoff.until > ctx.now;

  // A timed error whose retry time has passed (or never existed) is over: the row reads as its
  // next state instead of promising a retry at a time that is gone.
  let error: ErrorKind | undefined;
  let retryAt: number | undefined;
  if (row.error) {
    if (TIMED_KINDS.includes(row.error.kind)) {
      const t = row.error.retryAt ?? row.backoff?.until;
      if (t !== undefined && t > ctx.now) {
        error = row.error.kind;
        retryAt = t;
      }
    } else {
      error = row.error.kind;
    }
  }

  const syncing = leased || (row.job !== undefined && error === undefined && !backingOff);

  if (!syncing && error !== undefined) {
    return {
      ...base,
      ...errorCopy(error, retryAt),
      kind: error,
      account,
      attention: ATTENTION_KINDS.includes(error),
      syncNowDisabled: (error === 'rate_limited' || error === 'platform_blocked') && retryAt !== undefined,
      syncNowLabel: error === 'unknown' ? 'Try syncing again' : 'Sync now',
      retryAt,
    };
  }

  if (syncing || row.lastSyncedAt === undefined) {
    return {
      ...base,
      kind: 'syncing',
      sentence: ctx.count > 0 ? `Syncing… ${items(ctx.count)}` : 'Syncing…',
      finePrint: row.firstImportDone ? undefined : FIRST_IMPORT_NOTE,
      account,
      actions: ['syncNow', 'disconnect'],
      syncNowDisabled: true,
      syncNowLabel: 'Syncing…',
      syncing: true,
    };
  }

  return {
    ...base,
    kind: 'synced',
    sentence: `Synced ${syncedAgo(row.lastSyncedAt, ctx.now)} · ${items(ctx.count)}`,
    finePrint: row.lastFullImport?.outcome === 'hitCap' ? HIT_CAP_NOTE : undefined,
    account,
    actions: ['syncNow', 'disconnect'],
  };
}

/** UI-SPEC copy, verbatim, for one error kind. `retryAt` is set for the timed kinds. */
function errorCopy(
  kind: ErrorKind,
  retryAt: number | undefined,
): Pick<DerivedStatus, 'sentence' | 'finePrint' | 'actions' | 'primary'> {
  const time = retryAt === undefined ? '' : timeOf(retryAt);
  switch (kind) {
    case 'auth_required':
      return {
        sentence: "You're logged out of Reddit. Log in, then choose Sync now.",
        finePrint: 'Items already imported are still searchable.',
        actions: ['login', 'syncNow', 'disconnect'],
        primary: 'login',
      };
    case 'rate_limited':
      return {
        sentence: `Reddit asked Diggit to slow down. Retrying at ${time}.`,
        actions: ['syncNow', 'disconnect'],
      };
    case 'schema_changed':
      return {
        sentence: 'Diggit needs an update for Reddit. Your saved items are safe and nothing was removed.',
        finePrint: 'Reddit changed how it sends your saves, so Diggit paused syncing it.',
        actions: ['checkUpdates', 'syncNow', 'disconnect'],
        primary: 'checkUpdates',
      };
    case 'network':
      return {
        sentence: `Diggit couldn't reach Reddit. Check your internet connection. It will try again at ${time}.`,
        actions: ['syncNow', 'disconnect'],
      };
    case 'platform_blocked':
      return {
        sentence: `Reddit is blocking requests from Diggit right now, so syncing is paused. Diggit will try again at ${time}.`,
        actions: ['syncNow', 'disconnect'],
      };
    case 'unknown':
      return {
        sentence: 'Something went wrong while syncing Reddit. Your saved items are safe.',
        actions: ['syncNow', 'disconnect'],
      };
  }
}

/**
 * One sentence for a Connect that was granted site access but failed afterwards (the account
 * lookup was refused). `kind` is the error the failed attempt just recorded, if any.
 */
export function connectFailureMessage(kind: ErrorKind | undefined): string {
  switch (kind) {
    case 'auth_required':
      return "You're logged out of Reddit. Log in, then choose Connect Reddit.";
    case 'rate_limited':
      return 'Reddit asked Diggit to slow down. Try connecting again in a few minutes.';
    case 'network':
      return "Diggit couldn't reach Reddit. Check your internet connection and try again.";
    case 'schema_changed':
      return 'Diggit needs an update for Reddit. Choose Check for updates, then try again.';
    case 'platform_blocked':
      return 'Reddit is blocking requests from Diggit right now. Try again later.';
    default:
      return "Diggit couldn't connect Reddit. Try again.";
  }
}
