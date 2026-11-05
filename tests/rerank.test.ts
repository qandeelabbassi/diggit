// The re-rank slot (QUAL-04, D-12). The user decided NOT to ship a re-ranker (03-EVAL.md `## Decision`: best gain
// +2.3 points, below the +5 gate), so the configured Reranker is the no-op. These tests prove the slot is still
// on the live path: the semantic pipeline calls the configured Reranker exactly once with the top-N fused ids,
// a slow or throwing Reranker leaves the fused order unchanged, and with the no-op the order equals the fused one.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Item } from '@/db/db';
import { HybridEngine } from '@/search/engine';
import { RERANK_BUDGET_MS, RERANK_TOP_N, noopReranker, type Reranker } from '@/search/rerank';

let counter = 0;
function make(over: Partial<Item> & { text: string }): Item {
  counter += 1;
  return {
    id: over.id ?? `x:r${counter}`,
    platform: 'x',
    author: 'Someone Else',
    url: '/app.html',
    dateKind: 'saved',
    sortDate: 1_000_000 + counter,
    isDemo: 1,
    ...over,
  };
}

/** 30 items whose vectors fan out from the query direction (1, 0), so the meaning order is x:m0, x:m1, ... */
function library(reranker?: Reranker, budget?: number): HybridEngine {
  const engine = new HybridEngine(2, { floor: 0.1, ...(reranker ? { reranker } : {}), ...(budget === undefined ? {} : { rerankBudgetMs: budget }) });
  const items: Item[] = [];
  for (let i = 0; i < 30; i++) items.push(make({ id: `x:m${i}`, text: `note number ${i} about gardening` }));
  engine.add(items);
  for (let i = 0; i < 30; i++) {
    const angle = (i / 30) * (Math.PI / 3);
    engine.upsertVector(`x:m${i}`, [Math.cos(angle), Math.sin(angle)]);
  }
  return engine;
}

const textOf = (id: string): string => `text of ${id}`;

describe('re-rank slot', () => {
  it('is the no-op by default', () => {
    expect(new HybridEngine(2).reranker).toBe(noopReranker);
  });

  it('calls the configured Reranker exactly once per semantic query, with the top-N fused ids', async () => {
    const calls: { query: string; ids: string[] }[] = [];
    const spy: Reranker = {
      rerank: (query, candidates) => {
        calls.push({ query, ids: candidates.map((c) => c.id) });
        return Promise.resolve(candidates.map((c) => c.id));
      },
    };
    const engine = library(spy);
    const keyword = engine.searchKeyword('zzzz unmatched');
    const fused = engine.searchMeaning([1, 0], keyword, {}).ids;
    expect(fused.length).toBeGreaterThan(RERANK_TOP_N);
    calls.length = 0;
    const out = await engine.searchMeaningReranked('half memory', [1, 0], keyword, { textOf });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.query).toBe('half memory');
    expect(calls[0]!.ids).toEqual(fused.slice(0, RERANK_TOP_N));
    expect(out.ids).toEqual(fused);
  });

  it('hands the Reranker the text of each candidate', async () => {
    let seen: { id: string; text: string }[] = [];
    const engine = library({
      rerank: (_q, candidates) => {
        seen = candidates;
        return Promise.resolve(candidates.map((c) => c.id));
      },
    });
    await engine.searchMeaningReranked('q', [1, 0], engine.searchKeyword('zzzz unmatched'), { textOf });
    expect(seen[0]).toEqual({ id: 'x:m0', text: 'text of x:m0' });
  });

  it('applies the order a Reranker returns to the head and keeps the tail', async () => {
    const reverse: Reranker = { rerank: (_q, c) => Promise.resolve(c.map((x) => x.id).reverse()) };
    const engine = library(reverse);
    const keyword = engine.searchKeyword('zzzz unmatched');
    const fused = engine.searchMeaning([1, 0], keyword, {}).ids;
    const out = await engine.searchMeaningReranked('q', [1, 0], keyword, { textOf });
    expect(out.ids).toEqual([...fused.slice(0, RERANK_TOP_N).reverse(), ...fused.slice(RERANK_TOP_N)]);
  });

  it('keeps the fused order when the Reranker is slower than its budget', async () => {
    const never: Reranker = { rerank: () => new Promise<string[]>(() => undefined) };
    const engine = library(never, 20);
    const keyword = engine.searchKeyword('zzzz unmatched');
    const fused = engine.searchMeaning([1, 0], keyword, {}).ids;
    const started = Date.now();
    const out = await engine.searchMeaningReranked('q', [1, 0], keyword, { textOf });
    expect(out.ids).toEqual(fused);
    expect(Date.now() - started).toBeLessThan(RERANK_BUDGET_MS * 3);
  });

  it('keeps the fused order when the Reranker throws', async () => {
    const boom: Reranker = { rerank: () => Promise.reject(new Error('model failed')) };
    const engine = library(boom);
    const keyword = engine.searchKeyword('zzzz unmatched');
    const fused = engine.searchMeaning([1, 0], keyword, {}).ids;
    expect((await engine.searchMeaningReranked('q', [1, 0], keyword, { textOf })).ids).toEqual(fused);
  });

  it('with the no-op Reranker the final order equals the fused order, meaningOnly included', async () => {
    const engine = library();
    const keyword = engine.searchKeyword('zzzz unmatched');
    const fused = engine.searchMeaning([1, 0], keyword, {});
    expect(await engine.searchMeaningReranked('q', [1, 0], keyword, { textOf })).toEqual(fused);
  });

  it('does not run when there is no meaning leg: keyword mode, no query vector, or no hits', async () => {
    let called = 0;
    const engine = library({
      rerank: (_q, c) => {
        called += 1;
        return Promise.resolve(c.map((x) => x.id));
      },
    });
    const keyword = engine.searchKeyword('gardening');
    await engine.searchMeaningReranked('q', [1, 0], keyword, { mode: 'keyword', textOf });
    await engine.searchMeaningReranked('q', null, keyword, { textOf });
    await engine.searchMeaningReranked('q', [-1, 0], engine.searchKeyword('zzzz unmatched'), { mode: 'meaning', textOf });
    expect(called).toBe(0);
  });

  it('is wired into the live search Worker, not only the engine', () => {
    const worker = fs.readFileSync(path.join(process.cwd(), 'src', 'search', 'search.worker.ts'), 'utf8');
    expect(worker).toContain('searchMeaningReranked');
  });
});
