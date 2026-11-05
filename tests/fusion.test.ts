import { describe, expect, it } from 'vitest';
import { computeMeaningOnly, DEFAULT_FUSE, rrf } from '@/search/fusion';
import { noopReranker, withTimeout } from '@/search/rerank';

const noDates = (): number => 0;

describe('rrf', () => {
  it('ranks an id found by both legs first, each id once', () => {
    const out = rrf(['a', 'b'], [{ id: 'b' }, { id: 'c' }], noDates);
    expect(out[0]).toBe('b');
    expect([...out].sort()).toEqual(['a', 'b', 'c']);
  });

  it('breaks equal scores by sortDate desc then id asc, deterministically', () => {
    const dates: Record<string, number> = { a: 5, b: 9, c: 9 };
    // keyword rank 1 for 'a' and meaning rank 1 for 'b' score the same; 'c' ties with none above.
    const out = rrf(['a'], [{ id: 'b' }], (id) => dates[id] as number);
    expect(out).toEqual(['b', 'a']);
    const tie = rrf(['c'], [{ id: 'b' }], (id) => dates[id] as number);
    expect(tie).toEqual(['b', 'c']);
    expect(rrf(['c'], [{ id: 'b' }], (id) => dates[id] as number)).toEqual(tie);
  });

  it('returns only the keyword order when the meaning leg is empty', () => {
    expect(rrf(['x', 'y', 'z'], [], noDates)).toEqual(['x', 'y', 'z']);
  });

  it('honours the weights', () => {
    const heavy = { ...DEFAULT_FUSE, wMeaning: 3 };
    expect(rrf(['a'], [{ id: 'b' }], noDates, heavy)[0]).toBe('b');
  });

  it('only looks at the configured depths', () => {
    const kw = Array.from({ length: 150 }, (_, i) => `k${i}`);
    expect(rrf(kw, [], noDates)).toHaveLength(100);
  });
});

describe('computeMeaningOnly', () => {
  it('lists meaning ids absent from the full keyword set, in meaning order', () => {
    expect(computeMeaningOnly([{ id: 'c' }, { id: 'a' }, { id: 'd' }], new Set(['a', 'b']))).toEqual(['c', 'd']);
  });

  it('is empty when every meaning id is also a keyword hit', () => {
    expect(computeMeaningOnly([{ id: 'a' }], new Set(['a']))).toEqual([]);
  });
});

describe('reranker slot', () => {
  const cands = [
    { id: 'a', text: 'A' },
    { id: 'b', text: 'B' },
  ];

  it('noopReranker returns the input order, and [] for []', async () => {
    expect(await noopReranker.rerank('q', cands)).toEqual(['a', 'b']);
    expect(await noopReranker.rerank('q', [])).toEqual([]);
  });

  it('withTimeout falls back to the input order on throw', async () => {
    const bad = withTimeout({ rerank: () => Promise.reject(new Error('boom')) }, 50);
    expect(await bad.rerank('q', cands)).toEqual(['a', 'b']);
    const syncThrow = withTimeout(
      {
        rerank: () => {
          throw new Error('boom');
        },
      },
      50,
    );
    expect(await syncThrow.rerank('q', cands)).toEqual(['a', 'b']);
  });

  it('withTimeout falls back to the input order on timeout and passes through a fast answer', async () => {
    const slow = withTimeout({ rerank: () => new Promise((r) => setTimeout(() => r(['b', 'a']), 200)) }, 20);
    expect(await slow.rerank('q', cands)).toEqual(['a', 'b']);
    const fast = withTimeout({ rerank: () => Promise.resolve(['b', 'a']) }, 200);
    expect(await fast.rerank('q', cands)).toEqual(['b', 'a']);
  });
});
