import Dexie, { type EntityTable } from 'dexie';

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
}

export interface MetaRow {
  key: string;
  value: number;
}

export const db = new Dexie('diggit') as Dexie & {
  items: EntityTable<Item, 'id'>;
  meta: EntityTable<MetaRow, 'key'>;
};

db.version(1).stores({ items: 'id, sortDate, platform, isDemo', meta: 'key' });

// Deliberately no versionchange handler: a subscriber that returns false would
// skip Dexie's default handler and block schema upgrades from other contexts.
