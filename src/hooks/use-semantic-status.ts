import { useCallback, useEffect, useRef, useState } from 'react';
import { deriveView, type SemanticSnapshot, type SemanticView } from '@/lib/semantic-copy';
import { searchMsg, type EmbedStatus } from '@/messaging/protocol';
import { ensureOffscreen } from './use-search';

/** Poll interval while the model loads or builds (also right after Retry), and otherwise. */
const FAST_MS = 500;
const SLOW_MS = 5_000;
/** The offscreen document is still starting, or was closed: try again soon. */
const RETRY_MS = 1_000;

export interface UseSemanticStatus {
  state: EmbedStatus['state'];
  n: number;
  m: number;
  k: number;
  backend: EmbedStatus['backend'];
  reason?: EmbedStatus['reason'];
  waiting: number;
  /** What the status line renders; undefined when nothing semantic should show. */
  view: SemanticView | undefined;
  /** A Retry request is in flight (the button is disabled meanwhile). */
  retrying: boolean;
  retry(): Promise<void>;
}

const OFF: EmbedStatus = { state: 'off', n: 0, m: 0, k: 0, backend: null, waiting: 0 };

function same(a: EmbedStatus, b: EmbedStatus): boolean {
  return (
    a.state === b.state &&
    a.n === b.n &&
    a.m === b.m &&
    a.k === b.k &&
    a.backend === b.backend &&
    a.reason === b.reason &&
    a.waiting === b.waiting
  );
}

/**
 * The on-device model as the status line needs it (SRCH-05). Polls the offscreen document: every 500 ms while the
 * model loads or builds (progress digits then change at most that often), every 5 s otherwise. Semantic work
 * never feeds the header's busy state. `enabled` is false when there is nothing to index, so an empty library
 * never starts the offscreen document just for this.
 */
export function useSemanticStatus(enabled: boolean): UseSemanticStatus {
  const [status, setStatus] = useState<EmbedStatus>(OFF);
  const [retrying, setRetrying] = useState(false);
  // Set once a full build was seen; afterwards a small catch-up stays silent (D-14).
  const [builtOnce, setBuiltOnce] = useState(false);
  const pollNow = useRef<() => Promise<void>>(() => Promise.resolve());

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async (): Promise<void> => {
      clearTimeout(timer);
      let next: EmbedStatus | null = null;
      try {
        await ensureOffscreen();
        next = await searchMsg.sendMessage('embed.status');
      } catch {
        // The document may have been closed: ask for it again on the next tick.
        void ensureOffscreen(true).catch(() => undefined);
      }
      if (cancelled) return;
      if (next) {
        if (next.state === 'ready' && next.m > 0) setBuiltOnce(true);
        const received = next;
        setStatus((prev) => (same(prev, received) ? prev : received));
      }
      const fast = next !== null && (next.state === 'loading' || next.state === 'building');
      timer = setTimeout(() => void tick(), next === null ? RETRY_MS : fast ? FAST_MS : SLOW_MS);
    };

    pollNow.current = tick;
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      pollNow.current = () => Promise.resolve();
    };
  }, [enabled]);

  const retry = useCallback(async () => {
    setRetrying(true);
    try {
      await ensureOffscreen();
      await searchMsg.sendMessage('embed.retry');
    } catch {
      // The next poll reports whatever state the model is in.
    }
    await pollNow.current();
    setRetrying(false);
  }, []);

  const snapshot: SemanticSnapshot = {
    state: status.state,
    n: status.n,
    m: status.m,
    k: status.k,
    backend: status.backend,
    waiting: status.waiting,
    ...(status.reason ? { reason: status.reason } : {}),
  };
  return {
    ...status,
    view: deriveView(snapshot, builtOnce),
    retrying,
    retry,
  };
}
