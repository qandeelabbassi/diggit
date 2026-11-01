import type { ErrorKind, RawResponse } from '@/connectors/types';

export type Classification = { kind: 'ok' } | { kind: ErrorKind; retryAfterSec?: number };

/** Seconds form only. A date, junk or a negative value is "absent"; 0 stays 0 here (the engine treats it as absent). */
function parseRetryAfter(value: string | null): number | undefined {
  if (value === null || !/^\d{1,9}$/.test(value.trim())) return undefined;
  return Number(value.trim());
}

function redirectedToLogin(res: RawResponse): boolean {
  if (!res.redirected) return false;
  try {
    return /^\/login(\/|$)/.test(new URL(res.url).pathname);
  } catch {
    return false;
  }
}

/**
 * Pure, table-driven: decide what a Reddit response means before anyone parses the body.
 * Escalation to `platform_blocked` needs history, so it lives in the sync engine.
 * A 200 that is not JSON is a login page or interstitial (`auth_required`), never `schema_changed`.
 */
export function classify(res: RawResponse): Classification {
  if (redirectedToLogin(res)) return { kind: 'auth_required' };
  if (res.status === 429) {
    return { kind: 'rate_limited', retryAfterSec: parseRetryAfter(res.header('retry-after')) };
  }
  if (res.status === 401 || res.status === 403) return { kind: 'auth_required' };
  if (res.status >= 500) {
    return { kind: 'network', retryAfterSec: parseRetryAfter(res.header('retry-after')) };
  }
  if (res.status !== 200) return { kind: 'unknown' };
  if (!/json/i.test(res.contentType)) return { kind: 'auth_required' };
  return { kind: 'ok' };
}
