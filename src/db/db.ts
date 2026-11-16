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
  /** Phase 4: the platform lists an item sits in (YouTube Watch Later / Liked), a set union across syncs. */
  lists?: string[];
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
  /**
   * Consecutive automatic failed runs of a kind that needs the user (auth_required, schema_changed,
   * platform_blocked, unknown); at FAILURE_PAUSE_AT only this platform stops syncing automatically.
   * A committed page clears it. Unindexed, so no Dexie version bump.
   */
  consecutiveFailures?: number;
  /** The capture window or tab of a running X / LinkedIn walk. */
  session?: {
    tabId: number;
    windowId?: number;
    epoch: number;
    startedAt: number;
    mode: 'first-response' | 'visible-window';
    /** Matching responses the page has made this session; survives a service-worker restart. */
    captured?: number;
  };
  /** When the user accepted the in-product consent of a platform that needs one. */
  consentAt?: number;
  /** The platform lists seen so far (a set union written by commitPage). */
  lists?: string[];
  /**
   * The platform let Diggit read only the top of these lists; written by a partial finish only. `reason`
   * records why a capture walk stopped early (`'stalled'`: the platform stopped loading more;
   * `'window_closed'`: the capture window was closed mid-walk; `'overflow'`: an automatic newest-page read
   * saw a whole page of unknown items, so items saved between runs may sit below it); unindexed.
   */
  partialImport?: { at: number; lists: string[]; reason?: 'stalled' | 'window_closed' | 'overflow' };
}

/**
 * Derived on-device data: one L2-normalised embedding per item, tagged with the embedder space it was
 * computed in (model + dtype family + text version). Rows of another space are never scanned together.
 */
export interface EmbeddingRow {
  /** The item's id: one row per item. */
  id: string;
  embedderId: string;
  vec: Float32Array;
  /** The item's `sortDate` when it was embedded: a different value marks the row stale. */
  srcDate: number;
  /** The item's content revision (`ContentRevRow.rev`, 0 when absent) when it was embedded: a different value marks the row stale. */
  srcRev?: number;
}

/**
 * Content revision of an item whose indexed text (author, context, title, text, kind) changed on a re-sync while
 * its `sortDate` stayed as first written. No row means revision 0. The search index and the embeddings compare
 * it next to `sortDate`, so an edited or completed item is re-indexed and re-embedded.
 */
export interface ContentRevRow {
  id: string;
  rev: number;
}

export const db = new Dexie('diggit') as Dexie & {
  items: EntityTable<Item, 'id'>;
  meta: EntityTable<MetaRow, 'key'>;
  syncState: EntityTable<SyncStateRow, 'platform'>;
  embeddings: EntityTable<EmbeddingRow, 'id'>;
  revs: EntityTable<ContentRevRow, 'id'>;
};

db.version(1).stores({ items: 'id, sortDate, platform, isDemo', meta: 'key' });

// Version 2 adds the syncState table and the real/demo compound index. No
// upgrade function: existing rows are kept as they are.
db.version(2).stores({
  items: 'id, sortDate, platform, isDemo, [platform+isDemo]',
  meta: 'key',
  syncState: 'platform',
});

// Version 3 adds the derived embeddings table (per-item rows, indexed by embedder space). No upgrade
// function: it starts empty and the on-device backfill fills it.
db.version(3).stores({
  items: 'id, sortDate, platform, isDemo, [platform+isDemo]',
  meta: 'key',
  syncState: 'platform',
  embeddings: 'id, embedderId',
});

// Version 4 adds the content-revision table (CR-01). No upgrade function: a missing row means revision 0, which
// is what every existing index entry and embedding row was built against.
db.version(4).stores({
  items: 'id, sortDate, platform, isDemo, [platform+isDemo]',
  meta: 'key',
  syncState: 'platform',
  embeddings: 'id, embedderId',
  revs: 'id',
});

// Deliberately no versionchange handler: a subscriber that returns false would
// skip Dexie's default handler and block schema upgrades from other contexts.
