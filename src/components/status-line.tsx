import { useEffect, useRef, useState } from 'react';

/** Screen readers hear a change at most this often, so per-keystroke counts never chatter. */
const ANNOUNCE_EVERY_MS = 500;

/** The polite live region under the search field: counts, or `Getting search ready…`. */
export function StatusLine({ text }: { text: string }) {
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
    <p role="status" aria-live="polite" className="min-h-9 truncate pt-2 pb-3 text-xs text-muted-foreground">
      {shown}
    </p>
  );
}
