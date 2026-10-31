/**
 * The one tokenizer (D-13). The index, the query and the page highlighter all use it,
 * so what matches and what is highlighted can never disagree.
 */

/**
 * MiniSearch's separator class (whitespace, line breaks, punctuation) minus the apostrophes
 * U+0027 and U+2019, so `don't` stays one token. Symbols such as `$100`, `C++` and emoji are
 * not separators either.
 */
export const SPLIT = /(?:(?!['’])[\n\r\p{Z}\p{P}])+/u;

/** Case-, accent- and apostrophe-insensitive form of a token. */
export function fold(t: string): string {
  return t
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/['’]/g, '')
    .toLowerCase();
}

/**
 * Light English stemming: `ies|y` becomes `i`, then one of `ing|ed|es|s|e` is stripped
 * (adapted from the sketch). Only applied when at least 3 characters remain.
 */
export function stem(t: string): string {
  const stemmed = t.replace(/(ies|y)$/, 'i').replace(/(ing|ed|es|s|e)$/, '');
  return stemmed.length >= 3 ? stemmed : t;
}

/** Terms to index for a token: the folded form, plus its stem when different. */
export function indexTerms(token: string): string[] {
  const folded = fold(token);
  const stemmed = stem(folded);
  return stemmed === folded ? [folded] : [folded, stemmed];
}

/** The single term a query token searches for (one term per token keeps AND semantics). */
export function queryTerm(token: string): string {
  return stem(fold(token));
}

/** True when a text token was matched by the engine, given the terms it returned. */
export function isMatchedToken(token: string, terms: Set<string> | string[]): boolean {
  const set = terms instanceof Set ? terms : new Set(terms);
  const folded = fold(token);
  return set.has(folded) || set.has(stem(folded));
}
