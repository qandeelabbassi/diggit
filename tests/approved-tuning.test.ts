// Pins the user-approved shipped configuration (03-EVAL.md `## Decision`, applied in 03-10). Changing any of these
// values is a decision, not a refactor: this test must change in the same commit as the new approval.
import { describe, expect, it } from 'vitest';
import type { Item } from '@/db/db';
import { MODELS, SHIPPED_MODEL, embedderIdFor } from '@/embed/config';
import { HybridEngine } from '@/search/engine';
import { DEFAULT_FLOOR, DEFAULT_FUSE, DEFAULT_KEYWORD_MODE, DEFAULT_MARGIN } from '@/search/fusion';
import { MEANING_CEILING_MS } from '@/hooks/use-search';

describe('approved shipped configuration', () => {
  it('ships bge-small with one shared embedder space', () => {
    expect(SHIPPED_MODEL).toBe('bge-small');
    expect(MODELS[SHIPPED_MODEL].dim).toBe(384);
    expect(embedderIdFor(SHIPPED_MODEL, 1)).toBe('bge-small:t1');
  });

  it('fuses with wKeyword 1, wMeaning 1 (k 60)', () => {
    expect(DEFAULT_FUSE.k).toBe(60);
    expect(DEFAULT_FUSE.wKeyword).toBe(1);
    expect(DEFAULT_FUSE.wMeaning).toBe(1);
  });

  it('uses the revised absolute floor 0.50 and relative margin 0.08 for the shipped model', () => {
    // 03-EVAL.md `## Decision revision`: 0.50 is a safety net; the margin filters. Set by the user after two real-library checks.
    expect(DEFAULT_FLOOR[SHIPPED_MODEL]).toBe(0.5);
    expect(DEFAULT_MARGIN[SHIPPED_MODEL]).toBe(0.08);
  });

  it('matches keywords with AND and waits at most 3000 ms for the meaning leg', () => {
    expect(DEFAULT_KEYWORD_MODE).toBe('and');
    expect(new HybridEngine(4).keywordMode).toBe('and');
    expect(MEANING_CEILING_MS).toBe(3000);
  });

  it('the floor decides which meaning hits survive', () => {
    const item = (id: string, text: string): Item => ({
      id,
      platform: 'x',
      author: 'a',
      url: '/app.html',
      dateKind: 'saved',
      sortDate: 1,
      isDemo: 1,
      text,
    });
    const engine = new HybridEngine(2, { fuse: DEFAULT_FUSE, floor: DEFAULT_FLOOR[SHIPPED_MODEL], margin: DEFAULT_MARGIN[SHIPPED_MODEL], keywordMode: DEFAULT_KEYWORD_MODE });
    engine.add([item('x:near', 'alpha'), item('x:far', 'beta')]);
    // Query vector (1, 0): cosine 0.7 for "near" (kept), 0.4 for "far" (below 0.50, dropped).
    engine.upsertVector('x:near', [0.7, Math.sqrt(0.51)]);
    engine.upsertVector('x:far', [0.4, Math.sqrt(0.84)]);
    const kw = engine.searchKeyword('zzzz unmatched');
    const out = engine.searchMeaning([1, 0], kw, { mode: 'meaning' });
    expect(out.ids).toEqual(['x:near']);
  });
});
