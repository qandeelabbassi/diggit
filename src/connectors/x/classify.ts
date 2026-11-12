import type { ErrorKind } from '@/connectors/types';

export type Classification = { kind: 'ok' } | { kind: ErrorKind; retryAfterSec?: number };

/** The part of a captured response this table reads. `rateReset` is the page's own header, epoch seconds. */
export interface CapturedStatus {
  status: number;
  rateReset?: unknown;
}

/**
 * Seconds until X's reset time. Only a finite epoch-seconds value in the future makes a hint; a
 * past, missing or junk value is "absent" and the engine falls back to its own back-off.
 */
function secondsUntilReset(rateReset: unknown, nowMs: number): number | undefined {
  const reset =
    typeof rateReset === 'number'
      ? rateReset
      : typeof rateReset === 'string' && /^\d{1,12}$/.test(rateReset.trim())
        ? Number(rateReset.trim())
        : Number.NaN;
  if (!Number.isFinite(reset)) return undefined;
  const seconds = Math.ceil(reset - nowMs / 1000);
  return seconds > 0 ? seconds : undefined;
}

/**
 * Pure, table-driven: decide what a captured Bookmarks response means before anyone parses the
 * body. Escalation to `platform_blocked` needs history, so it lives in the sync engine.
 */
export function classifyCaptured(response: CapturedStatus, nowMs: number): Classification {
  const { status } = response;
  if (status === 429) {
    return { kind: 'rate_limited', retryAfterSec: secondsUntilReset(response.rateReset, nowMs) };
  }
  if (status === 401 || status === 403) return { kind: 'auth_required' };
  if (status >= 500) return { kind: 'network' };
  if (status !== 200) return { kind: 'unknown' };
  return { kind: 'ok' };
}
