import { defineExtensionMessaging } from '@webext-core/messaging';
import type { Platform } from '@/db/db';
import type { ModelKey } from '@/embed/config';
import type { FailureKind } from '@/embed/failure';

/** Handled by the service worker only. */
export interface BackgroundProtocol {
  'offscreen.ensure'(): { created: boolean };
  /** Connects a platform whose host permission the page has already obtained, and starts the import. */
  'sync.connect'(data: { platform: Platform }): { ok: boolean };
  /** Starts a sync for one platform or every eligible one; returns the platforms actually started. */
  'sync.run'(data: { platform: Platform | 'all' }): { started: Platform[] };
  /**
   * Disconnects a platform: stops its sync, clears its job and lease, gives back its site access and,
   * with `deleteData`, deletes only its real (non-demo) items. Returns how many items were deleted.
   */
  'sync.disconnect'(data: { platform: Platform; deleteData: boolean }): { deleted: number };
}

export interface SearchResponse {
  queryId: number;
  /** The meta.seq the index reflected when it answered. */
  seq: number;
  total: number;
  ids: string[];
  terms: string[];
  /**
   * Keyword replies only: 'pending' when a `search.semantic` request can follow, 'off' when it never will
   * (under 3 characters, or no vectors in the index yet). Absent on semantic replies.
   */
  semantic?: 'pending' | 'off';
  /** Semantic replies only: ids that are in the meaning results and NOT in the keyword results. */
  meaningOnly?: string[];
}

/** Handled by the offscreen document only (message types are disjoint per context). */
export interface SearchProtocol {
  'search.query'(data: { queryId: number; query: string }): SearchResponse;
  /**
   * Second stage of a search: embeds the query on-device and fuses the meaning leg with the keyword leg
   * (RRF). `mode` is honoured in non-production builds only (eval and parity runs).
   */
  'search.semantic'(data: { queryId: number; query: string; mode?: 'hybrid' | 'keyword' | 'meaning' }): SearchResponse & {
    meaningOnly: string[];
  };
  'search.status'(): { ready: boolean; indexed: number; seq: number; failed: boolean; vectors: number };
  /** Non-production builds only: hold or release index reconciliation (deterministic index-lag tests). */
  'search.debug'(data: { hold: boolean }): { held: boolean };
  /**
   * Non-production builds only: embed text in the embed Worker and report what ran. `device` forces a
   * backend (an unavailable WebGPU falls back to WASM), `loseDevice` destroys the WebGPU device first
   * (spike S4), `model` picks a candidate (an unshipped one yields `failure: 'load'`, never a download), `keep` reuses the already initialised session (warm timings).
   */
  'embed.debug'(data: { texts: string[]; device?: 'webgpu' | 'wasm'; loseDevice?: boolean; model?: ModelKey; keep?: boolean }): {
    /** The backend that produced the vectors; null when the model failed to load. */
    backend: 'webgpu' | 'wasm' | null;
    embedderId: string;
    dims: number;
    vectors: number[][];
    ms: number;
    /** Set when the model could not run; one of the closed kinds, never raw text. */
    failure?: FailureKind;
    /** Every embedder-space change the host has been told about since the document started. */
    spaceChanges: string[];
    /** `loseDevice` only: whether a live WebGPU device existed to destroy. */
    deviceDestroyed?: boolean;
    /** Embed time in ms of the last 200 `search.semantic` queries (spike S5: latency while a backfill runs). */
    queryTimings: { ms: number; backfilling: boolean }[];
  };
}

export const bgMsg = defineExtensionMessaging<BackgroundProtocol>();
export const searchMsg = defineExtensionMessaging<SearchProtocol>();
