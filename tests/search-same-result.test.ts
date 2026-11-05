import { describe, expect, it } from 'vitest';
import { sameResult } from '@/hooks/use-search';
import type { SearchResponse } from '@/messaging/protocol';

const response = (ids: string[], meaningOnly?: string[], total = ids.length): SearchResponse => ({
  queryId: 1,
  seq: 1,
  total,
  ids,
  terms: [],
  ...(meaningOnly ? { meaningOnly } : {}),
});

describe('sameResult (apply the meaning reply only when it changes what is on screen)', () => {
  it('is false when nothing is on screen yet', () => {
    expect(sameResult(null, response(['a']))).toBe(false);
  });

  it('is true for the same ids, the same Badge set and the same total', () => {
    expect(sameResult(response(['a', 'b']), response(['a', 'b'], []))).toBe(true);
    expect(sameResult(response(['a', 'b'], ['b']), response(['a', 'b'], ['b']))).toBe(true);
  });

  it('is false when the order, the Badge set or the total differs', () => {
    expect(sameResult(response(['a', 'b']), response(['b', 'a']))).toBe(false);
    expect(sameResult(response(['a', 'b']), response(['a', 'b'], ['b']))).toBe(false);
    expect(sameResult(response(['a', 'b'], ['a']), response(['a', 'b'], ['b']))).toBe(false);
    expect(sameResult(response(['a', 'b']), response(['a', 'b'], undefined, 3))).toBe(false);
    expect(sameResult(response(['a']), response(['a', 'b']))).toBe(false);
  });
});
