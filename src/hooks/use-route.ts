import { useSyncExternalStore } from 'react';
import { QUERY_PREFIX } from '@/lib/app-url';

/** `q` is a query handed over by the palette (`#/?q=…`); the library page reads it once and clears the hash. */
export type Route = { name: 'library'; q?: string } | { name: 'sample'; id: string };

const SAMPLE = '#/sample/';

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

function getHash(): string {
  return window.location.hash;
}

/**
 * Parses `#/sample/{id}` (the id is URI-encoded, e.g. `x%3Ademo-01`) and `#/?q={query}` (the library with a query to
 * search). Anything else, including a malformed escape in the query, is the plain library.
 */
export function parseRoute(hash: string): Route {
  if (hash.startsWith(SAMPLE) && hash.length > SAMPLE.length) {
    try {
      return { name: 'sample', id: decodeURIComponent(hash.slice(SAMPLE.length)) };
    } catch {
      // malformed escape sequence: treat as an unknown sample id below
      return { name: 'sample', id: hash.slice(SAMPLE.length) };
    }
  }
  if (hash.startsWith(QUERY_PREFIX) && hash.length > QUERY_PREFIX.length) {
    try {
      return { name: 'library', q: decodeURIComponent(hash.slice(QUERY_PREFIX.length)) };
    } catch {
      return { name: 'library' };
    }
  }
  return { name: 'library' };
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, getHash, () => '');
  return parseRoute(hash);
}
