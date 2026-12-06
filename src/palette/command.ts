/** The command name in the manifest (wxt.config.ts). Renaming it drops any key the user bound at chrome://extensions/shortcuts. */
export const PALETTE_COMMAND = 'open-palette';

/** The classic script the command injects (public/palette-host.js). */
export const PALETTE_HOST_FILE = 'palette-host.js';

/** What the service worker sends the injected script to close the frame. Keep in step with public/palette-host.js. */
export const PALETTE_CLOSE_MESSAGE = { diggitPalette: 'close' } as const;

/** What public/palette-host.js returns. */
export type HostResult = 'opened' | 'closed' | 'unsupported';

/** What one press of the shortcut came to: a palette opened or closed on the page, or the no-overlay path. */
export type PaletteOutcome = 'opened' | 'closed' | 'fallback';

export interface PaletteCommandDeps {
  /** The active tab of the last focused window, when the command did not carry a tab. */
  activeTabId(): Promise<number | undefined>;
  /** Runs the host script in the tab. Rejects where scripting is not allowed (chrome:// pages, the Web Store, ...). */
  inject(tabId: number): Promise<HostResult | undefined>;
  /** Starts the search backend while the frame loads. Never throws into the command. */
  warm(): void;
  /** The one path for every page that cannot host the overlay. */
  noOverlay(tabId: number | undefined): Promise<void>;
}

/** One press of the shortcut (and the e2e test hook, which calls the same function). */
export async function handlePaletteCommand(
  tab: { id?: number } | undefined,
  deps: PaletteCommandDeps,
): Promise<PaletteOutcome> {
  const tabId = tab?.id ?? (await deps.activeTabId());
  try {
    deps.warm();
  } catch {
    // A failed warm-up costs only a slower first search.
  }
  if (tabId === undefined) {
    await deps.noOverlay(undefined);
    return 'fallback';
  }
  let result: HostResult | undefined;
  try {
    result = await deps.inject(tabId);
  } catch {
    // chrome://, the Web Store, about:blank, a discarded tab, ...: any rejection means "no overlay here". The error
    // wording differs between builds and permission modes, so it is never read.
    result = undefined;
  }
  if (result === 'opened' || result === 'closed') return result;
  await deps.noOverlay(tabId);
  return 'fallback';
}

/** The real dependencies. `openApp` and `ensureOffscreen` are closures inside defineBackground. */
export function browserPaletteDeps({
  openApp,
  ensureOffscreen,
}: {
  openApp(): Promise<void>;
  ensureOffscreen(): Promise<boolean>;
}): PaletteCommandDeps {
  return {
    activeTabId: async () => (await browser.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id,
    inject: async (tabId) => {
      // WXT types the public script paths with a leading slash; Chrome resolves it against the extension root.
      const [first] = await browser.scripting.executeScript({ target: { tabId }, files: [`/${PALETTE_HOST_FILE}` as const] });
      return first?.result as HostResult | undefined;
    },
    warm: () => void ensureOffscreen().catch(() => undefined),
    // 06-04 replaces this with the popup.
    noOverlay: () => openApp(),
  };
}
