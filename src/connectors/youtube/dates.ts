/**
 * YouTube's lists never expose an absolute date, only "3 weeks ago" (asked for in English with
 * hl=en). The age is turned back into an approximate posted date; anything that is not exactly that
 * shape is not guessed at, and the caller falls back to the first-seen time.
 */

const SECOND = 1000;
const UNIT_MS: Record<string, number> = {
  second: SECOND,
  minute: 60 * SECOND,
  hour: 3600 * SECOND,
  day: 86_400 * SECOND,
  week: 7 * 86_400 * SECOND,
  // Calendar months and years are not fixed; the label is "about", so 30 and 365 days are honest enough.
  month: 30 * 86_400 * SECOND,
  year: 365 * 86_400 * SECOND,
};

const AGE = /^(?:streamed\s+)?(\d{1,4})\s+(second|minute|hour|day|week|month|year)s?\s+ago$/i;

/** Epoch ms for an English "N units ago" (optionally "Streamed ..."), or null when the text is anything else. */
export function parseRelativeAge(text: string, now: number): number | null {
  const match = AGE.exec(text.trim());
  if (match === null) return null;
  const unit = UNIT_MS[match[2]!.toLowerCase()];
  if (unit === undefined) return null;
  return now - Number(match[1]) * unit;
}
