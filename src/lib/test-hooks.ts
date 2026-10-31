import { useSyncExternalStore } from 'react';

/**
 * Page-side test seams for Playwright (non-production builds only). Production builds never set
 * `globalThis.diggitPageHooks` and ignore the `?e2e=` URL flag: every seam below stays inert.
 */
const enabled = import.meta.env.MODE !== 'production';

interface Gate {
  promise: Promise<void>;
  open(): void;
}

function makeGate(): Gate {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

let seedGate: Gate | null = null;
let failNext = false;
let failSearchOn = false;
let firstReadReleased = !(enabled && typeof location !== 'undefined' && new URLSearchParams(location.search).get('e2e') === 'hold-first-read');
const listeners = new Set<() => void>();

/** Resolves at once, or when `resumeSeed` is called after `pauseSeed` (awaited before the seed transaction opens). */
export function awaitSeedGate(): Promise<void> {
  return seedGate?.promise ?? Promise.resolve();
}

/** Passed to `seedDemo` as `afterChunk`: throws once after `failNextSeed`, which rolls the transaction back. */
export function seedFailureProbe(): void {
  if (!failNext) return;
  failNext = false;
  throw new Error('Injected seed failure (test hook)');
}

/** True after `failSearch`: the search transport rejects. */
export function searchShouldFail(): boolean {
  return failSearchOn;
}

/** True while `?e2e=hold-first-read` is set and `releaseFirstRead` has not been called. */
export function useFirstReadHeld(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => !firstReadReleased,
    () => false,
  );
}

if (enabled) {
  (globalThis as Record<string, unknown>).diggitPageHooks = {
    pauseSeed: () => {
      seedGate = makeGate();
    },
    resumeSeed: () => {
      seedGate?.open();
      seedGate = null;
    },
    failNextSeed: () => {
      failNext = true;
    },
    failSearch: () => {
      failSearchOn = true;
    },
    releaseFirstRead: () => {
      firstReadReleased = true;
      for (const listener of listeners) listener();
    },
  };
}
