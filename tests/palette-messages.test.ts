import { describe, expect, it } from 'vitest';
import { resolveOpenUrl } from '@/lib/safe-href';
import { onPaletteClose, onPaletteOpen, onPaletteOpenApp, onShortcutsOpen, type PaletteMessageDeps } from '@/palette/messages';

const EXTENSION_ID = 'diggit-extension-id';
const getURL = (path: string) => `chrome-extension://${EXTENSION_ID}${path}`;

/** In-memory deps that record every call: the handlers take everything through them, so no browser is needed. */
function fakeDeps() {
  const created: { url: string; active: boolean; openerTabId?: number }[] = [];
  const closed: number[] = [];
  const openedApp: string[] = [];
  const deps: PaletteMessageDeps = {
    extensionId: EXTENSION_ID,
    getURL,
    createTab: async (options) => {
      created.push(options);
    },
    closeInTab: async (tabId) => {
      closed.push(tabId);
    },
    openApp: async (query) => {
      openedApp.push(query);
    },
  };
  return { deps, created, closed, openedApp };
}

describe('resolveOpenUrl', () => {
  it('returns an https URL unchanged', () => {
    expect(resolveOpenUrl('https://example.com/post?id=1', getURL)).toBe('https://example.com/post?id=1');
  });

  it('turns the library page into an extension URL', () => {
    expect(resolveOpenUrl('/app.html', getURL)).toBe(`chrome-extension://${EXTENSION_ID}/app.html`);
  });

  it('turns a sample page into an extension URL', () => {
    expect(resolveOpenUrl('/app.html#/sample/x', getURL)).toBe(`chrome-extension://${EXTENSION_ID}/app.html#/sample/x`);
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    'http://example.com/',
    'file:///etc/passwd',
    'chrome://settings',
    '/app.html#/other',
    '',
  ])('rejects %j', (href) => {
    expect(resolveOpenUrl(href, getURL)).toBeNull();
  });
});

describe('onPaletteOpen', () => {
  it('rejects a sender that is not this extension and opens no tab', async () => {
    const { deps, created } = fakeDeps();
    await expect(
      onPaletteOpen({ url: 'https://example.com/', background: false }, { id: 'someone-else', tab: { id: 3 } }, deps),
    ).rejects.toThrow('Rejected: sender is not this extension');
    expect(created).toEqual([]);
  });

  it('rejects a sender with no id', async () => {
    const { deps, created } = fakeDeps();
    await expect(onPaletteOpen({ url: 'https://example.com/', background: false }, {}, deps)).rejects.toThrow('Rejected');
    expect(created).toEqual([]);
  });

  it('rejects a URL the allow-list refuses and opens no tab', async () => {
    const { deps, created } = fakeDeps();
    await expect(
      onPaletteOpen({ url: 'javascript:alert(1)', background: false }, { id: EXTENSION_ID, tab: { id: 3 } }, deps),
    ).rejects.toThrow('Rejected: url');
    expect(created).toEqual([]);
  });

  it('opens a foreground tab next to the palette tab', async () => {
    const { deps, created } = fakeDeps();
    const result = await onPaletteOpen({ url: 'https://example.com/a', background: false }, { id: EXTENSION_ID, tab: { id: 7 } }, deps);
    expect(result).toEqual({ opened: true });
    expect(created).toEqual([{ url: 'https://example.com/a', active: true, openerTabId: 7 }]);
  });

  it('opens a background tab when asked', async () => {
    const { deps, created } = fakeDeps();
    await onPaletteOpen({ url: 'https://example.com/a', background: true }, { id: EXTENSION_ID, tab: { id: 7 } }, deps);
    expect(created[0]?.active).toBe(false);
  });

  it('accepts a sender without a tab (the popup page) and sets no opener', async () => {
    const { deps, created } = fakeDeps();
    await onPaletteOpen({ url: 'https://example.com/a', background: false }, { id: EXTENSION_ID }, deps);
    expect(created).toHaveLength(1);
    expect(created[0]?.openerTabId).toBeUndefined();
  });

  it('opens a sample page through the extension URL', async () => {
    const { deps, created } = fakeDeps();
    await onPaletteOpen({ url: '/app.html#/sample/abc', background: false }, { id: EXTENSION_ID, tab: { id: 1 } }, deps);
    expect(created[0]?.url).toBe(`chrome-extension://${EXTENSION_ID}/app.html#/sample/abc`);
  });
});

describe('onPaletteClose', () => {
  it('rejects a foreign sender and closes nothing', async () => {
    const { deps, closed } = fakeDeps();
    await expect(onPaletteClose({ id: 'someone-else', tab: { id: 3 } }, deps)).rejects.toThrow(
      'Rejected: sender is not this extension',
    );
    expect(closed).toEqual([]);
  });

  it('rejects a sender without a tab and closes nothing', async () => {
    const { deps, closed } = fakeDeps();
    await expect(onPaletteClose({ id: EXTENSION_ID }, deps)).rejects.toThrow('Rejected: not the palette frame');
    expect(closed).toEqual([]);
  });

  it('closes the frame in the sender tab', async () => {
    const { deps, closed } = fakeDeps();
    await onPaletteClose({ id: EXTENSION_ID, tab: { id: 12 } }, deps);
    expect(closed).toEqual([12]);
  });
});

describe('onPaletteOpenApp', () => {
  it('rejects a sender that is not this extension and opens nothing', async () => {
    const { deps, openedApp } = fakeDeps();
    await expect(onPaletteOpenApp({ query: 'agency' }, { id: 'someone-else', tab: { id: 3 } }, deps)).rejects.toThrow(
      'Rejected: sender is not this extension',
    );
    expect(openedApp).toEqual([]);
  });

  it('rejects a sender with no id', async () => {
    const { deps, openedApp } = fakeDeps();
    await expect(onPaletteOpenApp({ query: 'agency' }, {}, deps)).rejects.toThrow('Rejected');
    expect(openedApp).toEqual([]);
  });

  it('opens the app with the query for a sender with a tab (the overlay frame)', async () => {
    const { deps, openedApp } = fakeDeps();
    await onPaletteOpenApp({ query: 'agency pricing' }, { id: EXTENSION_ID, tab: { id: 4 } }, deps);
    expect(openedApp).toEqual(['agency pricing']);
  });

  it('opens the app with the query for a sender without a tab (the popup page)', async () => {
    const { deps, openedApp } = fakeDeps();
    await onPaletteOpenApp({ query: 'agency' }, { id: EXTENSION_ID }, deps);
    expect(openedApp).toEqual(['agency']);
  });

  it('opens the app with no query when the payload carries something that is not text', async () => {
    const { deps, openedApp } = fakeDeps();
    await onPaletteOpenApp({ query: 42 as unknown as string }, { id: EXTENSION_ID }, deps);
    expect(openedApp).toEqual(['']);
  });
});

describe('onShortcutsOpen', () => {
  it('rejects a sender that is not this extension and opens nothing', async () => {
    const { deps, created } = fakeDeps();
    await expect(onShortcutsOpen({ id: 'someone-else' }, deps)).rejects.toThrow('Rejected: sender is not this extension');
    expect(created).toEqual([]);
  });

  it("opens Chrome's shortcut settings in an active tab, the one fixed URL", async () => {
    const { deps, created } = fakeDeps();
    await onShortcutsOpen({ id: EXTENSION_ID }, deps);
    expect(created).toEqual([{ url: 'chrome://extensions/shortcuts', active: true }]);
  });
});
