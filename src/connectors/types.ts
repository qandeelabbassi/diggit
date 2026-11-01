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
}

export interface Page {
  items: NormalizedItem[];
  /** Cursor for the next page, or null when the listing is exhausted. */
  next: string | null;
  /** Children the platform returned, including ones skipped as unusable. */
  childCount: number;
  skipped: number;
  rateHint?: { remaining: number; resetSec: number };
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
 * One classification for every catch site. `fetch()` rejects with a TypeError when offline or on a
 * DNS/connection failure, and an `AbortSignal.timeout()` rejects with a TimeoutError; both are the
 * `network` kind (retried with back-off), not `unknown`.
 */
export function toErrorKind(error: unknown): ErrorKind {
  if (error instanceof ConnectorError) return error.kind;
  if (error instanceof TypeError) return 'network';
  if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return 'network';
  }
  return 'unknown';
}

export interface Connector {
  platform: NormalizedItem['platform'];
  account(signal: AbortSignal): Promise<{ name: string }>;
  getPage(cursor: string | null, signal: AbortSignal): Promise<Page>;
}
