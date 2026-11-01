import { useEffect, useRef, useState } from 'react';

/** Screen readers hear a change at most this often (same throttle as the search status line). */
const ANNOUNCE_EVERY_MS = 500;

export interface SyncIndicatorProps {
  /** Any platform is syncing. */
  syncing: boolean;
  /** How many platforms need attention. */
  attentionCount: number;
}

/** `Syncing…` > `Reddit needs attention` / `{n} platforms need attention` > nothing. */
export function SyncIndicator({ syncing, attentionCount }: SyncIndicatorProps) {
  let text = '';
  if (syncing) text = 'Syncing…';
  else if (attentionCount === 1) text = 'Reddit needs attention';
  else if (attentionCount > 1) text = `${attentionCount} platforms need attention`;

  const [shown, setShown] = useState(text);
  const lastChange = useRef(0);

  useEffect(() => {
    if (text === shown) return;
    const wait = Math.max(0, ANNOUNCE_EVERY_MS - (Date.now() - lastChange.current));
    const timer = setTimeout(() => {
      lastChange.current = Date.now();
      setShown(text);
    }, wait);
    return () => clearTimeout(timer);
  }, [text, shown]);

  return (
    <span role="status" aria-live="polite" className="text-xs text-muted-foreground @max-narrow:sr-only">
      {shown}
    </span>
  );
}
