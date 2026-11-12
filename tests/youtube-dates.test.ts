import { describe, expect, it } from 'vitest';
import { parseRelativeAge } from '@/connectors/youtube/dates';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 13, 12, 0, 0);

describe('parseRelativeAge (hl=en list text)', () => {
  it.each([
    ['3 weeks ago', 21 * DAY],
    ['1 year ago', 365 * DAY],
    ['5 months ago', 150 * DAY],
    ['2 days ago', 2 * DAY],
    ['Streamed 4 hours ago', 4 * HOUR],
    ['1 minute ago', MINUTE],
    ['30 seconds ago', 30_000],
    ['1 week ago', 7 * DAY],
    ['2 years ago', 730 * DAY],
  ])('%s is now minus the age', (text, age) => {
    expect(parseRelativeAge(text, NOW)).toBe(NOW - age);
  });

  it('ignores case and surrounding whitespace', () => {
    expect(parseRelativeAge('  Streamed 3 Weeks Ago ', NOW)).toBe(NOW - 21 * DAY);
  });

  it.each([
    ['Premieres in 2 days'],
    [''],
    ['vor 3 Wochen'],
    ['12K views'],
    ['Streamed'],
    ['3 weeks'],
    ['12345 days ago'],
  ])('returns null for %j', (text) => {
    expect(parseRelativeAge(text, NOW)).toBeNull();
  });
});
