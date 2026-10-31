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

/** `Posted {when}` or `Saved {when}`, by the item's `dateKind`. */
export function dateLabel(item: Pick<Item, 'dateKind' | 'sortDate'>, now: number): string {
  return `${item.dateKind === 'posted' ? 'Posted' : 'Saved'} ${rel(item.sortDate, now)}`;
}

/** Full local date and time for the date tooltip, e.g. `March 4, 2026 at 2:15 PM`. */
export function fullDate(sortDate: number): string {
  // Recent ICU versions put a narrow no-break space before AM/PM: normalise it to a plain space.
  return longDate.format(sortDate).replace(/\u202f/g, ' ');
}
