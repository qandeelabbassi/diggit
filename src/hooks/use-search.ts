import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getSeq } from '@/db/items';
import { searchShouldFail } from '@/lib/test-hooks';
import { bgMsg, searchMsg, type SearchResponse } from '@/messaging/protocol';

export type SearchStatus = 'idle' | 'building' | 'ready' | 'error';

export interface UseSearch {
  status: SearchStatus;
  response: SearchResponse | null;
  /** True from the keyword reply until the merged (meaning) reply arrives, fails, or a newer query starts. */
  meaningPending: boolean;
}

/** How long a keyword-empty query waits for the meaning leg before `Nothing matches` shows (D-16, UI-SPEC). */
export const MEANING_CEILING_MS = 3_000;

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

export type ApplyDecision = 'drop' | 'noop' | 'apply';

/**
 * What to do with a reply for `next.queryId` when `latestId` is the newest query issued: an older query is
 * dropped (it never overwrites a newer result), an identical list is a no-op (no state change, no re-render),
 * anything else is applied.
 */
export function decideApply(prev: SearchResponse | null, next: SearchResponse, latestId: number): ApplyDecision {
  if (next.queryId < latestId) return 'drop';
  return sameResult(prev, next) ? 'noop' : 'apply';
}

export interface NoMatchInput {
  /** The query has 3+ characters, so a meaning leg may be on its way. */
  longQuery: boolean;
  /** Total of the result on hand (keyword-only until the merged reply arrives). */
  keywordTotal: number;
  /** The merged reply has not arrived. */
  meaningPending: boolean;
  /** Time since the keyword reply. */
  elapsedMs: number;
}

/**
 * `Nothing matches` renders for a final empty result, or once the 3 second ceiling has passed; never while the
 * meaning leg of a 3+ character query could still find something.
 */
export function noMatchVisible({ longQuery, keywordTotal, meaningPending, elapsedMs }: NoMatchInput): boolean {
  if (keywordTotal !== 0) return false;
  if (longQuery && meaningPending) return elapsedMs >= MEANING_CEILING_MS;
  return true;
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
 * - A keyword-empty 3+ character query whose meaning leg is pending keeps the previous list on screen (no
 *   `Nothing matches` flash) until the merged reply arrives or the 3 s ceiling passes.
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
  const [meaningPending, setMeaningPending] = useState(false);
  const latest = useRef(0);
  const ceilingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const trimmed = query.trim();

  // Adjust state during render (not in an effect) when the query changes: a new query gets a
  // fresh attempt, and emptying the field drops the previous search's error and results so
  // browse mode never inherits them and the next query never flashes the old response.
  const [prevTrimmed, setPrevTrimmed] = useState(trimmed);
  if (prevTrimmed !== trimmed) {
    setPrevTrimmed(trimmed);
    setFailed(false);
    setMeaningPending(false);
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

  useEffect(() => () => clearTimeout(ceilingTimer.current), []);

  useEffect(() => {
    clearTimeout(ceilingTimer.current);
    if (trimmed === '') {
      latest.current += 1; // invalidate anything still in flight
      return;
    }
    if (behind) return; // runs as soon as the index has caught up
    const mine = ++latest.current;
    // Whitespace around the words never changes the result, so only the trimmed text starts a search.
    void runQuery(trimmed).then(
      (next) => {
        if (mine !== latest.current) return;
        setFailed(false);
        const applyKeyword = () =>
          setResponse((prev) => (decideApply(prev, next, nextQueryId) === 'apply' ? next : prev));
        if (next.semantic !== 'pending') {
          setMeaningPending(false);
          applyKeyword();
          return;
        }
        setMeaningPending(true);
        const holdsPrevious =
          next.total === 0 &&
          !noMatchVisible({ longQuery: true, keywordTotal: 0, meaningPending: true, elapsedMs: 0 });
        if (holdsPrevious) {
          // The previous list stays; `Nothing matches` waits for the merged reply or the ceiling.
          ceilingTimer.current = setTimeout(() => {
            if (mine === latest.current) applyKeyword();
          }, MEANING_CEILING_MS);
        } else {
          applyKeyword();
        }
        runSemantic(next.queryId, trimmed).then(
          (merged) => {
            if (mine !== latest.current) return;
            // Perf runs (test builds only) read when the merged reply reached the page.
            if (import.meta.env.MODE !== 'production') performance.mark('diggit:merged', { detail: trimmed });
            clearTimeout(ceilingTimer.current);
            setMeaningPending(false);
            setResponse((prev) => (decideApply(prev, merged, nextQueryId) === 'apply' ? merged : prev));
          },
          // The meaning leg is best effort: the keyword result stands, empty or not.
          () => {
            if (mine !== latest.current) return;
            clearTimeout(ceilingTimer.current);
            setMeaningPending(false);
            applyKeyword();
          },
        );
      },
      () => {
        if (mine === latest.current) setFailed(true);
      },
    );
  }, [trimmed, behind]);

  let status: SearchStatus;
  if (trimmed === '') status = behind ? 'building' : 'idle';
  else if (failed || (behind && indexFailed)) status = 'error';
  else if (behind) status = 'building';
  // A held first query (no previous list, meaning leg pending) is not "getting ready": the browse list stays.
  else status = response === null && !meaningPending ? 'building' : 'ready';

  return { status, response: trimmed === '' ? null : response, meaningPending: trimmed !== '' && meaningPending };
}
