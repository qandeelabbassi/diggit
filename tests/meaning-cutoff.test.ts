// Real-library revision of the shipped tuning (03-EVAL.md `## Decision revision`): a relative meaning cut-off
// (keep a hit only if score >= max(floor, top - margin)) and demotion of keyword hits that matched only through
// fuzzy edits. The "tying knots" fixture reproduces the shape the user saw: a strong meaning #1, a fuzzy-only
// keyword hit ranked high by RRF, and a tail of meaning hits more than 0.08 below the top.
import { describe, expect, it } from 'vitest';
import type { Item } from '@/db/db';
import { SHIPPED_MODEL } from '@/embed/config';
import { HybridEngine, isFuzzyOnly } from '@/search/engine';
import { DEFAULT_FLOOR, DEFAULT_MARGIN, meaningCutoff } from '@/search/fusion';

let counter = 0;
function make(id: string, text: string): Item {
  counter += 1;
  return { id, platform: 'x', author: 'Someone Else', url: '/app.html', dateKind: 'saved', sortDate: 1_000_000 + counter, isDemo: 1, text };
}

/** A unit vector whose cosine with the query direction (1, 0) is `score`. */
const at = (score: number): number[] => [score, Math.sqrt(1 - score * score)];

function engineFor(items: [string, string, number][], opts: { floor?: number; margin?: number } = {}): HybridEngine {
  const engine = new HybridEngine(2, { floor: DEFAULT_FLOOR[SHIPPED_MODEL], margin: DEFAULT_MARGIN[SHIPPED_MODEL], ...opts });
  engine.add(items.map(([id, text]) => make(id, text)));
  for (const [id, , score] of items) engine.upsertVector(id, at(score));
  return engine;
}

const run = (engine: HybridEngine, query: string, mode?: 'hybrid' | 'keyword' | 'meaning') =>
  engine.searchMeaning([1, 0], engine.searchKeyword(query), { mode });

describe('relative meaning cut-off', () => {
  it('computes max(absolute floor, top - margin)', () => {
    expect(meaningCutoff(0.82, 0.5, 0.08)).toBeCloseTo(0.74, 10);
    expect(meaningCutoff(0.54, 0.5, 0.08)).toBe(0.5);
  });

  it('drops a tail more than the margin below the top meaning hit', () => {
    const engine = engineFor([
      ['x:top', 'alpha', 0.82],
      ['x:near', 'bravo', 0.76],
      ['x:edge', 'charlie', 0.745],
      ['x:gone1', 'delta', 0.73],
      ['x:gone2', 'echo', 0.66],
      ['x:gone3', 'foxtrot', 0.61],
    ]);
    expect(run(engine, 'zzzz unmatched', 'meaning').ids).toEqual(['x:top', 'x:near', 'x:edge']);
  });

  it('keeps the absolute floor when the top hit is weak', () => {
    const engine = engineFor([
      ['x:top', 'alpha', 0.54],
      ['x:ok', 'bravo', 0.51],
      ['x:low', 'charlie', 0.48],
    ]);
    expect(run(engine, 'zzzz unmatched', 'meaning').ids).toEqual(['x:top', 'x:ok']);
  });

  it('returns nothing when the top hit is below the floor', () => {
    const engine = engineFor([['x:a', 'alpha', 0.45]]);
    expect(run(engine, 'zzzz unmatched').ids).toEqual([]);
  });

  it('keeps a lone top hit scoring 0.57 (real library: correct hit between 0.55 and 0.60, lost at floor 0.60)', () => {
    const engine = engineFor([
      ['x:knot', 'alpha', 0.57],
      ['x:other', 'bravo', 0.3],
    ]);
    expect(run(engine, 'zzzz unmatched').ids).toEqual(['x:knot']);
  });

  it('makes the meaning-only badge set follow the filtered set', () => {
    const engine = engineFor([
      ['x:top', 'alpha', 0.82],
      ['x:tail', 'bravo', 0.7],
    ]);
    const out = run(engine, 'zzzz unmatched');
    expect(out.meaningOnly).toEqual(['x:top']);
    expect(out.ids).toEqual(['x:top']);
  });

  it('is off when no margin is configured', () => {
    const engine = engineFor(
      [
        ['x:top', 'alpha', 0.82],
        ['x:tail', 'bravo', 0.7],
      ],
      { margin: Infinity },
    );
    expect(run(engine, 'zzzz unmatched', 'meaning').ids).toEqual(['x:top', 'x:tail']);
  });
});

