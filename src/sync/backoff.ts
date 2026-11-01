/**
 * Pure back-off maths for the sync engine (SYNC-01, SYNC-05). All results are milliseconds.
 * A platform is never retried sooner than these say, and a hostile or buggy `Retry-After`
 * can neither shorten the schedule (0 and NaN are "absent") nor pin a platform forever.
 */

const BASE_MS = 60_000;
const MAX_MS = 3_600_000;
const JITTER = 0.1;
/** Longest wait a response header can ask for; anything above it is a bug or an attack. */
const MAX_HINT_MS = 24 * 3_600_000;

const BLOCKED_BASE_MS = 3_600_000;
const BLOCKED_MAX_MS = 6 * 3_600_000;

/**
 * Wait before retrying after a 429 or 5xx: max(Retry-After when finite and above 0,
 * 60 s * 2^(attempts-1) capped at 3600 s), plus up to 10% jitter.
 */
export function nextDelay(attempts: number, retryAfterSec: number | null | undefined, random: () => number): number {
  const exponent = Math.max(1, Math.floor(attempts)) - 1;
  const scheduled = Math.min(BASE_MS * 2 ** Math.min(exponent, 30), MAX_MS);
  const hint =
    typeof retryAfterSec === 'number' && Number.isFinite(retryAfterSec) && retryAfterSec > 0
      ? Math.min(retryAfterSec * 1000, MAX_HINT_MS)
      : 0;
  const jitter = Math.min(Math.max(random(), 0), 1) * JITTER;
  return Math.round(Math.max(hint, scheduled) * (1 + jitter));
}

/** Wait after Reddit has kept refusing a signed-in user: 1 h, doubling, capped at 6 h. */
export function blockedDelay(attempts: number): number {
  const exponent = Math.max(1, Math.floor(attempts)) - 1;
  return Math.min(BLOCKED_BASE_MS * 2 ** Math.min(exponent, 30), BLOCKED_MAX_MS);
}
