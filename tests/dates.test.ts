import { describe, expect, it } from 'vitest';
import { dateLabel, fullDate, rel, syncedAgo } from '@/lib/dates';

const DAY = 86_400_000;
// Local noon, so day arithmetic never lands on a timezone boundary.
const NOW = new Date(2026, 10, 1, 12, 0, 0).getTime();
const ago = (days: number) => NOW - days * DAY;

describe('rel', () => {
  it('says today for the same day', () => {
    expect(rel(ago(0), NOW)).toBe('today');
  });

  it('says today for a date in the future', () => {
    expect(rel(NOW + DAY, NOW)).toBe('today');
  });

  it('says yesterday for one day', () => {
    expect(rel(ago(1), NOW)).toBe('yesterday');
  });

  it('counts days from 2 to 6', () => {
    expect(rel(ago(2), NOW)).toBe('2 days ago');
    expect(rel(ago(6), NOW)).toBe('6 days ago');
  });

  it('rounds weeks from 7 days and uses the singular for one week', () => {
    expect(rel(ago(7), NOW)).toBe('1 week ago');
    expect(rel(ago(10), NOW)).toBe('1 week ago');
    expect(rel(ago(11), NOW)).toBe('2 weeks ago');
    expect(rel(ago(59), NOW)).toBe('8 weeks ago');
  });

  it('counts whole elapsed days, not rounded ones', () => {
    const HOUR = DAY / 24;
    expect(rel(NOW - 13 * HOUR, NOW)).toBe('today');
    expect(rel(NOW - 36 * HOUR, NOW)).toBe('yesterday');
    expect(rel(NOW - 47 * HOUR, NOW)).toBe('yesterday');
    expect(rel(NOW - 49 * HOUR, NOW)).toBe('2 days ago');
  });

  it('switches to month and year at 60 days', () => {
    expect(rel(ago(60), NOW)).toBe('Sep 2026');
    expect(rel(new Date(2025, 2, 15, 12).getTime(), NOW)).toBe('Mar 2025');
  });
});

describe('dateLabel', () => {
  it('prefixes Posted for posted items', () => {
    expect(dateLabel({ dateKind: 'posted', sortDate: ago(3) }, NOW)).toBe('Posted 3 days ago');
  });

  it('prefixes Saved for saved items', () => {
    expect(dateLabel({ dateKind: 'saved', sortDate: ago(14) }, NOW)).toBe('Saved 2 weeks ago');
  });
});

describe('fullDate', () => {
  it('gives the long local date and time with plain spaces', () => {
    expect(fullDate(new Date(2026, 2, 4, 14, 15).getTime())).toBe('March 4, 2026 at 2:15 PM');
  });
});

describe('syncedAgo', () => {
  const SEC = 1000;
  const MIN = 60 * SEC;
  const HOUR = 60 * MIN;

  it('says just now under 60 seconds', () => {
    expect(syncedAgo(NOW, NOW)).toBe('just now');
    expect(syncedAgo(NOW - 59 * SEC, NOW)).toBe('just now');
  });

  it('says 1 min ago at exactly 60 seconds', () => {
    expect(syncedAgo(NOW - 60 * SEC, NOW)).toBe('1 min ago');
  });

  it('counts minutes up to 59', () => {
    expect(syncedAgo(NOW - 59 * MIN, NOW)).toBe('59 min ago');
  });

  it('says 1 hr ago at exactly 60 minutes', () => {
    expect(syncedAgo(NOW - 60 * MIN, NOW)).toBe('1 hr ago');
  });

  it('counts hours up to 23', () => {
    expect(syncedAgo(NOW - 23 * HOUR, NOW)).toBe('23 hr ago');
  });

  it('falls through to rel() words at 24 hours', () => {
    expect(syncedAgo(NOW - 24 * HOUR, NOW)).toBe('yesterday');
    expect(syncedAgo(NOW - 3 * 24 * HOUR, NOW)).toBe('3 days ago');
  });

  it('treats a time in the future as just now', () => {
    expect(syncedAgo(NOW + 5 * MIN, NOW)).toBe('just now');
  });
});
