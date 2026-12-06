import { useSyncExternalStore } from 'react';
import type { FailureKind } from '@/embed/failure';
import { bgMsg, searchMsg } from '@/messaging/protocol';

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
let denyPermissionOn = false;
let shortcutValue: string | null = null;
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

/**
 * Outcome of the Connect handler's permission request in test builds: Playwright cannot click
 * Chrome's native prompt, so e2e builds resolve it granted, or declined after `denyPermission`.
 * `null` (always, in production) means: ask Chrome for real.
 */
export function permissionOverride(): boolean | null {
  if (!enabled) return null;
  if (denyPermissionOn) return false;
  return import.meta.env.MODE === 'e2e' ? true : null;
}

/**
 * The shortcut string the hint reads in place of `commands.getAll` after `setShortcut` (`''` is unassigned), or `null`
 * (always, in production) to read Chrome's real binding. Only the value changes: the re-read still happens on focus and
 * visibilitychange, so the e2e exercises the real path.
 */
export function shortcutOverride(): string | null {
  return enabled ? shortcutValue : null;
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
    denyPermission: () => {
      denyPermissionOn = true;
    },
    /** Sets what this document's shortcut hint reads (`''` unassigned, `'Alt+Shift+P'`); read again on the next focus. */
    setShortcut: (value: string | null) => {
      shortcutValue = value;
    },
    /**
     * Makes the on-device model fail now with a closed kind (`load`, `oom`, `lost`, `other`), which shows the
     * unavailable state and Retry; `null` clears it so the next init (Retry) can succeed. Routed through the
     * offscreen document's `search.debug` seam, which does not exist in production builds.
     */
    failEmbed: async (kind: FailureKind | null) => {
      await bgMsg.sendMessage('offscreen.ensure');
      await searchMsg.sendMessage('search.debug', { failEmbed: kind });
    },
    /** Parks the meaning leg (`search.semantic`) until `holdSemantic(false)`: keyword results arrive, the merge waits. */
    holdSemantic: async (on: boolean) => {
      await bgMsg.sendMessage('offscreen.ensure');
      await searchMsg.sendMessage('search.debug', { holdSemantic: on });
    },
    /** Pseudo-random unit vectors for the first `count` items (perf at 10k without inference). Returns the count held. */
    seedVectors: async (count: number) => {
      await bgMsg.sendMessage('offscreen.ensure');
      return (await searchMsg.sendMessage('search.debug', { seedVectors: count })).seeded ?? 0;
    },
    /** EMB-01 control: the embed Worker's own global fetch to a remote URL. */
    canary: async () => {
      await bgMsg.sendMessage('offscreen.ensure');
      return (await searchMsg.sendMessage('search.debug', { canary: true })).canary;
    },
    releaseFirstRead: () => {
      firstReadReleased = true;
      for (const listener of listeners) listener();
    },
  };
}
