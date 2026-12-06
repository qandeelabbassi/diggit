/** The command name in the manifest (wxt.config.ts). Renaming it drops any key the user bound at chrome://extensions/shortcuts. */
export const PALETTE_COMMAND = 'open-palette';

/** The classic script the command injects (public/palette-host.js). */
export const PALETTE_HOST_FILE = 'palette-host.js';

/** What the service worker sends the injected script to close the frame. Keep in step with public/palette-host.js. */
export const PALETTE_CLOSE_MESSAGE = { diggitPalette: 'close' } as const;

/** The popup page that shows the palette where the overlay cannot run. Never named `popup`: WXT would make that the toolbar's default popup. */
export const PALETTE_POPUP_FILE = 'palette-popup.html';

/**
 * What the service worker sends the open popup to close it (a second press of the shortcut). No `type` or `id` key, so
 * @webext-core/messaging listeners ignore it. Keep in step with src/entrypoints/palette-popup/main.tsx.
 */
export const POPUP_CLOSE_MESSAGE = { diggitPopup: 'close' } as const;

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

export interface PopupFallbackDeps {
  /** Sets (or, with an empty string, clears) the popup of ONE tab. Never the global popup. */
  setPopup(tabId: number, popup: string): Promise<void>;
  /** Opens the action popup of the active tab. Rejects when the window has no toolbar, is inactive, and so on. */
  openPopup(): Promise<void>;
  /** Whether this extension's popup page is open right now. */
  popupOpen(): Promise<boolean>;
  /** Asks the open popup to close itself. */
  closePopup(): Promise<void>;
  /** The full page, opened or focused. */
  openApp(): Promise<void>;
}

/** What one press came to where the overlay cannot run: the popup opened, the open popup closed, or the full page. */
export type PopupFallbackResult = 'popup' | 'popup-closed' | 'app';

/**
 * The no-overlay path: the same palette in the extension popup, for this one press. The popup is set for one tab and one
 * attempt and always cleared again, so the toolbar button keeps opening the full page. It is never set globally: a
 * service worker killed before the clear would leave every toolbar click opening the popup, while a tab-scoped value
 * resets when that tab navigates. A popup that is already open is closed instead (the shortcut toggles), and presses
 * made while an attempt is still running share it, so a clear can never land between another press's set and open.
 */
export function createPopupFallback(deps: PopupFallbackDeps): (tabId: number | undefined) => Promise<PopupFallbackResult> {
  let inFlight: Promise<PopupFallbackResult> | undefined;

  async function attempt(tabId: number | undefined): Promise<PopupFallbackResult> {
    if (tabId === undefined) {
      await deps.openApp();
      return 'app';
    }
    if (await deps.popupOpen().catch(() => false)) {
      await deps.closePopup();
      return 'popup-closed';
    }
    try {
      await deps.setPopup(tabId, PALETTE_POPUP_FILE);
      await deps.openPopup();
      return 'popup';
    } catch {
      // "Browser window has no toolbar.", "Failed to open popup.", an inactive window, ...: whatever the reason, the
      // user still gets Diggit, in the full page, with no error UI.
      await deps.openApp();
      return 'app';
    } finally {
      // The popup stays open after its tab-scoped setting is cleared (verified in the phase spike).
      await deps.setPopup(tabId, '').catch(() => undefined);
    }
  }

  return (tabId) => {
    if (inFlight) return inFlight;
    const running = attempt(tabId).finally(() => {
      inFlight = undefined;
    });
    inFlight = running;
    return running;
  };
}

/** The real dependencies. `openApp` and `ensureOffscreen` are closures inside defineBackground. */
export function browserPaletteDeps({
  openApp,
  ensureOffscreen,
}: {
  openApp(): Promise<void>;
  ensureOffscreen(): Promise<boolean>;
}): PaletteCommandDeps {
  const popupFallback = createPopupFallback({
    setPopup: (tabId, popup) => browser.action.setPopup({ tabId, popup }),
    openPopup: () => browser.action.openPopup(),
    popupOpen: async () => (await browser.runtime.getContexts({ contextTypes: ['POPUP'] })).length > 0,
    closePopup: async () => {
      // No popup listening (it just closed) is not a failure.
      await browser.runtime.sendMessage(POPUP_CLOSE_MESSAGE).catch(() => undefined);
    },
    openApp,
  });
  return {
    activeTabId: async () => (await browser.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id,
    inject: async (tabId) => {
      // WXT types the public script paths with a leading slash; Chrome resolves it against the extension root.
      const [first] = await browser.scripting.executeScript({ target: { tabId }, files: [`/${PALETTE_HOST_FILE}` as const] });
      return first?.result as HostResult | undefined;
    },
    warm: () => void ensureOffscreen().catch(() => undefined),
    noOverlay: async (tabId) => void (await popupFallback(tabId)),
  };
}
