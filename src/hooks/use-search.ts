import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getSeq } from '@/db/items';
import { searchShouldFail } from '@/lib/test-hooks';
import { bgMsg, searchMsg, type SearchResponse } from '@/messaging/protocol';

export type SearchStatus = 'idle' | 'building' | 'ready' | 'error';

export interface UseSearch {
  status: SearchStatus;
  response: SearchResponse | null;
}

const POLL_MS = 200;

let ensured: Promise<unknown> | null = null;
/** Asks the service worker for the offscreen document once; `forget` retries after the document was closed. */
export function ensureOffscreen(forget = false): Promise<unknown> {
  if (forget) ensured = null;
  ensured ??= bgMsg.sendMessage('offscreen.ensure').catch((error: unknown) => {
    ensured = null;
    throw error;
  });
  return ensured;
}
const ensureOnce = () => ensureOffscreen();

let nextQueryId = 0;

async function runQuery(query: string): Promise<SearchResponse> {
  if (import.meta.env.MODE !== 'production' && searchShouldFail()) throw new Error('Injected search failure (test hook)');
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

/** Second stage: the offscreen document embeds the query and fuses the meaning leg in (D-11). Not retried. */
function runSemantic(queryId: number, query: string): Promise<SearchResponse> {
  return searchMsg.sendMessage('search.semantic', { queryId, query });
}

/** True when both responses show the same list, the same Badge set and the same total (apply-if-changed). */
export function sameResult(a: SearchResponse | null, b: SearchResponse): boolean {
  return (
    a !== null &&
    a.total === b.total &&
    a.ids.length === b.ids.length &&
    a.ids.every((id, i) => id === b.ids[i]) &&
    (a.meaningOnly ?? []).join('\n') === (b.meaningOnly ?? []).join('\n')
  );
}

/**
 * Keyword search through the offscreen Worker, then the meaning leg merged in when it arrives.
 *
 * - Stale responses (an older query) are dropped, for both stages.
 * - The keyword reply renders first. When it says `semantic: 'pending'` (3+ characters and vectors exist), the
 *   page asks for the merged result and swaps it in with one state change, or sets nothing when it is identical.
 * - The index is "behind" while its meta.seq is below the page's live meta.seq (cold boot, or
 *   right after a library was written). Then status is `building`, `search.status` is polled
 *   every 200 ms (only while behind) and the current query runs once the index catches up.
 */
export function useSearch(query: string): UseSearch {
  const pageSeq = useLiveQuery(getSeq);
  const [indexSeq, setIndexSeq] = useState<number | null>(null);
  const [response, setResponse] = useState<SearchResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [indexFailed, setIndexFailed] = useState(false);
  const latest = useRef(0);
  const trimmed = query.trim();

  // Adjust state during render (not in an effect) when the query changes: a new query gets a
  // fresh attempt, and emptying the field drops the previous search's error and results so
  // browse mode never inherits them and the next query never flashes the old response.
  const [prevTrimmed, setPrevTrimmed] = useState(trimmed);
  if (prevTrimmed !== trimmed) {
    setPrevTrimmed(trimmed);
    setFailed(false);
    if (trimmed === '') setResponse(null);
  }

  const behind = pageSeq !== undefined && pageSeq > 0 && (indexSeq === null || indexSeq < pageSeq);

  useEffect(() => {
    if (pageSeq === undefined || !behind) return;
    let cancelled = false;
    const check = async () => {
      try {
        await ensureOnce();
        const status = await searchMsg.sendMessage('search.status');
        if (cancelled) return;
        if (status.seq >= pageSeq) setIndexSeq(status.seq);
        else if (status.failed) setIndexFailed(true); // the index cannot catch up: report it
        else setIndexFailed(false);
      } catch {
        // The offscreen document is still starting: the next tick tries again.
      }
    };
    void check();
    const timer = setInterval(() => void check(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [pageSeq, behind]);

  useEffect(() => {
    if (trimmed === '') {
      latest.current += 1; // invalidate anything still in flight
      return;
    }
    if (behind) return; // runs as soon as the index has caught up
    const mine = ++latest.current;
    void runQuery(query).then(
      (next) => {
        if (mine !== latest.current) return;
        setFailed(false);
        setResponse(next);
        if (next.semantic !== 'pending') return;
        runSemantic(next.queryId, query).then(
          (merged) => {
            if (mine === latest.current) setResponse((prev) => (sameResult(prev, merged) ? prev : merged));
          },
          // The meaning leg is best effort: the keyword results already on screen stand.
          () => undefined,
        );
      },
      () => {
        if (mine === latest.current) setFailed(true);
      },
    );
  }, [query, trimmed, behind]);

  let status: SearchStatus;
  if (trimmed === '') status = behind ? 'building' : 'idle';
  else if (failed || (behind && indexFailed)) status = 'error';
  else if (behind) status = 'building';
  else status = response === null ? 'building' : 'ready';

  return { status, response: trimmed === '' ? null : response };
}
