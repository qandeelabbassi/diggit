/** Chrome's own page for changing extension shortcuts. A plain link to it is blocked from extension pages, so the worker opens it. */
export const SHORTCUTS_URL = 'chrome://extensions/shortcuts';

/** One key cap of a shortcut, as Chrome's shortcuts page would draw it. */
export interface ShortcutKey {
  /** The text on the key cap (`K`, `Ctrl`, `⌘`). Mac modifiers also carry an `icon`. */
  label: string;
  /** Set for the four Mac modifier symbols, which render as icons. */
  icon?: 'command' | 'shift' | 'option' | 'control';
  /** The key in words for a screen reader (`Command`, `Control`, `K`). */
  spoken: string;
}

export interface ParsedShortcut {
  keys: ShortcutKey[];
  /** The keys in words, in the order Chrome reports them (`Shift Command K`). */
  spoken: string;
}

const MAC_MODIFIERS: Record<string, { icon: NonNullable<ShortcutKey['icon']>; spoken: string }> = {
  '⌃': { icon: 'control', spoken: 'Control' },
  '⌥': { icon: 'option', spoken: 'Option' },
  '⇧': { icon: 'shift', spoken: 'Shift' },
  '⌘': { icon: 'command', spoken: 'Command' },
};

const WORD_MODIFIERS: Record<string, { icon?: NonNullable<ShortcutKey['icon']>; spoken: string }> = {
  ctrl: { spoken: 'Control' },
  control: { spoken: 'Control' },
  macctrl: { spoken: 'Control' },
  shift: { spoken: 'Shift' },
  alt: { spoken: 'Alt' },
  command: { icon: 'command', spoken: 'Command' },
  search: { spoken: 'Search' },
};

/**
 * Parses the string `chrome.commands.getAll()` reports for a command. Chrome on macOS reports a run of modifier symbols
 * then the key (`⇧⌘K`); elsewhere `+`-separated words (`Ctrl+Shift+K`). Blank means unassigned (null). Keys and spoken
 * words keep the order Chrome reports, so Diggit shows exactly what Chrome's own shortcuts page shows.
 */
export function parseShortcut(raw: string): ParsedShortcut | null {
  const text = raw.trim();
  if (text === '') return null;

  const keys: ShortcutKey[] = [];
  const chars = [...text];
  // The Mac form: it starts with a modifier symbol.
  if (chars.length > 1 && chars[0]! in MAC_MODIFIERS) {
    let i = 0;
    while (i < chars.length - 1 && chars[i]! in MAC_MODIFIERS) {
      const mod = MAC_MODIFIERS[chars[i]!]!;
      keys.push({ label: chars[i]!, icon: mod.icon, spoken: mod.spoken });
      i += 1;
    }
    const key = chars.slice(i).join('');
    keys.push({ label: key, spoken: key });
  } else {
    const parts = text.split('+');
    for (const [index, part] of parts.entries()) {
      const modifier = index < parts.length - 1 ? WORD_MODIFIERS[part.toLowerCase()] : undefined;
      if (modifier) keys.push({ label: part, ...(modifier.icon ? { icon: modifier.icon } : {}), spoken: modifier.spoken });
      else keys.push({ label: part, spoken: part });
    }
  }
  return { keys, spoken: keys.map((key) => key.spoken).join(' ') };
}