describe('fuzzy-only keyword demotion', () => {
  it('classifies matches: equal and prefix terms are real, edit-distance terms are not', () => {
    expect(isFuzzyOnly(['trying'], ['tying'])).toBe(true);
    expect(isFuzzyOnly(['tying'], ['tying'])).toBe(false);
    expect(isFuzzyOnly(['tyingly'], ['tying'])).toBe(false);
    expect(isFuzzyOnly(['trying', 'thing'], ['tying', 'tying'])).toBe(true);
    expect(isFuzzyOnly(['trying', 'tying'], ['tying', 'tying'])).toBe(false);
  });

  it('flags an item that matched only through fuzzy edits', () => {
    const engine = new HybridEngine(2);
    engine.add([make('x:fuzzy', 'Anti-Buzzwords: trying harder'), make('x:exact', 'tying a bowline guide'), make('x:prefix', 'tyingly done')]);
    const leg = engine.searchKeyword('tying');
    expect(leg.ids).toContain('x:fuzzy');
    expect(leg.fuzzyOnly.has('x:fuzzy')).toBe(true);
    expect(leg.fuzzyOnly.has('x:exact')).toBe(false);
    expect(leg.fuzzyOnly.has('x:prefix')).toBe(false);
  });
});

describe('"tying knots" shape (query "tying": the fuzzy match is "trying")', () => {
  const library: [string, string, number][] = [
    ['x:knot', 'Quick release hitch for ropes', 0.82], // strong meaning #1, no keyword match (AND)
    ['x:fuzzy', 'Anti-Buzzwords: trying harder', 0.3], // keyword-only, fuzzy edits only
    ['x:exact', 'tying a bowline guide', 0.3], // keyword-only, exact terms
    ['x:t1', 'A haircut technique', 0.73], // tail 0.09 below the top
    ['x:t2', 'Key exchange for encryption', 0.7],
    ['x:t3', 'Cohesion and surface tension', 0.66],
    ['x:t4', 'A horsehair worm', 0.62],
  ];

  it('keeps the strong meaning hit, drops the irrelevant tail and puts the fuzzy-only hit last', () => {
    const engine = engineFor(library);
    expect(engine.searchKeyword('tying').fuzzyOnly.has('x:fuzzy')).toBe(true);
    const out = run(engine, 'tying');
    expect(out.ids).toHaveLength(3);
    expect(out.ids[2]).toBe('x:fuzzy');
    expect([...out.ids.slice(0, 2)].sort()).toEqual(['x:exact', 'x:knot']);
    for (const gone of ['x:t1', 'x:t2', 'x:t3', 'x:t4']) expect(out.ids).not.toContain(gone);
    expect(out.meaningOnly).toEqual(['x:knot']);
  });

  it('ranks every meaning hit above a fuzzy-only keyword hit', () => {
    const engine = engineFor([
      ['x:knot', 'Quick release hitch for ropes', 0.82],
      ['x:fuzzy', 'Anti-Buzzwords: trying harder', 0.3],
    ]);
    expect(run(engine, 'tying').ids).toEqual(['x:knot', 'x:fuzzy']);
  });

  it('keeps a fuzzy-only hit in normal RRF when the filtered meaning set also holds it', () => {
    const engine = engineFor([
      ['x:knot', 'Quick release hitch for ropes', 0.82],
      ['x:fuzzy', 'Anti-Buzzwords: trying harder', 0.81],
    ]);
    // Keyword rank 1 plus meaning rank 2 beats meaning rank 1 alone.
    expect(run(engine, 'tying').ids).toEqual(['x:fuzzy', 'x:knot']);
  });

  it('still shows the fuzzy-only hit last when the meaning leg is empty', () => {
    const engine = engineFor([
      ['x:fuzzy', 'Anti-Buzzwords: trying harder', 0.2],
      ['x:exact', 'tying a bowline guide', 0.2],
    ]);
    expect(run(engine, 'tying').ids).toEqual(['x:exact', 'x:fuzzy']);
  });

  it('leaves keyword-only mode untouched', () => {
    const engine = engineFor(library);
    expect(run(engine, 'tying', 'keyword').ids).toEqual(engine.searchKeyword('tying').ids);
  });
});
