import { describe, expect, it } from 'vitest';
import type { Item } from '@/db/db';
import { HybridEngine } from '@/search/engine';

let counter = 0;
function make(over: Partial<Item> & { text: string }): Item {
  counter += 1;
  return {
    id: over.id ?? `x:t${counter}`,
    platform: 'x',
    author: 'Someone Else',
    url: '/app.html',
    dateKind: 'saved',
    sortDate: 1_000_000 + counter,
    isDemo: 1,
    ...over,
  };
}

function engineWith(items: Item[], vectors: Record<string, number[]>, floor = 0): HybridEngine {
  const engine = new HybridEngine(4, { floor });
  engine.add(items);
  for (const [id, v] of Object.entries(vectors)) engine.upsertVector(id, v);
  return engine;
}

describe('HybridEngine', () => {
  const pricing = make({ id: 'x:pricing', text: 'what we charge retainer clients monthly' });
  const other = make({ id: 'x:other', text: 'sourdough starter hydration notes' });
  const both = make({ id: 'x:both', text: 'agency pricing retainer' });
  const vectors = { 'x:pricing': [1, 0, 0, 0], 'x:other': [0, 0, 1, 0], 'x:both': [0.9, 0.1, 0, 0] };

  it('finds an item only the meaning leg knows about, and marks it meaningOnly', () => {
    const engine = engineWith([pricing, other], vectors);
    const kw = engine.searchKeyword('pricing for agencies');
    expect(kw.ids).toEqual([]);
    const out = engine.searchMeaning([1, 0, 0, 0], kw, {});
    expect(out.ids).toContain('x:pricing');
    expect(out.meaningOnly).toContain('x:pricing');
  });

  it('returns an item in both legs once and does not mark it meaningOnly', () => {
    const engine = engineWith([pricing, other, both], vectors);
    const kw = engine.searchKeyword('agency pricing');
    expect(kw.ids).toContain('x:both');
    const out = engine.searchMeaning([1, 0, 0, 0], kw);
    expect(out.ids.filter((id) => id === 'x:both')).toHaveLength(1);
    expect(out.ids[0]).toBe('x:both');
    expect(out.meaningOnly).not.toContain('x:both');
    expect(out.meaningOnly).toContain('x:pricing');
  });

  it('computes meaningOnly against the full keyword set, not only the top 100', () => {
    const filler = Array.from({ length: 150 }, (_, i) =>
      make({ id: `x:f${String(i).padStart(3, '0')}`, text: `retainer note ${i}`, sortDate: 5_000_000 - i }),
    );
    const late = filler[149] as Item;
    const engine = new HybridEngine(4);
    engine.add(filler);
    engine.upsertVector(late.id, [1, 0, 0, 0]);
    const kw = engine.searchKeyword('retainer');
    expect(kw.ids.indexOf(late.id)).toBeGreaterThanOrEqual(100);
    const out = engine.searchMeaning([1, 0, 0, 0], kw);
    expect(out.meaningOnly).not.toContain(late.id);
    expect(out.ids).toContain(late.id);
    expect(new Set(out.ids).size).toBe(out.ids.length);
  });

  it('returns the browse list for an empty or whitespace query and never runs the meaning leg', () => {
    const engine = engineWith([pricing, other], vectors);
    for (const q of ['', '   ']) {
      const kw = engine.searchKeyword(q);
      expect(kw.ids).toEqual(engine.browse());
      const out = engine.searchMeaning([1, 0, 0, 0], kw);
      expect(out).toEqual({ ids: engine.browse(), meaningOnly: [] });
    }
  });

  it('returns the keyword order unchanged when the meaning leg is empty', () => {
    const engine = engineWith([both, pricing], {}); // no vectors at all
    const kw = engine.searchKeyword('pricing');
    const out = engine.searchMeaning([1, 0, 0, 0], kw);
    expect(out.ids).toEqual(kw.ids);
    expect(out.meaningOnly).toEqual([]);
  });

  it('returns only meaningOnly ids when the keyword leg is empty', () => {
    const engine = engineWith([pricing, other], vectors);
    const kw = engine.searchKeyword('zzzzzz');
    const out = engine.searchMeaning([1, 0, 0, 0], kw);
    expect(out.ids.length).toBeGreaterThan(0);
    expect(out.ids.every((id) => out.meaningOnly.includes(id))).toBe(true);
  });

  it('applies the floor to the meaning leg', () => {
    const engine = engineWith([pricing, other], vectors, 0.999);
    const out = engine.searchMeaning([1, 0, 0, 0], engine.searchKeyword('zzzzzz'));
    expect(out.ids).toEqual(['x:pricing']);
  });

  it('supports keyword-only and meaning-only modes', () => {
    const engine = engineWith([pricing, other, both], vectors);
    const kw = engine.searchKeyword('agency pricing');
    expect(engine.searchMeaning([1, 0, 0, 0], kw, { mode: 'keyword' })).toEqual({ ids: kw.ids, meaningOnly: [] });
    const m = engine.searchMeaning([1, 0, 0, 0], kw, { mode: 'meaning' });
    expect(m.ids[0]).toBe('x:pricing');
    expect(m.meaningOnly).toContain('x:pricing');
    expect(m.meaningOnly).not.toContain('x:both');
  });

  it('or-fallback re-runs with OR only when AND finds nothing', () => {
    const engine = new HybridEngine(4, { keywordMode: 'or-fallback' });
    engine.add([make({ id: 'x:a', text: 'retainer pricing' })]);
    expect(engine.searchKeyword('retainer zzzzzz').ids).toEqual(['x:a']);
    const strict = new HybridEngine(4);
    strict.add([make({ id: 'x:a', text: 'retainer pricing' })]);
    expect(strict.searchKeyword('retainer zzzzzz').ids).toEqual([]);
  });

  it('removes an item from both legs', () => {
    const engine = engineWith([pricing, other], vectors);
    engine.remove(['x:pricing']);
    expect(engine.vectors.has('x:pricing')).toBe(false);
    expect(engine.keyword.has('x:pricing')).toBe(false);
  });

  it('rerankTop reorders the head and keeps the tail; a bad reranker keeps the order', async () => {
    const engine = new HybridEngine(4, {
      reranker: { rerank: (_q, c) => Promise.resolve([...c.map((x) => x.id)].reverse()) },
    });
    const ids = ['a', 'b', 'c', 'd'];
    expect(await engine.rerankTop('q', ids, (id) => id, 3)).toEqual(['c', 'b', 'a', 'd']);
    expect(await new HybridEngine(4).rerankTop('q', ids, (id) => id, 3)).toEqual(ids);
    expect(await new HybridEngine(4).rerankTop('q', [], (id) => id)).toEqual([]);
  });
});
