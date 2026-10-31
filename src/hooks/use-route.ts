import { useSyncExternalStore } from 'react';

export type Route = { name: 'library' } | { name: 'sample'; id: string };

const SAMPLE = '#/sample/';

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

function getHash(): string {
  return window.location.hash;
}

/** Parses `#/sample/{id}` (the id is URI-encoded, e.g. `x%3Ademo-01`). Anything else is the library. */
export function parseRoute(hash: string): Route {
  if (hash.startsWith(SAMPLE) && hash.length > SAMPLE.length) {
    try {
      return { name: 'sample', id: decodeURIComponent(hash.slice(SAMPLE.length)) };
    } catch {
      // malformed escape sequence: treat as an unknown sample id below
      return { name: 'sample', id: hash.slice(SAMPLE.length) };
    }
  }
  return { name: 'library' };
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, getHash, () => '');
  return parseRoute(hash);
}
