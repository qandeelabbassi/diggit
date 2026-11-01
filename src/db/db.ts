import Dexie, { type EntityTable } from 'dexie';
import type { ErrorKind } from '@/connectors/types';

export type Platform = 'x' | 'reddit' | 'youtube' | 'linkedin';

export interface Item {
  /** `${platform}:${nativeId}`; demo items use e.g. `reddit:demo-07`. */
  id: string;
  platform: Platform;
  author: string;
  context?: string;
  title?: string;
  text: string;
  url: string;
  dateKind: 'posted' | 'saved';
  /** Epoch ms: the single date shown and sorted on. */
  sortDate: number;
  media?: { kind: 'video' | 'image'; thumbnail: string; duration?: string };
  /** 0 | 1, never a boolean: booleans are not valid IndexedDB keys. */
  isDemo: 0 | 1;
  /** Phase 2 fields; none are indexed, so booleans are allowed. */
  kind?: 'post' | 'comment';
  nsfw?: boolean;
  lastSeenAt?: number;
  stillListed?: boolean;
  /** Platform listing order: higher is newer, kept stable across re-syncs. */
  savedOrder?: number;
}

export interface MetaRow {
  key: string;
  value: number;
}

export interface SyncStateRow {
  platform: Platform;
  connected: boolean;
  accountName?: string;
  job?: {
    id: string;
    mode: 'backfill' | 'incremental';
    cursor: string | null;
    pageIndex: number;
    itemsSeen: number;
    startedAt: number;
    /** True once an empty page past the start sent the walk back to the top (it happens once). */
    restarted?: boolean;
    /** Incremental jobs only: savedOrder of the page-0 slot, fixed above the library's max at the first commit. */
    orderBase?: number;
  };
  /** `swId` lets a lease from a dead service-worker instance be treated as stale. */
  lease?: { holder: string; swId: string; expiresAt: number };
  backoff?: { attempts: number; until: number };
  error?: { kind: ErrorKind; at: number; retryAt?: number };
  consecutive403?: number;
  /** How many of the consecutive 403s came from user-initiated syncs. */
  consecutive403UserRuns?: number;
  /** Consecutive `unknown` failures; at 3 automatic retries stop until the user syncs. */
  consecutiveUnknown?: number;
  lastRequestAt?: number;
  lastSyncedAt?: number;
  lastFullImport?: { at: number; outcome: 'reachedEnd' | 'hitCap' };
  firstImportDone: boolean;
  failedVersion?: string;
  skipped: number;
}

export const db = new Dexie('diggit') as Dexie & {
  items: EntityTable<Item, 'id'>;
  meta: EntityTable<MetaRow, 'key'>;
  syncState: EntityTable<SyncStateRow, 'platform'>;
};

db.version(1).stores({ items: 'id, sortDate, platform, isDemo', meta: 'key' });

// Version 2 adds the syncState table and the real/demo compound index. No
// upgrade function: existing rows are kept as they are.
db.version(2).stores({
  items: 'id, sortDate, platform, isDemo, [platform+isDemo]',
  meta: 'key',
  syncState: 'platform',
});

// Deliberately no versionchange handler: a subscriber that returns false would
// skip Dexie's default handler and block schema upgrades from other contexts.
