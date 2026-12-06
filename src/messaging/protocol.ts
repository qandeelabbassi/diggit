import { defineExtensionMessaging } from '@webext-core/messaging';
import type { Platform } from '@/db/db';
import type { ModelKey } from '@/embed/config';
import type { FailureKind } from '@/embed/failure';

/** Handled by the service worker only. */
export interface BackgroundProtocol {
  'offscreen.ensure'(): { created: boolean };
  /** Connects a platform whose host permission the page has already obtained, and starts the import. */
  'sync.connect'(data: { platform: Platform; consentAt?: number }): { ok: boolean };
  /** Starts a sync for one platform or every eligible one; returns the platforms actually started. */
  'sync.run'(data: { platform: Platform | 'all' }): { started: Platform[] };
  /**
   * Disconnects a platform: stops its sync, clears its job and lease, gives back its site access and,
   * with `deleteData`, deletes only its real (non-demo) items. Returns how many items were deleted.
   */
  'sync.disconnect'(data: { platform: Platform; deleteData: boolean }): { deleted: number };
  /**
   * The palette asks the service worker to open a result in a new tab. The worker re-checks the URL (https, or the
   * app's own library and sample pages) and the sender; `background` opens the tab without switching to it.
   */
  'palette.open'(data: { url: string; background: boolean }): { opened: boolean };
  /** The palette frame asks the service worker to remove it from its tab (the page script owns the frame element). */
  'palette.close'(): void;
  /**
   * The palette's "Open all results in Diggit": the service worker opens the full page, or focuses the open one without
   * reloading it, with `query` in the search field. The worker checks the sender and only ever builds an app URL.
   */
  'palette.openApp'(data: { query: string }): void;
  /** "Change shortcut": the service worker opens Chrome's shortcut settings in a new tab (one fixed URL, no input). */
  'shortcuts.open'(): void;
}

/** The on-device model as the offscreen document reports it to the page (SRCH-05, D-14, D-15). */
export interface EmbedStatus {
  /** `off` only in test builds that open the document without the model. */
  state: 'off' | 'loading' | 'building' | 'ready' | 'unavailable';
  /** Rows stored for the ACTIVE embedderId. */
  n: number;
  /** Items with real text to embed. */
  m: number;
  /** Items with no real text (placeholders). */
  k: number;
  backend: 'webgpu' | 'wasm' | null;
  /** Closed failure kind, set only while `state` is `unavailable`. Never raw error text. */
  reason?: FailureKind;
  /** m - n, never negative. */
  waiting: number;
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
  /** Non-production builds only (re-ranker trial, 03-09): milliseconds the cross-encoder pass took. */
  rerankMs?: number;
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
  /** Progress, backend and failure of the on-device model (no data; answered from the latest Worker report). */
  'embed.status'(): EmbedStatus;
  /** Re-runs model initialisation on the preferred backend. `accepted` is false while an init is already running. */
  'embed.retry'(): { accepted: boolean };
  /**
   * Non-production builds only: hold or release index reconciliation (deterministic index-lag tests), and/or make
   * the model fail now with a closed failure kind (`null` clears it, so the next init succeeds); `holdSemantic`
   * parks `search.semantic` before it embeds (a pending meaning leg on demand); `seedVectors` gives the first n
   * items pseudo-random unit vectors in a space of their own and makes queries use a synthetic vector (10k perf
   * runs without real inference).
   */
  'search.debug'(data: {
    hold?: boolean;
    holdSemantic?: boolean;
    seedVectors?: number;
    /** The embed Worker calls the global `fetch` on a remote URL (EMB-01 control) and reports what happened. */
    canary?: boolean;
    failEmbed?: FailureKind | null;
    /**
     * Re-ranker trial (03-09): while enabled, `search.semantic` re-orders its first `topN` results with the
     * cross-encoder (on `device`, token cap `maxLength`) and reports the time in `rerankMs`.
     */
    rerankTrial?: { enabled: boolean; topN: 10 | 20; maxLength: 128 | 256; device?: 'wasm' | 'webgpu' };
  }): { held: boolean; seeded?: number; canary?: { outcome: 'rejected' | 'resolved'; message?: string } };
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
