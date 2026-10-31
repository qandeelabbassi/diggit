const plural = new Intl.PluralRules('en');
const number = new Intl.NumberFormat('en');

/** A count with thousands separators: `40`, `10,000`. */
export function formatCount(n: number): string {
  return number.format(n);
}

const ECHO_LIMIT = 60;

/** A query echoed in the status line or a heading: cut to 60 characters with a trailing `…`. */
export function echoQuery(q: string): string {
  return q.length > ECHO_LIMIT ? `${q.slice(0, ECHO_LIMIT)}…` : q;
}

/**
 * Status line text. Browse: `{n} saved items, newest first`. Search: `{n} results for “{query}”`.
 * `Intl.PluralRules` picks the singular (`1 saved item`, `1 result`).
 */
export function countLabel(n: number, mode: 'browse' | 'search', query = ''): string {
  const one = plural.select(n) === 'one';
  if (mode === 'browse') return `${number.format(n)} saved ${one ? 'item' : 'items'}, newest first`;
  return `${number.format(n)} ${one ? 'result' : 'results'} for “${echoQuery(query)}”`;
}
