import { defineExtensionMessaging } from '@webext-core/messaging';
import type { Platform } from '@/db/db';

/** Handled by the service worker only. */
export interface BackgroundProtocol {
  'offscreen.ensure'(): { created: boolean };
  /** Connects a platform whose host permission the page has already obtained, and starts the import. */
  'sync.connect'(data: { platform: Platform }): { ok: boolean };
}

export interface SearchResponse {
  queryId: number;
  /** The meta.seq the index reflected when it answered. */
  seq: number;
  total: number;
  ids: string[];
  terms: string[];
}

/** Handled by the offscreen document only (message types are disjoint per context). */
export interface SearchProtocol {
  'search.query'(data: { queryId: number; query: string }): SearchResponse;
  'search.status'(): { ready: boolean; indexed: number; seq: number; failed: boolean };
  /** Non-production builds only: hold or release index reconciliation (deterministic index-lag tests). */
  'search.debug'(data: { hold: boolean }): { held: boolean };
}

export const bgMsg = defineExtensionMessaging<BackgroundProtocol>();
export const searchMsg = defineExtensionMessaging<SearchProtocol>();
