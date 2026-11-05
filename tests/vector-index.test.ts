import { describe, expect, it } from 'vitest';
import { VectorIndex } from '@/search/vector-index';

describe('VectorIndex', () => {
  it('returns an id with cosine 1 for its own vector', () => {
    const v = new VectorIndex(4);
    v.upsert('a', [1, 2, 3, 4]);
    v.upsert('b', [4, 3, 2, 1]);
    const [top] = v.search([1, 2, 3, 4], 2, 0);
    expect(top?.id).toBe('a');
    expect(top?.score).toBeCloseTo(1, 5);
  });

  it('normalises on write so magnitude does not matter', () => {
    const v = new VectorIndex(2);
    v.upsert('big', [1000, 0]);
    v.upsert('small', [0, 0.001]);
    const r = v.search([1, 0], 2, -1);
    expect(r[0]).toMatchObject({ id: 'big' });
    expect(r[0]?.score).toBeCloseTo(1, 5);
  });

  it('removes by swapping with the last row and never returns the removed id', () => {
    const v = new VectorIndex(2);
    v.upsert('a', [1, 0]);
    v.upsert('b', [0, 1]);
    v.upsert('c', [1, 1]);
    v.remove('a');
    expect(v.size()).toBe(2);
    expect(v.has('a')).toBe(false);
    expect(v.search([1, 0], 5, -1).map((r) => r.id)).not.toContain('a');
    expect(v.search([0, 1], 1, 0)[0]?.id).toBe('b');
    expect(v.search([1, 1], 1, 0)[0]?.id).toBe('c');
    v.remove('missing');
    expect(v.size()).toBe(2);
  });

  it('keeps every row after growing past capacity', () => {
    const v = new VectorIndex(3, 2);
    for (let i = 0; i < 50; i++) v.upsert(`id${i}`, [i + 1, 1, 0.5]);
    expect(v.size()).toBe(50);
    expect(v.search([50, 1, 0.5], 1, 0)[0]?.id).toBe('id49');
    expect(v.search([1, 1, 0.5], 1, 0)[0]?.id).toBe('id0');
  });

  it('replaces in place when upserting an existing id', () => {
    const v = new VectorIndex(2);
    v.upsert('a', [1, 0]);
    v.upsert('a', [0, 1]);
    expect(v.size()).toBe(1);
    expect(v.search([0, 1], 1, 0.9)[0]?.id).toBe('a');
  });

  it('keeps a score exactly at the floor and drops one 1e-6 below it', () => {
    const v = new VectorIndex(2);
    v.upsert('a', [1, 0]);
    const q = [1, 0];
    const exact = v.search(q, 1, 0)[0]?.score as number;
    expect(v.search(q, 1, exact)).toHaveLength(1);
    expect(v.search(q, 1, exact + 1e-6)).toHaveLength(0);
  });

  it('returns the top k sorted by score desc then id asc', () => {
    const v = new VectorIndex(2);
    v.upsert('z', [1, 0]);
    v.upsert('y', [1, 0]);
    v.upsert('m', [1, 0.5]);
    v.upsert('far', [0, 1]);
    const r = v.search([1, 0], 3, 0);
    expect(r.map((x) => x.id)).toEqual(['y', 'z', 'm']);
  });

  it('works with a dimension that is not a multiple of 4', () => {
    const v = new VectorIndex(7);
    v.upsert('a', [1, 1, 1, 1, 1, 1, 1]);
    expect(v.search([1, 1, 1, 1, 1, 1, 1], 1, 0)[0]?.score).toBeCloseTo(1, 5);
  });

  it('throws on a wrong-length or non-finite vector', () => {
    const v = new VectorIndex(4);
    expect(() => v.upsert('a', [1, 2, 3])).toThrow();
    expect(() => v.upsert('a', [1, 2, 3, Number.NaN])).toThrow();
    expect(() => v.search([1, 2], 1, 0)).toThrow();
  });

  it('clear empties the index', () => {
    const v = new VectorIndex(2);
    v.upsert('a', [1, 0]);
    v.clear();
    expect(v.size()).toBe(0);
    expect(v.search([1, 0], 1, -1)).toEqual([]);
  });
});
