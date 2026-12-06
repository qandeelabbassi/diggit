/** The full page's hash for a query handed over from the palette: `#/?q=agency%20pricing`. */
export const QUERY_PREFIX = '#/?q=';

/**
 * The hash that makes the full page search for `query` (the palette's "Open all results in Diggit"). An empty query is
 * an empty string, so the URL stays exactly the app's own. The page reads the query once and clears the hash.
 */
export function appQueryHash(query: string): string {
  return query === '' ? '' : QUERY_PREFIX + encodeURIComponent(query);
}
