import { describe, expect, it } from 'vitest';
import { formatMrr, formatPct, hitAt, reciprocalRank, scoreRun } from '@/eval/metrics';
import { rerankVerdict, selectModel, splitQueries, tuneGrid, type Candidate } from '@/eval/select';

describe('hitAt / reciprocalRank', () => {
  it('hits when the expected id is within the first k', () => {
    expect(hitAt(['x', 'y', 'z'], ['z'], 3)).toBe(true);
    expect(hitAt(['x', 'y', 'z'], ['z'], 2)).toBe(false);
  });

  it('hits when ANY expected id is in the first k and uses the best-ranked one', () => {
    expect(hitAt(['x', 'y', 'z'], ['q', 'y'], 2)).toBe(true);
    expect(reciprocalRank(['x', 'y', 'z'], ['z', 'y'])).toBe(1 / 2);
    expect(reciprocalRank(['x', 'y', 'z'], ['x'])).toBe(1);
  });

  it('is false / 0 for an empty list or no expected id', () => {
    expect(hitAt([], ['a'], 3)).toBe(false);
    expect(hitAt(['a'], [], 3)).toBe(false);
    expect(reciprocalRank([], ['a'])).toBe(0);
  });

  it('gives reciprocal rank 0 beyond rank 100', () => {
    const ranked = Array.from({ length: 101 }, (_, i) => `i${i}`);
    expect(reciprocalRank(ranked, ['i99'])).toBe(1 / 100);
    expect(reciprocalRank(ranked, ['i100'])).toBe(0);
  });
});

describe('scoreRun', () => {
  const results = [
    { ranked: ['a', 'b', 'c'], expected: ['a'] },
    { ranked: ['x', 'y', 'b'], expected: ['b'] },
    { ranked: ['p', 'q', 'r', 's'], expected: ['s'] },
    { ranked: ['k'], expected: ['zzz'] },
    { ranked: ['n1'], expected: [] },
    { ranked: [], expected: [] },
  ];

  it('excludes negatives from hit rates and MRR and reports a false-positive rate', () => {
    const r = scoreRun(results);
    expect(r.positives).toBe(4);
    expect(r.negatives).toBe(2);
    expect(r.top3).toBeCloseTo(2 / 4, 10);
    expect(r.top10).toBeCloseTo(3 / 4, 10);
    expect(r.mrr).toBeCloseTo((1 + 1 / 3 + 1 / 4 + 0) / 4, 10);
    expect(r.falsePositiveRate).toBeCloseTo(1 / 2, 10);
  });

  it('handles a run with no negatives or no positives', () => {
    expect(scoreRun([{ ranked: ['a'], expected: ['a'] }]).falsePositiveRate).toBe(0);
    const none = scoreRun([{ ranked: [], expected: [] }]);
    expect(none.positives).toBe(0);
    expect(none.top3).toBe(0);
    expect(none.mrr).toBe(0);
  });

  it('formats percentages to 1 decimal and MRR to 3 decimals', () => {
    expect(formatPct(0.3333)).toBe('33.3%');
    expect(formatPct(1)).toBe('100.0%');
    expect(formatMrr(0.33333)).toBe('0.333');
    expect(formatMrr(1)).toBe('1.000');
  });
});

