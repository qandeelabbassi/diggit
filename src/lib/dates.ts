import type { Item } from '@/db/db';

const DAY_MS = 86_400_000;
const monthYear = new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric' });
const longDate = new Intl.DateTimeFormat('en', { dateStyle: 'long', timeStyle: 'short' });

/**
 * Relative date per the UI-SPEC Date rule (the sketch's `rel()`): whole days since the item date,
 * `today`, `yesterday`, `N days ago` (2-6), `N week(s) ago` (7-59, rounded; `1 week ago` singular), otherwise `Mon YYYY`.
 */
export function rel(sortDate: number, now: number): string {
  const days = Math.floor((now - sortDate) / DAY_MS);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  if (days < 60) {
    const weeks = Math.round(days / 7);
    return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} ago`;
  }
  return monthYear.format(sortDate);
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

/**
 * Relative time of a sync (SYNC-03): under 60 s `just now`, 1-59 min `N min ago`, 1-23 h `N hr ago`,
 * beyond that the `rel()` words. A time in the future reads as `just now`.
 */
export function syncedAgo(at: number, now: number): string {
  const elapsed = now - at;
  if (elapsed < MINUTE_MS) return 'just now';
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)} min ago`;
  if (elapsed < 24 * HOUR_MS) return `${Math.floor(elapsed / HOUR_MS)} hr ago`;
  return rel(at, now);
}

/** `Posted {when}` or `Saved {when}`, by the item's `dateKind`. */
export function dateLabel(item: Pick<Item, 'dateKind' | 'sortDate'>, now: number): string {
  return `${item.dateKind === 'posted' ? 'Posted' : 'Saved'} ${rel(item.sortDate, now)}`;
}

const dayOnly = new Intl.DateTimeFormat('en', { dateStyle: 'long' });

/** Long date without a time, e.g. `March 4, 2026`: the tooltip of an approximate (YouTube) date. */
export function aboutDate(sortDate: number): string {
  return dayOnly.format(sortDate);
}

/** Full local date and time for the date tooltip, e.g. `March 4, 2026 at 2:15 PM`. */
export function fullDate(sortDate: number): string {
  // Recent ICU versions put a narrow no-break space before AM/PM: normalise it to a plain space.
  return longDate.format(sortDate).replace(/\u202f/g, ' ');
}
