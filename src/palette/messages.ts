import { resolveOpenUrl } from '@/lib/safe-href';
import { SHORTCUTS_URL } from '@/lib/shortcut';
import { bgMsg } from '@/messaging/protocol';
import { PALETTE_CLOSE_MESSAGE } from '@/palette/command';

/** Where a message came from, as @webext-core/messaging hands it over. */
export interface PaletteSender {
  id?: string;
  tab?: { id?: number };
}

/** Everything the handlers need from the browser, so they run in plain Node tests. */
export interface PaletteMessageDeps {
  extensionId: string;
  getURL(path: string): string;
  createTab(options: { url: string; active: boolean; openerTabId?: number }): Promise<unknown>;
  /** Tells the palette host script in the tab's top frame to remove the frame. Never rejects. */
  closeInTab(tabId: number): Promise<void>;
  /** Opens the full page, or focuses the open one, with `query` seeded ('' for none). */
  openApp(query: string): Promise<void>;
}

/** `palette.open`: opens an allow-listed URL in a new tab. A sender without a tab (the popup page) is fine. */
export async function onPaletteOpen(
  data: { url: string; background: boolean },
  sender: PaletteSender,
  deps: PaletteMessageDeps,
): Promise<{ opened: boolean }> {
  if (sender.id !== deps.extensionId) throw new Error('Rejected: sender is not this extension');
  const url = resolveOpenUrl(data.url, deps.getURL);
  if (url === null) throw new Error('Rejected: url');
  await deps.createTab({ url, active: !data.background, openerTabId: sender.tab?.id });
  return { opened: true };
}

/** `palette.close`: removes the palette frame from the tab the message came from. */
export async function onPaletteClose(sender: PaletteSender, deps: PaletteMessageDeps): Promise<void> {
  if (sender.id !== deps.extensionId) throw new Error('Rejected: sender is not this extension');
  const tabId = sender.tab?.id;
  if (tabId === undefined) throw new Error('Rejected: not the palette frame');
  await deps.closeInTab(tabId);
}

/** `palette.openApp`: opens the full page with the palette's query. A sender without a tab (the popup page) is fine. */
export async function onPaletteOpenApp(data: { query: string }, sender: PaletteSender, deps: PaletteMessageDeps): Promise<void> {
  if (sender.id !== deps.extensionId) throw new Error('Rejected: sender is not this extension');
  await deps.openApp(typeof data.query === 'string' ? data.query : '');
}

/** `shortcuts.open`: opens Chrome's shortcut settings. One fixed URL, no input from the sender. */
export async function onShortcutsOpen(sender: PaletteSender, deps: PaletteMessageDeps): Promise<void> {
  if (sender.id !== deps.extensionId) throw new Error('Rejected: sender is not this extension');
  await deps.createTab({ url: SHORTCUTS_URL, active: true });
}

/** The real dependencies. `openApp` is the service worker's own open-or-focus function. */
export function browserPaletteMessageDeps(app: { openApp(query: string): Promise<void> }): PaletteMessageDeps {
  return {
    openApp: app.openApp,
    extensionId: browser.runtime.id,
    getURL: (path) => browser.runtime.getURL(path as '/app.html'),
    createTab: (options) => browser.tabs.create(options),
    closeInTab: async (tabId) => {
      try {
        // The raw message has no `type` or `id`, so @webext-core/messaging listeners ignore it. The frame may already be gone.
        await browser.tabs.sendMessage(tabId, PALETTE_CLOSE_MESSAGE, { frameId: 0 });
      } catch {
        // Nothing to close.
      }
    },
  };
}

/** Registers the handlers. Call synchronously inside defineBackground so a restarted worker hears them. */
export function registerPaletteMessages(deps: PaletteMessageDeps): void {
  bgMsg.onMessage('palette.open', ({ data, sender }) => onPaletteOpen(data, sender, deps));
  bgMsg.onMessage('palette.close', ({ sender }) => onPaletteClose(sender, deps));
  bgMsg.onMessage('palette.openApp', ({ data, sender }) => onPaletteOpenApp(data, sender, deps));
  bgMsg.onMessage('shortcuts.open', ({ sender }) => onShortcutsOpen(sender, deps));
}
