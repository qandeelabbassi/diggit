import { describe, expect, it } from 'vitest';
import { blockedDelay, nextDelay } from '@/sync/backoff';

const SEC = 1000;

describe('nextDelay', () => {
  it('starts at 60 s with up to 10% jitter', () => {
    expect(nextDelay(1, null, () => 0)).toBe(60 * SEC);
    expect(nextDelay(1, null, () => 1)).toBe(66 * SEC);
    const mid = nextDelay(1, null, () => 0.5);
    expect(mid).toBeGreaterThanOrEqual(60 * SEC);
    expect(mid).toBeLessThanOrEqual(66 * SEC);
  });

  it('doubles per attempt and caps at 3600 s plus jitter', () => {
    expect(nextDelay(2, null, () => 0)).toBe(120 * SEC);
    expect(nextDelay(7, null, () => 0)).toBe(3600 * SEC);
    expect(nextDelay(50, null, () => 1)).toBe(3960 * SEC);
  });

  it('treats a Retry-After of 0 or NaN as absent, for the same random', () => {
    for (const random of [() => 0, () => 0.37, () => 1]) {
      expect(nextDelay(1, 0, random)).toBe(nextDelay(1, null, random));
      expect(nextDelay(1, Number.NaN, random)).toBe(nextDelay(1, null, random));
      expect(nextDelay(1, -5, random)).toBe(nextDelay(1, null, random));
      expect(nextDelay(1, Number.POSITIVE_INFINITY, random)).toBe(nextDelay(1, null, random));
    }
  });

  it('honours a Retry-After longer than the schedule', () => {
    expect(nextDelay(1, 120, () => 0)).toBeGreaterThanOrEqual(120 * SEC);
    expect(nextDelay(1, 120, () => 0)).toBe(120 * SEC);
  });

  it('keeps the schedule when Retry-After is shorter', () => {
    expect(nextDelay(3, 10, () => 0)).toBe(240 * SEC);
  });

  it('caps an absurd Retry-After at 24 h', () => {
    expect(nextDelay(1, 999_999_999, () => 0)).toBe(24 * 3600 * SEC);
  });
});

describe('blockedDelay', () => {
  it('starts at 1 h, doubles, and caps at 6 h', () => {
    expect(blockedDelay(1)).toBe(3600 * SEC);
    expect(blockedDelay(2)).toBe(7200 * SEC);
    expect(blockedDelay(3)).toBe(14_400 * SEC);
    expect(blockedDelay(4)).toBe(21_600 * SEC);
    expect(blockedDelay(20)).toBe(21_600 * SEC);
  });
});
