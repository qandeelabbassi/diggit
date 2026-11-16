/**
 * Shared connector contract. Deliberately imports nothing from `@/db` or
 * `@/sync`: a connector only knows the shapes defined here.
 */

export type ErrorKind =
  | 'auth_required'
  | 'rate_limited'
  | 'schema_changed'
  | 'network'
  | 'platform_blocked'
  | 'unknown';

/** The parts of a fetch Response a connector needs, transport-agnostic. */
export interface RawResponse {
  status: number;
  url: string;
  redirected: boolean;
  contentType: string;
  header(name: string): string | null;
  text(): Promise<string>;
}

/** Read-only by construction: there is no method field, every call is a GET. */
export interface Transport {
  get(url: string, options: { signal: AbortSignal }): Promise<RawResponse>;
}

/** What a connector produces; mirrors the stored item without importing it. */
export interface NormalizedItem {
  /** `${platform}:${nativeId}` */
  id: string;
  platform: 'x' | 'reddit' | 'youtube' | 'linkedin';
  kind: 'post' | 'comment';
  title?: string;
  text: string;
  author?: string;
  context?: string;
  url: string;
  dateKind: 'posted' | 'saved';
  /** Epoch ms. */
  sortDate: number;
  nsfw: boolean;
  /** The platform lists the item sits in (YouTube `watch_later` / `liked`); merged as a set across syncs. */
  lists?: string[];
  /** A video thumbnail and length, shown on the result row. */
  media?: { kind: 'video'; thumbnail: string; duration?: string };
}

export interface Page {
  items: NormalizedItem[];
  /** Cursor for the next page, or null when the listing is exhausted. */
  next: string | null;
  /** Children the platform returned, including ones skipped as unusable. */
  childCount: number;
  skipped: number;
  rateHint?: { remaining: number; resetSec: number };
  /**
   * An authoritative end the connector observed in the content (for example "no more results"). An
   * empty page with `exhausted` set ends the walk as done instead of restarting from the top.
   */
  exhausted?: boolean;
  /**
   * The first-response tier has nothing more this run. Never an end of list: the run records only
   * `lastSyncedAt` and clears its job, so nothing is marked finished or unlisted.
   */
  drained?: boolean;
  /**
   * The connector read the top of these lists but the platform refused the rest this run. Neither an
   * end nor an error: the items commit, the row records which lists stopped early, and the next run
   * starts again from the top. `reason: 'stalled'` (X): the platform stopped loading more after at least one
   * batch, so the lists are empty and the row says why the walk ended early.
   */
  partial?: { lists: string[]; reason?: 'stalled' };
}

/** One response seen by a capture session (a platform's own request, observed rather than made). */
export interface CapturedResponse {
  seq: number;
  url: string;
  status: number;
  text: string;
  /** The page's `x-rate-limit-reset` header (epoch seconds) when it was readable. */
  rateReset?: number;
}

/** 'first-response' reads only what the page loads on its own; 'visible-window' scrolls a small window. */
export type CaptureMode = 'first-response' | 'visible-window';

/**
 * A capture session observes the responses a platform page makes for itself; the connector never
 * issues a request. It never returns an end of list: only a connector, from page content, can set
 * `Page.exhausted`. `drained` is valid only after at least one captured response.
 */
export interface CaptureSession {
  /** Opens the page; `account` is the page-read account name or handle, null when it is not readable. */
  open(signal: AbortSignal): Promise<{ epoch: number; account?: string | null }>;
  /**
   * The next matching response after `afterSeq`; `drained` when a first-response read has nothing
   * more this run; `stalled` when nothing arrived in time, with `captured` the matching responses
   * seen this session.
   */
  next(
    afterSeq: number,
    signal: AbortSignal,
  ): Promise<{ response: CapturedResponse } | { drained: true } | { stalled: true; captured: number }>;
}

export class ConnectorError extends Error {
  readonly kind: ErrorKind;
  readonly status?: number;
  readonly retryAfterSec?: number;

  constructor(
    kind: ErrorKind,
    message: string,
    options?: { status?: number; retryAfterSec?: number },
  ) {
    super(message);
    this.name = 'ConnectorError';
    this.kind = kind;
    this.status = options?.status;
    this.retryAfterSec = options?.retryAfterSec;
  }
}

/**
 * One classification for every catch site. Connection failures are converted to
 * `ConnectorError('network')` at the source (the transports), so this stays narrow: a bare
 * `TypeError` is a programming error (null dereference, bad URL), not a network problem, and must
 * stay `unknown` so it stops retrying and shows the attention state. Only an `AbortSignal.timeout()`
 * rejection (TimeoutError) is a network kind here.
 */
export function toErrorKind(error: unknown): ErrorKind {
  if (error instanceof ConnectorError) return error.kind;
  if (error instanceof DOMException && error.name === 'TimeoutError') return 'network';
  return 'unknown';
}

export interface Connector {
  platform: NormalizedItem['platform'];
  account(signal: AbortSignal): Promise<{ name: string }>;
  getPage(cursor: string | null, signal: AbortSignal): Promise<Page>;
}
