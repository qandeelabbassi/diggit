import { describe, expect, it } from 'vitest';
import { VOCABULARY, generateLibrary } from '@/demo/generator';
import { HybridEngine } from '@/search/engine';
import { computeMeaningOnly, DEFAULT_FUSE, rrf } from '@/search/fusion';

const NOW = Date.UTC(2026, 10, 1, 12);
const DIM = 384;
const FULL = process.env.BENCH_50K === '1';
const COUNT = FULL ? 50_000 : 10_000;
const QUERIES = 30;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pct = (xs: number[], p: number): number => {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] as number;
};

describe(`search latency at ${COUNT} items`, () => {
  it('keeps the keyword leg and the vector scan plus fusion inside budget', { timeout: 300_000 }, () => {
    const items = generateLibrary(COUNT, NOW);
    const engine = new HybridEngine(DIM, { floor: 0 });
    engine.add(items);

    const rand = mulberry32(42);
    const vec = new Float32Array(DIM);
    for (const item of items) {
      for (let d = 0; d < DIM; d++) vec[d] = rand() * 2 - 1;
      engine.upsertVector(item.id, vec);
    }
    expect(engine.vectors.size()).toBe(COUNT);

    // Short, prefix and four-word phrase queries from the generator vocabulary.
    const pick = (): string => VOCABULARY[Math.floor(rand() * VOCABULARY.length)] as string;
    const queries: string[] = [];
    for (let i = 0; i < QUERIES; i++) {
      const kind = i % 3;
      const w = pick();
      queries.push(kind === 0 ? w : kind === 1 ? w.slice(0, 3) : `${w} ${pick()} ${pick()} ${pick()}`);
    }
    const qvecs = queries.map(() => Array.from({ length: DIM }, () => rand() * 2 - 1));

    // Warm-up so JIT compilation is not measured.
    for (let i = 0; i < 3; i++) {
      engine.searchKeyword(queries[i] as string);
      engine.vectors.search(qvecs[i] as number[], DEFAULT_FUSE.meaningDepth, 0);
    }

    const kwMs: number[] = [];
    const scanMs: number[] = [];
    const fuseMs: number[] = [];
    for (let i = 0; i < QUERIES; i++) {
      const t0 = performance.now();
      const kw = engine.searchKeyword(queries[i] as string);
      const t1 = performance.now();
      const meaning = engine.vectors.search(qvecs[i] as number[], DEFAULT_FUSE.meaningDepth, 0);
      const t2 = performance.now();
      const fused = rrf(kw.ids, meaning, (id) => engine.keyword.sortDateOf(id), DEFAULT_FUSE);
      computeMeaningOnly(meaning, kw.idSet);
      const t3 = performance.now();
      expect(fused.length).toBeGreaterThan(0);
      kwMs.push(t1 - t0);
      scanMs.push(t2 - t1);
      fuseMs.push(t3 - t2);
    }
    const both = scanMs.map((s, i) => s + (fuseMs[i] as number));

    const row = (name: string, xs: number[]): string =>
      `${String(COUNT).padStart(6)} | ${name.padEnd(14)} | p50 ${pct(xs, 0.5).toFixed(2).padStart(7)} ms | p95 ${pct(xs, 0.95).toFixed(2).padStart(7)} ms`;
    // process.stdout is not intercepted by the reporter, so the table always reaches the run output.
    process.stdout.write(
      [
        `search-bench (${QUERIES} warm queries, dim ${DIM})`,
        row('keyword', kwMs),
        row('scan', scanMs),
        row('fusion', fuseMs),
        row('scan+fusion', both),
      ].join('\n') + '\n',
    );

    if (FULL) {
      expect(pct(scanMs, 0.5)).toBeLessThanOrEqual(120);
    } else {
      expect(pct(kwMs, 0.5)).toBeLessThanOrEqual(100);
      expect(pct(both, 0.5)).toBeLessThanOrEqual(30);
    }
  });
});
