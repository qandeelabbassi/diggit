import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SemanticControl, SemanticSegment } from '@/components/semantic-status';
import type { SemanticView } from '@/lib/semantic-copy';

/** Screen readers hear a change at most this often, so per-keystroke counts never chatter. */
const ANNOUNCE_EVERY_MS = 500;

export interface StatusLineProps {
  /** The count segment (`40 saved items, newest first`, …). */
  text: string;
  /** Meaning-search state; undefined renders nothing semantic. */
  semantic?: SemanticView | undefined;
  /** Retry control for the unavailable state; rendered next to the live region. */
  control?: ReactNode;
}

/**
 * The status row under the search field (UI-SPEC "Status line"): the polite live region holds the count segment
 * (throttled, truncates first) and the semantic segment (never truncates); the controls are siblings so their
 * labels are not re-announced; a second region speaks the semantic milestones.
 */
export function StatusLine({ text, semantic, control }: StatusLineProps) {
  const [shown, setShown] = useState(text);
  const lastChange = useRef(0);
  // Milestone text for the sr-only region (start, 25/50/75 %, done) is added with the screen-reader contract.
  const milestoneText = '';

  useEffect(() => {
    if (text === shown) return;
    const wait = Math.max(0, ANNOUNCE_EVERY_MS - (Date.now() - lastChange.current));
    const timer = setTimeout(() => {
      lastChange.current = Date.now();
      setShown(text);
    }, wait);
    return () => clearTimeout(timer);
  }, [text, shown]);

  const showSegment = semantic !== undefined && (semantic.kind === 'loading' || semantic.kind === 'building');
  return (
    <div className="flex min-h-9 items-center gap-2 pt-2 pb-3 text-xs text-muted-foreground">
      <p role="status" aria-live="polite" className="flex min-w-0 items-center">
        <span className="min-w-0 truncate">{shown}</span>
        {showSegment && shown !== '' && <span className="shrink-0 whitespace-pre"> · </span>}
        {showSegment && <SemanticSegment view={semantic} />}
      </p>
      {control}
      {semantic?.kind === 'ready' && <SemanticControl view={semantic} />}
      <span aria-live="polite" aria-atomic="true" className="sr-only">
        {milestoneText}
      </span>
    </div>
  );
}
