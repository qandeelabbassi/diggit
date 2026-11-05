// Keyword typo tolerance after the real-library check (03-10): "tying knots" matched a post on "not" and "know"
// because the stem of "knots" ("knot", 4 letters) allowed one edit. Fuzzy is now: none under 5 letters, 1 edit for
// 5 to 7, 2 edits for 8+; prefix only on the last query term and only from 3 letters.
import { describe, expect, it } from 'vitest';
import type { Item } from '@/db/db';
import { KeywordEngine, fuzzyEdits, prefixAllowed } from '@/search/engine';
import { isMatchedToken } from '@/search/tokenize';

let counter = 0;
function make(id: string, text: string): Item {
  counter += 1;
  return { id, platform: 'x', author: 'Someone Else', url: '/app.html', dateKind: 'saved', sortDate: 1_000_000 + counter, isDemo: 1, text };
}
function engineWith(...texts: string[]): KeywordEngine {
  const engine = new KeywordEngine();
  engine.add(texts.map((t, i) => make(`x:${i}`, t)));
  return engine;
}

describe('fuzzyEdits', () => {
  it('allows no edits under 5 letters, 1 for 5 to 7, 2 for 8 or more', () => {
    for (const term of ['a', 'cat', 'knot', 'pric']) expect(fuzzyEdits(term), term).toBe(false);
    for (const term of ['tying', 'pricng', 'retainr']) expect(fuzzyEdits(term), term).toBe(1);
    for (const term of ['retainer', 'consultanci', 'agencies']) expect(fuzzyEdits(term), term).toBe(2);
  });
});

describe('prefixAllowed', () => {
  it('only for the last term and only from 3 letters', () => {
    expect(prefixAllowed('agen', 1, ['story', 'agen'])).toBe(true);
    expect(prefixAllowed('agen', 0, ['agen', 'story'])).toBe(false);
    expect(prefixAllowed('ag', 1, ['story', 'ag'])).toBe(false);
    expect(prefixAllowed('pri', 0, ['pri'])).toBe(true);
  });
});

describe('"knots" no longer matches unrelated words', () => {
  const engine = engineWith('Anti-Buzzwords: not known to anyone', 'knowing is half the battle', 'knows nothing', 'a known quantity', 'tying knots well');

  it('finds only the post that really has the word', () => {
    expect(engine.search('knots').ids).toEqual(['x:4']);
    expect(engine.search('tying knots').ids).toEqual(['x:4']);
  });

  it('returns only terms that really matched, so nothing unrelated highlights', () => {
    const { terms } = engine.search('tying knots');
    for (const bad of ['not', 'know', 'known', 'knows', 'knowing']) expect(terms, bad).not.toContain(bad);
    expect(isMatchedToken('known', terms)).toBe(false);
    expect(isMatchedToken('not', terms)).toBe(false);
    expect(isMatchedToken('knots', terms)).toBe(true);
  });
});

describe('genuine typos still match', () => {
  it('pricng finds pricing (6 letters, 1 edit)', () => {
    expect(engineWith('our pricing page').search('pricng').ids).toEqual(['x:0']);
  });

  it('retainr finds retainer (7 letters, 1 edit)', () => {
    expect(engineWith('a monthly retainer deal').search('retainr').ids).toEqual(['x:0']);
  });

  it('a fuzzy match is flagged fuzzy-only; an exact one is not', () => {
    const engine = engineWith('our pricing page', 'pricng typo in the wild');
    const out = engine.search('pricng');
    expect(out.ids).toContain('x:0');
    expect(out.fuzzyOnly.has('x:0')).toBe(true);
    expect(out.fuzzyOnly.has('x:1')).toBe(false);
  });
});

describe('edit budget by length', () => {
  it('2 edits match only from 8 letters', () => {
    // "cnsultncy" stems to 9 letters and is two deletions from "consultanci".
    expect(engineWith('a consultancy story').search('cnsultncy').ids).toEqual(['x:0']);
    // "rtainr" is 6 letters and two deletions from "retainer": 1 edit is all it gets.
    expect(engineWith('a monthly retainer deal').search('rtainr').ids).toEqual([]);
  });

  it('a 4-letter term is exact only', () => {
    expect(engineWith('please cut the rope').search('cat').ids).toEqual([]);
    expect(engineWith('a boat on the lake').search('coat').ids).toEqual([]);
  });
});

describe('prefix rules', () => {
  const engine = engineWith('a story about agencies');

  it('prefixes the last term from three letters', () => {
    expect(engine.search('story agen').ids).toEqual(['x:0']);
  });

  it('does not prefix an earlier term', () => {
    expect(engine.search('stor agencies').ids).toEqual([]);
  });

  it('does not prefix a last term under three letters', () => {
    expect(engine.search('story ag').ids).toEqual([]);
  });
});
