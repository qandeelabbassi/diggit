import type { SyncStateRow } from '@/db/db';
import { syncedAgo } from '@/lib/dates';
import { formatCount } from '@/lib/format';

/**
 * Pure derivation of a platform row's wording (SYNC-03) from persisted sync state. No `browser.*`:
 * the Platforms sheet reads the Dexie row and a live count, calls this, and renders the result.
 * The count is always an input from Dexie, never computed from a response.
 */

export type StatusKind = 'not_connected' | 'connecting' | 'declined' | 'syncing' | 'synced';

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
  const syncing = leased || (row.job !== undefined && row.error === undefined && !backingOff);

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
