import { describe, expect, it } from 'vitest';
import {
  PALETTE_POPUP_FILE,
  POPUP_CLOSE_MESSAGE,
  createPopupFallback,
  handlePaletteCommand,
  type HostResult,
  type PaletteCommandDeps,
  type PopupFallbackDeps,
} from '@/palette/command';

/** In-memory deps that record every call: the handler takes everything through them, so no browser is needed. */
function fakeDeps(options: {
  activeTab?: number;
  inject?: (tabId: number) => Promise<HostResult | undefined>;
  warm?: () => void;
}) {
  const calls = { inject: [] as number[], noOverlay: [] as (number | undefined)[], warm: 0, activeTabId: 0 };
  const deps: PaletteCommandDeps = {
    activeTabId: async () => {
      calls.activeTabId += 1;
      return options.activeTab;
    },
    inject: async (tabId) => {
      calls.inject.push(tabId);
      return options.inject ? options.inject(tabId) : 'opened';
    },
    warm: () => {
      calls.warm += 1;
      options.warm?.();
    },
    noOverlay: async (tabId) => {
      calls.noOverlay.push(tabId);
    },
  };
  return { deps, calls };
}

describe('handlePaletteCommand', () => {
  it.each(['opened', 'closed'] as const)('returns %s as the host script reports it and never takes the no-overlay path', async (result) => {
    const { deps, calls } = fakeDeps({ inject: async () => result });
    expect(await handlePaletteCommand({ id: 7 }, deps)).toBe(result);
    expect(calls.inject).toEqual([7]);
    expect(calls.noOverlay).toEqual([]);
  });

  it('takes the no-overlay path once for an unsupported page (D-09)', async () => {
    const { deps, calls } = fakeDeps({ inject: async () => 'unsupported' });
    expect(await handlePaletteCommand({ id: 7 }, deps)).toBe('fallback');
    expect(calls.noOverlay).toEqual([7]);
  });

  it('takes the no-overlay path when the host script returns no result', async () => {
    const { deps, calls } = fakeDeps({ inject: async () => undefined });
    expect(await handlePaletteCommand({ id: 7 }, deps)).toBe('fallback');
    expect(calls.noOverlay).toEqual([7]);
  });

  it.each([
    'Cannot access a chrome:// URL',
    'The extensions gallery cannot be scripted.',
    'Cannot access contents of url "about:blank". Extension manifest must request permission to access this host.',
    'some wording this version of Chrome has not used before',
  ])('falls back on an injection rejected with "%s"', async (message) => {
    const { deps, calls } = fakeDeps({
      inject: async () => {
        throw new Error(message);
      },
    });
    expect(await handlePaletteCommand({ id: 3 }, deps)).toBe('fallback');
    expect(calls.noOverlay).toEqual([3]);
  });

  it('never injects when there is no tab id from the command or the active tab', async () => {
    const { deps, calls } = fakeDeps({ activeTab: undefined });
    expect(await handlePaletteCommand(undefined, deps)).toBe('fallback');
    expect(calls.inject).toEqual([]);
    expect(calls.noOverlay).toEqual([undefined]);
  });

  it("prefers the command's own tab over the active tab", async () => {
    const { deps, calls } = fakeDeps({ activeTab: 99 });
    await handlePaletteCommand({ id: 5 }, deps);
    expect(calls.inject).toEqual([5]);
    expect(calls.activeTabId).toBe(0);
  });

  it('uses the active tab when the command carries none', async () => {
    const { deps, calls } = fakeDeps({ activeTab: 42 });
    expect(await handlePaletteCommand({}, deps)).toBe('opened');
    expect(calls.inject).toEqual([42]);
  });

  it('warms the search backend, and a throwing warm-up never stops the injection', async () => {
    const { deps, calls } = fakeDeps({
      warm: () => {
        throw new Error('offscreen unavailable');
      },
    });
    expect(await handlePaletteCommand({ id: 1 }, deps)).toBe('opened');
    expect(calls.warm).toBe(1);
    expect(calls.inject).toEqual([1]);
  });
});

