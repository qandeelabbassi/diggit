/** Eval scoring. Pure: numbers in, numbers out. No I/O and no logging of query or item text. */

export function hitAt(ranked: string[], expected: string[], k: number): boolean {
  if (expected.length === 0) return false;
  const want = new Set(expected);
  return ranked.slice(0, k).some((id) => want.has(id));
}

/** 1 / rank of the best-ranked expected id; 0 when none is within the cutoff. */
export function reciprocalRank(ranked: string[], expected: string[], cutoff = 100): number {
  const want = new Set(expected);
  const limit = Math.min(cutoff, ranked.length);
  for (let i = 0; i < limit; i++) if (want.has(ranked[i] as string)) return 1 / (i + 1);
  return 0;
}

export interface RunResult {
  ranked: string[];
  /** Empty for a negative query (nothing in the library should match). */
  expected: string[];
}

export interface RunScore {
  positives: number;
  negatives: number;
  top3: number;
  top10: number;
  mrr: number;
  /** Share of negative queries that still returned something above the floor. */
  falsePositiveRate: number;
}

export function scoreRun(results: RunResult[]): RunScore {
  let positives = 0;
  let negatives = 0;
  let hit3 = 0;
  let hit10 = 0;
  let rr = 0;
  let fired = 0;
  for (const r of results) {
    if (r.expected.length === 0) {
      negatives += 1;
      if (r.ranked.length > 0) fired += 1;
      continue;
    }
    positives += 1;
    if (hitAt(r.ranked, r.expected, 3)) hit3 += 1;
    if (hitAt(r.ranked, r.expected, 10)) hit10 += 1;
    rr += reciprocalRank(r.ranked, r.expected);
  }
  return {
    positives,
    negatives,
    top3: positives === 0 ? 0 : hit3 / positives,
    top10: positives === 0 ? 0 : hit10 / positives,
    mrr: positives === 0 ? 0 : rr / positives,
    falsePositiveRate: negatives === 0 ? 0 : fired / negatives,
  };
}

/** A 0..1 share as a percentage with 1 decimal. */
export function formatPct(share: number): string {
  return `${(share * 100).toFixed(1)}%`;
}

export function formatMrr(mrr: number): string {
  return mrr.toFixed(3);
}
