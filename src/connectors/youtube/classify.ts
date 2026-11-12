import type { ErrorKind } from '@/connectors/types';

export type Classification = { kind: 'ok' } | { kind: ErrorKind; retryAfterSec?: number; message?: string };

/** The part of a first-page transport result the table reads. */
export interface FirstPageSignals {
  status: number;
  redirected?: boolean;
  url?: string;
  retryAfterSec?: number;
  ytcfg?: unknown;
}

/** The part of a browse transport result the table reads. */
export interface BrowseSignals {
  status: number;
  redirected?: boolean;
  blocked?: string;
  retryAfterSec?: number;
}

export type BrowseVerdict = Classification | { kind: 'refused' };

/** The consent interstitial is its own sentence in the UI, so it travels as the error message. */
export const CONSENT_MESSAGE = 'youtube-consent';

function retryAfter(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : undefined;
}

function isConsentUrl(url: string | undefined): boolean {
  if (url === undefined) return false;
  try {
    const host = new URL(url).hostname;
    return host === 'consent.youtube.com' || host.endsWith('.consent.youtube.com');
  } catch {
    return false;
  }
}

function loggedOut(ytcfg: unknown): boolean {
  return typeof ytcfg === 'object' && ytcfg !== null && (ytcfg as { LOGGED_IN?: unknown }).LOGGED_IN === false;
}

/**
 * Pure, table-driven: decide what a list page means before anyone parses it. Every run re-reads
 * both first pages, so a real logout is always reported here and never mistaken for a refused
 * continuation. A redirect (the transport asks for `redirect: 'manual'`, so a bounce to a sign-in or
 * consent page surfaces as status 0) means "logged out or asked to accept terms".
 */
export function classifyFirstPage(res: FirstPageSignals): Classification {
  if (res.redirected === true || res.status === 0) {
    return isConsentUrl(res.url)
      ? { kind: 'auth_required', message: CONSENT_MESSAGE }
      : { kind: 'auth_required' };
  }
  if (res.status === 429) return { kind: 'rate_limited', retryAfterSec: retryAfter(res.retryAfterSec) };
  if (res.status === 401 || res.status === 403) return { kind: 'auth_required' };
  if (res.status >= 500) return { kind: 'network', retryAfterSec: retryAfter(res.retryAfterSec) };
  if (res.status !== 200) return { kind: 'unknown' };
  if (loggedOut(res.ytcfg)) return { kind: 'auth_required' };
  return { kind: 'ok' };
}

/**
 * A continuation is refused when no request was made (`blocked`), the answer bounced, or YouTube
 * answered 400, 401 or 403. Never an error: the page the connector already read stays valid.
 */
export function isContinuationRefused(res: BrowseSignals): boolean {
  return (
    res.blocked !== undefined ||
    res.redirected === true ||
    res.status === 0 ||
    res.status === 400 ||
    res.status === 401 ||
    res.status === 403
  );
}

/** Browse answers: refused is its own verdict; 429, 5xx and anything unexpected keep their meaning. */
export function classifyBrowse(res: BrowseSignals): BrowseVerdict {
  if (isContinuationRefused(res)) return { kind: 'refused' };
  if (res.status === 429) return { kind: 'rate_limited', retryAfterSec: retryAfter(res.retryAfterSec) };
  if (res.status >= 500) return { kind: 'network', retryAfterSec: retryAfter(res.retryAfterSec) };
  if (res.status !== 200) return { kind: 'unknown' };
  return { kind: 'ok' };
}