/** In-memory popup deps that record every call in order; each can be made to reject or to wait. */
function fakePopupDeps(
  options: {
    popupOpen?: boolean;
    openPopup?: () => Promise<void>;
    clearPopup?: () => Promise<void>;
    setPopupFirst?: () => Promise<void>;
  } = {},
) {
  const log: string[] = [];
  const deps: PopupFallbackDeps = {
    setPopup: async (tabId, popup) => {
      log.push(`setPopup(${tabId}, '${popup}')`);
      if (popup === '' && options.clearPopup) await options.clearPopup();
      if (popup !== '' && options.setPopupFirst) await options.setPopupFirst();
    },
    openPopup: async () => {
      log.push('openPopup');
      await options.openPopup?.();
    },
    popupOpen: async () => options.popupOpen ?? false,
    closePopup: async () => void log.push('closePopup'),
    openApp: async () => void log.push('openApp'),
  };
  return { deps, log };
}

describe('createPopupFallback', () => {
  it('opens the full page and touches no popup when there is no tab id', async () => {
    const { deps, log } = fakePopupDeps();
    expect(await createPopupFallback(deps)(undefined)).toBe('app');
    expect(log).toEqual(['openApp']);
  });

  it('closes a popup that is already open and sets and opens nothing (D-08 for the popup)', async () => {
    const { deps, log } = fakePopupDeps({ popupOpen: true });
    expect(await createPopupFallback(deps)(4)).toBe('popup-closed');
    expect(log).toEqual(['closePopup']);
  });

  it('sets the tab popup, opens it, then clears it, in that order, for that tab only', async () => {
    const { deps, log } = fakePopupDeps();
    expect(await createPopupFallback(deps)(4)).toBe('popup');
    expect(log).toEqual([`setPopup(4, '${PALETTE_POPUP_FILE}')`, 'openPopup', "setPopup(4, '')"]);
    expect(PALETTE_POPUP_FILE).toBe('palette-popup.html');
  });

  it.each(['Browser window has no toolbar.', 'Failed to open popup.', 'Cannot show popup for an inactive window'])(
    'opens the full page and still clears the tab popup when openPopup rejects with "%s"',
    async (message) => {
      const { deps, log } = fakePopupDeps({
        openPopup: async () => {
          throw new Error(message);
        },
      });
      expect(await createPopupFallback(deps)(4)).toBe('app');
      expect(log).toEqual([`setPopup(4, '${PALETTE_POPUP_FILE}')`, 'openPopup', 'openApp', "setPopup(4, '')"]);
    },
  );

  it('opens the full page when setting the popup itself rejects, and still tries to clear it', async () => {
    const { deps, log } = fakePopupDeps({
      setPopupFirst: async () => {
        throw new Error('No tab with id: 4.');
      },
    });
    expect(await createPopupFallback(deps)(4)).toBe('app');
    expect(log).toEqual([`setPopup(4, '${PALETTE_POPUP_FILE}')`, 'openApp', "setPopup(4, '')"]);
  });

  it('does not reject when clearing the tab popup rejects', async () => {
    const { deps } = fakePopupDeps({
      clearPopup: async () => {
        throw new Error('No tab with id: 4.');
      },
    });
    expect(await createPopupFallback(deps)(4)).toBe('popup');
  });

  it('shares one attempt between presses made before it settles, and runs again after it settles', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { deps, log } = fakePopupDeps({ openPopup: () => gate });
    const fallback = createPopupFallback(deps);
    const first = fallback(4);
    const second = fallback(4);
    await Promise.resolve();
    release();
    expect(await Promise.all([first, second])).toEqual(['popup', 'popup']);
    expect(log.filter((entry) => entry === `setPopup(4, '${PALETTE_POPUP_FILE}')`)).toHaveLength(1);
    expect(log.filter((entry) => entry === 'openPopup')).toHaveLength(1);

    expect(await fallback(4)).toBe('popup');
    expect(log.filter((entry) => entry === 'openPopup')).toHaveLength(2);
  });

  it('runs again after an attempt that fell back to the full page', async () => {
    let fail = true;
    const { deps, log } = fakePopupDeps({
      openPopup: async () => {
        if (fail) throw new Error('Failed to open popup.');
      },
    });
    const fallback = createPopupFallback(deps);
    expect(await fallback(4)).toBe('app');
    fail = false;
    expect(await fallback(4)).toBe('popup');
    expect(log.filter((entry) => entry === 'openApp')).toHaveLength(1);
  });
});

describe('POPUP_CLOSE_MESSAGE', () => {
  it('carries no key the messaging library routes on', () => {
    expect(POPUP_CLOSE_MESSAGE).toEqual({ diggitPopup: 'close' });
    expect(Object.keys(POPUP_CLOSE_MESSAGE)).not.toContain('type');
    expect(Object.keys(POPUP_CLOSE_MESSAGE)).not.toContain('id');
  });
});