describe('selectModel', () => {
  const c = (key: string, top3: number, wasmQueryMs: number, packageMb: number): Candidate => ({
    key,
    top3,
    wasmQueryMs,
    packageMb,
  });

  it('ships a smaller candidate within fewer than 3.0 points of the leader', () => {
    expect(selectModel([c('big', 60, 20, 100), c('small', 57.5, 20, 40)])?.key).toBe('small');
  });

  it('keeps the leader at exactly 3.0 points', () => {
    expect(selectModel([c('big', 60, 20, 100), c('small', 57, 20, 40)])?.key).toBe('big');
    expect(selectModel([c('big', 60.1, 20, 100), c('small', 57.1, 20, 40)])?.key).toBe('big');
  });

  it('accepts a faster candidate within the margin', () => {
    expect(selectModel([c('slow', 60, 40, 50), c('fast', 58, 15, 50)])?.key).toBe('fast');
  });

  it('does not let a bigger and slower candidate displace the leader', () => {
    expect(selectModel([c('lead', 60, 20, 40), c('other', 59, 30, 80)])?.key).toBe('lead');
  });

  it('makes candidates over 50 ms WASM query latency ineligible', () => {
    expect(selectModel([c('lead', 70, 51, 40), c('ok', 60, 20, 60)])?.key).toBe('ok');
    expect(selectModel([c('a', 70, 50, 40)])?.key).toBe('a');
  });

  it('returns null when nothing is eligible or the list is empty', () => {
    expect(selectModel([c('a', 70, 51, 40), c('b', 60, 90, 60)])).toBeNull();
    expect(selectModel([])).toBeNull();
  });

  it('prefers the smaller package, then the faster, on equal top-3', () => {
    expect(selectModel([c('a', 60, 20, 80), c('b', 60, 30, 40)])?.key).toBe('b');
    expect(selectModel([c('a', 60, 30, 40), c('b', 60, 20, 40)])?.key).toBe('b');
  });
});

describe('rerankVerdict', () => {
  it('ships at +5.0 points and 300 ms', () => {
    expect(rerankVerdict(5, 300)).toBe('ship');
  });
  it('asks the user at +5.0 points when latency exceeds 300 ms', () => {
    expect(rerankVerdict(5, 301)).toBe('ask-user');
  });
  it('does not ship below +5 points whatever the latency', () => {
    expect(rerankVerdict(4.9, 100)).toBe('no-ship');
    expect(rerankVerdict(4.9, 900)).toBe('no-ship');
  });
});

describe('splitQueries / tuneGrid', () => {
  const queries = Array.from({ length: 20 }, (_, i) => `q${i}`);

  it('splits 70/30 deterministically for a seed', () => {
    const a = splitQueries(queries, 7);
    const b = splitQueries(queries, 7);
    expect(a).toEqual(b);
    expect(a.train).toHaveLength(14);
    expect(a.heldOut).toHaveLength(6);
    expect([...a.train, ...a.heldOut].sort()).toEqual([...queries].sort());
    expect(splitQueries(queries, 8).train).not.toEqual(a.train);
  });

  it('returns null for an empty query set', () => {
    expect(tuneGrid({ queries: [], evaluate: () => 1, floors: [0.1, 0.2] })).toBeNull();
  });

  it('picks the centre of the best plateau and reports train and held-out scores', () => {
    // Score is 1 on wKeyword 1..1.5 x floors 0.2..0.4, lower elsewhere.
    const evaluate = (p: { wKeyword: number; floor: number }): number =>
      p.wKeyword >= 1 && p.wKeyword <= 1.5 && p.floor >= 0.2 && p.floor <= 0.4 ? 1 : 0.5;
    const r = tuneGrid({ queries, evaluate, floors: [0.1, 0.2, 0.3, 0.4, 0.5] });
    expect(r).not.toBeNull();
    expect(r?.best.floor).toBe(0.3);
    expect(r?.best.wMeaning).toBe(1);
    expect([1, 1.5]).toContain(r?.best.wKeyword);
    expect(r?.plateau).toHaveLength(6);
    expect(r?.trainScore).toBe(1);
    expect(r?.heldOutScore).toBe(1);
  });

  it('breaks ties toward wKeyword = 1 and then the lower floor', () => {
    const flat = tuneGrid({ queries, evaluate: () => 0.5, floors: [0.1, 0.2] });
    expect(flat?.best.wKeyword).toBe(1);
    expect(flat?.best.floor).toBe(0.1);
  });

  it('treats a single best point as its own plateau', () => {
    const evaluate = (p: { wKeyword: number; floor: number }): number =>
      p.wKeyword === 2 && p.floor === 0.5 ? 0.9 : 0.5;
    const r = tuneGrid({ queries, evaluate, floors: [0.1, 0.3, 0.5] });
    expect(r?.best).toMatchObject({ wKeyword: 2, floor: 0.5 });
    expect(r?.plateau).toHaveLength(1);
  });
});
