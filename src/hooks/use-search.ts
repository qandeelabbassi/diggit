import { useEffect, useRef, useState } from 'react';
import { bgMsg, searchMsg, type SearchResponse } from '@/messaging/protocol';

export type SearchStatus = 'idle' | 'building' | 'ready' | 'error';

export interface UseSearch {
  status: SearchStatus;
  response: SearchResponse | null;
}

let ensured: Promise<unknown> | null = null;
function ensureOnce(): Promise<unknown> {
  ensured ??= bgMsg.sendMessage('offscreen.ensure').catch((error: unknown) => {
    ensured = null;
    throw error;
  });
  return ensured;
}

let nextQueryId = 0;

async function runQuery(query: string): Promise<SearchResponse> {
  await ensureOnce();
  const queryId = ++nextQueryId;
  try {
    return await searchMsg.sendMessage('search.query', { queryId, query });
  } catch {
    // The offscreen document may have been closed: ask for it again and retry once.
    ensured = null;
    await ensureOnce();
    return await searchMsg.sendMessage('search.query', { queryId, query });
  }
}

/** Keyword search through the offscreen Worker. Stale responses (older query) are dropped. */
export function useSearch(query: string): UseSearch {
  const [state, setState] = useState<UseSearch>({ status: 'idle', response: null });
  const latest = useRef(0);
  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed === '') {
      latest.current += 1; // invalidate anything still in flight
      return;
    }
    const mine = ++latest.current;
    void runQuery(query).then(
      (response) => {
        if (mine === latest.current) setState({ status: 'ready', response });
      },
      () => {
        if (mine === latest.current) setState({ status: 'error', response: null });
      },
    );
  }, [query, trimmed]);

  // An empty query is idle by definition; derive it instead of storing it.
  return trimmed === '' ? { status: 'idle', response: null } : state;
}
