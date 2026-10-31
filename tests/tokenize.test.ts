import { describe, expect, it } from 'vitest';
import { SPLIT, fold, indexTerms, isMatchedToken, queryTerm, stem } from '@/search/tokenize';

const tokens = (text: string) => text.split(SPLIT).filter(Boolean);

describe('SPLIT', () => {
  it('keeps apostrophes inside a token', () => {
    expect(tokens("don't stop’s")).toEqual(["don't", 'stop’s']);
  });

  it('splits on whitespace and punctuation but keeps $100 and C++ whole', () => {
    expect(tokens('Pay $100, then C++; done.')).toEqual(['Pay', '$100', 'then', 'C++', 'done']);
  });
});

describe('fold', () => {
  it('removes accents, apostrophes and case', () => {
    expect(fold('Zoë')).toBe('zoe');
    expect(fold('José')).toBe('jose');
    expect(fold("Don't")).toBe('dont');
    expect(fold('Don’t')).toBe('dont');
  });
});

describe('stem', () => {
  it('maps agency and agencies to the same stem', () => {
    expect(stem('agency')).toBe(stem('agencies'));
  });

  it('maps price, pricing and priced to the same stem', () => {
    expect(stem('price')).toBe(stem('pricing'));
    expect(stem('priced')).toBe(stem('pricing'));
  });

  it('leaves short words alone when the stem would be under 3 characters', () => {
    expect(stem('is')).toBe('is');
    expect(stem('as')).toBe('as');
  });
});

describe('indexTerms and queryTerm', () => {
  it('indexes both the raw and stemmed form, once each', () => {
    expect(indexTerms('Pricing')).toEqual(['pricing', stem('pricing')]);
    expect(indexTerms('Zoë')).toEqual(['zoe']);
  });

  it('emits exactly one stemmed term per query token', () => {
    expect(queryTerm('Pricing')).toBe(stem('pricing'));
    expect(queryTerm('Zoë')).toBe('zoe');
  });
});

describe('isMatchedToken', () => {
  it('matches a token by its folded or stemmed form', () => {
    const terms = new Set(['agenci', 'dont']);
    expect(isMatchedToken('Agencies', terms)).toBe(true);
    expect(isMatchedToken("don't", terms)).toBe(true);
    expect(isMatchedToken('banana', terms)).toBe(false);
  });
});
