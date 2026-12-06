import { useEffect, useState } from 'react';
import { parseShortcut, type ShortcutKey } from '@/lib/shortcut';
import { shortcutOverride } from '@/lib/test-hooks';
import { PALETTE_COMMAND } from '@/palette/command';

export interface ShortcutState {
  /** `loading` until the first read finishes: nothing renders then, so nothing else moves. */
  status: 'loading' | 'assigned' | 'unassigned';
  keys: ShortcutKey[];
  spoken: string;
}

const LOADING: ShortcutState = { status: 'loading', keys: [], spoken: '' };

async function readShortcut(): Promise<ShortcutState> {
  try {
    // A test build can stand in for Chrome's answer; production always asks Chrome.
    const override = shortcutOverride();
    const raw =
      override ?? (await browser.commands.getAll()).find((command) => command.name === PALETTE_COMMAND)?.shortcut ?? '';
    const parsed = parseShortcut(raw);
    return parsed ? { status: 'assigned', keys: parsed.keys, spoken: parsed.spoken } : { status: 'unassigned', keys: [], spoken: '' };
  } catch {
    // Not readable: show nothing rather than a wrong "No shortcut set".
    return LOADING;
  }
}

/**
 * The live quick-search shortcut, read from the commands API. Re-read when the page regains focus or becomes
 * visible again (the user returns from Chrome's shortcuts page); `commands.onChanged` is subscribed only where it exists.
 */
export function useShortcut(): ShortcutState {
  const [state, setState] = useState<ShortcutState>(LOADING);

  useEffect(() => {
    let live = true;
    const reread = () => {
      void readShortcut().then((next) => {
        if (live) setState((prev) => (next.status === 'loading' ? prev : next));
      });
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') reread();
    };
    reread();
    window.addEventListener('focus', reread);
    document.addEventListener('visibilitychange', onVisible);
    // Not in Chrome 156 (an unconditional call would throw); present in other browsers.
    const onChanged = (browser.commands as { onChanged?: { addListener(l: () => void): void; removeListener(l: () => void): void } })
      .onChanged;
    onChanged?.addListener(reread);
    return () => {
      live = false;
      window.removeEventListener('focus', reread);
      document.removeEventListener('visibilitychange', onVisible);
      onChanged?.removeListener(reread);
    };
  }, []);

  return state;
}
