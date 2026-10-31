import type { Item } from '@/db/db';

// RED baseline: the exports exist so the tests fail on their assertions, not on import.
export const VOCABULARY: string[] = [];
export const RARE_WORD = 'zephyrwick';
export const NONSENSE_WORD = 'qzxvjkw';

export function generateLibrary(count: number, now: number, seed = 20261031): Item[] {
  void count;
  void now;
  void seed;
  return [];
}
