import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SemanticControl, SemanticSegment } from '@/components/semantic-status';
import { milestone, percent, type SemanticView } from '@/lib/semantic-copy';
import { cn } from '@/lib/utils';

/** Screen readers hear a change at most this often, so per-keystroke counts never chatter. */
const ANNOUNCE_EVERY_MS = 500;

/**
 * Milestone announcements for the semantic build (start, 25/50/75 %, done), spoken from a second, visually hidden
 * polite region so the per-batch digits stay silent. Adjusts state during render (no effect, no ref).
 */
function useMilestones(view: SemanticView | undefined): string {
  const [seen, setSeen] = useState<{ pct: number | null; text: string }>({ pct: null, text: '' });
  let pct: number | null = null;
  if (view?.kind === 'building') pct = percent(view.n, view.m);
  // A ready view only counts as "done" when a visible build ran before it.
  else if (view?.kind === 'ready') pct = seen.pct === null ? null : 100;
  if (pct !== seen.pct) setSeen({ pct, text: milestone(seen.pct, pct) ?? seen.text });
  return seen.text;
}

export interface StatusLineProps {
  /** The count segment (`40 saved items, newest first`, …). */
  text: string;
  /** Meaning-search state; undefined renders nothing semantic. */
  semantic?: SemanticView | undefined;
  /** Retry for the unavailable state. The button is a sibling of the live region. */
  onRetry?: (() => void) | undefined;
  /** A Retry request is in flight: the button is disabled. */
  retrying?: boolean;
  /** The row's last item (the shortcut hint). A sibling of the live region, so it is never announced as a status. */
  trailing?: ReactNode;
}

/**
 * The status row under the search field (UI-SPEC "Status line"): the polite live region holds the count segment
 * (throttled, truncates first) and the semantic segment (never truncates); the controls are siblings so their
 * labels are not re-announced; a second region speaks the semantic milestones.
 */
export function StatusLine({ text, semantic, onRetry, retrying = false, trailing }: StatusLineProps) {
  const [shown, setShown] = useState(text);
  const lastChange = useRef(0);
  const milestoneText = useMilestones(semantic);

  useEffect(() => {
    if (text === shown) return;
    const wait = Math.max(0, ANNOUNCE_EVERY_MS - (Date.now() - lastChange.current));
    const timer = setTimeout(() => {
      lastChange.current = Date.now();
      setShown(text);
    }, wait);
    return () => clearTimeout(timer);
  }, [text, shown]);

  const showSegment = semantic !== undefined && semantic.kind !== 'ready';
  // The unavailable sentence needs the whole row on a narrow page, so the count segment gives way there. At any
  // width it also gives way first: flex-shrink is proportional to size, so a factor that dwarfs the sentence's makes
  // the count collapse completely before the sentence shows an ellipsis (a factor of 100 still clipped it at 1280px).
  const unavailable = semantic?.kind === 'unavailable';
  return (
    <div className="flex min-h-9 items-center gap-2 pt-2 pb-3 text-xs text-muted-foreground">
      <p role="status" aria-live="polite" className="flex min-w-0 items-center">
        <span className={cn('min-w-0 truncate', unavailable && 'shrink-100000 @max-narrow:hidden')}>
          {shown}
          {/* While the sentence shows, the separator lives inside the count so it goes with it (no orphan dot). */}
          {unavailable && showSegment && shown !== '' && <span className="whitespace-pre"> · </span>}
        </span>
        {!unavailable && showSegment && shown !== '' && <span className="shrink-0 whitespace-pre"> · </span>}
        {showSegment && <SemanticSegment view={semantic} />}
      </p>
      {semantic !== undefined && <SemanticControl view={semantic} onRetry={onRetry} retrying={retrying} />}
      <span aria-live="polite" aria-atomic="true" className="sr-only">
        {milestoneText}
      </span>
      {trailing !== undefined && <div className="ml-auto flex shrink-0 items-center">{trailing}</div>}
    </div>
  );
}
