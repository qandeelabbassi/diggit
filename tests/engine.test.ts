import { describe, expect, it } from 'vitest';
import type { Item } from '@/db/db';
import { KeywordEngine } from '@/search/engine';
import { isMatchedToken } from '@/search/tokenize';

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

function engineWith(...items: Item[]): KeywordEngine {
  const engine = new KeywordEngine();
  engine.add(items);
  return engine;
}

describe('KeywordEngine matching', () => {
  it('finds a word by prefix and ranks a title hit above a text-only hit', () => {
    const textOnly = make({ id: 'x:text', text: 'notes about pricing for the quarter' });
    const inTitle = make({ id: 'x:title', title: 'Pricing', text: 'notes about the quarter' });
    const { ids } = engineWith(textOnly, inTitle).search('prici');
    expect(ids).toEqual(['x:title', 'x:text']);
  });

  it('tolerates one typo in a 6-character term and requires every term (AND)', () => {
    const engine = engineWith(make({ id: 'x:a', text: 'pricing for an agency' }));
    expect(engine.search('pricng agency').ids).toEqual(['x:a']);
    expect(engine.search('pricing zzzz').ids).toEqual([]);
  });

  it('does not fuzzy-match a 3-character term', () => {
    const engine = engineWith(make({ id: 'x:cut', text: 'cut the rope' }));
    expect(engine.search('cat').ids).toEqual([]);
  });

  it('stems: agency finds agencies, price finds pricing and priced', () => {
    const engine = engineWith(
      make({ id: 'x:agencies', text: 'how agencies grow' }),
      make({ id: 'x:pricing', text: 'pricing pages' }),
      make({ id: 'x:priced', text: 'we priced it low' }),
    );
    expect(engine.search('agency').ids).toContain('x:agencies');
    const price = engine.search('price').ids;
    expect(price).toContain('x:pricing');
    expect(price).toContain('x:priced');
  });

  it('returns the item at every prefix step from three letters on (prefix needs 3+ letters)', () => {
    const engine = engineWith(make({ id: 'x:p', text: 'pricing' }));
    for (const step of ['pri', 'pric', 'prici', 'pricin', 'pricing']) {
      expect(engine.search(step).ids, step).toContain('x:p');
    }
    for (const step of ['p', 'pr']) expect(engine.search(step).ids, step).toEqual([]);
  });

  it('folds accents: zoe finds Zoë and jose finds José', () => {
    const engine = engineWith(
      make({ id: 'x:zoe', author: 'Zoë Clarke', text: 'hello' }),
      make({ id: 'x:jose', text: 'ask José about it' }),
    );
    expect(engine.search('zoe').ids).toEqual(['x:zoe']);
    expect(engine.search('jose').ids).toEqual(['x:jose']);
  });

  it("keeps don't as one token: don't and dont both find it", () => {
    const engine = engineWith(make({ id: 'x:dont', text: "please don't ship on friday" }));
    expect(engine.search("don't").ids).toEqual(['x:dont']);
    const result = engine.search('dont');
    expect(result.ids).toEqual(['x:dont']);
    expect(result.terms).toContain('dont');
    expect(isMatchedToken("don't", result.terms)).toBe(true);
  });

  it('finds emoji-bearing items by their words and keeps $100 and C++ as single tokens', () => {
    const engine = engineWith(
      make({ id: 'x:rocket', text: 'launch day 🚀 finally shipped' }),
      make({ id: 'x:money', text: 'the fee is $100 flat' }),
      make({ id: 'x:cpp', text: 'rewriting it in C++ again' }),
    );
    expect(engine.search('launch').ids).toEqual(['x:rocket']);
    expect(engine.search('$100').ids).toEqual(['x:money']);
    expect(engine.search('C++').ids).toEqual(['x:cpp']);
  });

  it('searches author handles and context', () => {
    const engine = engineWith(
      make({ id: 'x:handle', author: 'Maya', context: '@maya_builds', text: 'shipping' }),
      make({ id: 'x:sub', author: 'u/pat', context: 'r/webdev', text: 'css tricks' }),
    );
    expect(engine.search('maya').ids).toContain('x:handle');
    expect(engine.search('webdev').ids).toEqual(['x:sub']);
  });

  it('keeps identical-text items and orders equal scores newest first', () => {
    const engine = engineWith(
      make({ id: 'x:old', text: 'same words here', sortDate: 100 }),
      make({ id: 'x:new', text: 'same words here', sortDate: 900 }),
      make({ id: 'x:mid', text: 'same words here', sortDate: 500 }),
    );
    expect(engine.search('same words').ids).toEqual(['x:new', 'x:mid', 'x:old']);
  });

  it('returns the expanded index terms for a prefix so the whole word can highlight', () => {
    const engine = engineWith(
      make({ id: 'x:1', text: 'an agency story' }),
      make({ id: 'x:2', text: 'many agencies' }),
    );
    const { terms } = engine.search('agen');
    expect(terms).toContain('agency');
    expect(terms).toContain('agencies');
    expect(isMatchedToken('Agencies', terms)).toBe(true);
  });

  it('returns empty arrays for an empty or whitespace-only query', () => {
    const engine = engineWith(make({ text: 'anything' }));
    expect(engine.search('')).toEqual({ ids: [], terms: [], fuzzyOnly: new Set() });
    expect(engine.search('   \n\t ')).toEqual({ ids: [], terms: [], fuzzyOnly: new Set() });
  });
});

describe('KeywordEngine browse and mutation', () => {
  it('browse lists all ids by sortDate desc, then id desc', () => {
    const engine = engineWith(
      make({ id: 'x:a', text: 'one', sortDate: 10 }),
      make({ id: 'x:b', text: 'two', sortDate: 30 }),
      make({ id: 'x:c', text: 'three', sortDate: 30 }),
    );
    expect(engine.browse()).toEqual(['x:c', 'x:b', 'x:a']);
  });

  it('remove drops ids from both search and browse', () => {
    const engine = engineWith(
      make({ id: 'x:keep', text: 'banana bread' }),
      make({ id: 'x:drop', text: 'banana split' }),
    );
    engine.remove(['x:drop']);
    expect(engine.search('banana').ids).toEqual(['x:keep']);
    expect(engine.browse()).toEqual(['x:keep']);
    expect(engine.size()).toBe(1);
    expect(engine.has('x:drop')).toBe(false);
  });

  it('adding an existing id does not throw and does not duplicate', () => {
    const item = make({ id: 'x:dup', text: 'once only' });
    const engine = engineWith(item);
    expect(() => engine.add([item])).not.toThrow();
    expect(engine.size()).toBe(1);
    expect(engine.search('once').ids).toEqual(['x:dup']);
  });

  it('remove then add under the same id re-indexes the new content and sortDate', () => {
    const engine = engineWith(
      make({ id: 'x:same', text: 'banana bread', sortDate: 10 }),
      make({ id: 'x:other', text: 'cherry pie', sortDate: 20 }),
    );
    engine.remove(['x:same']);
    engine.add([make({ id: 'x:same', text: 'cherry tart', sortDate: 30 })]);
    expect(engine.search('banana').ids).toEqual([]);
    expect(engine.search('cherry').ids).toEqual(['x:same', 'x:other']);
    expect(engine.browse()).toEqual(['x:same', 'x:other']);
    expect(engine.size()).toBe(2);
  });
});
