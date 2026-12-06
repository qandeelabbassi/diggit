import type { Page, Worker } from '@playwright/test';
import { expect, loadLibrary, openApp, test } from './fixtures';
import { paletteCommand, startFakeHost, tabIdFor } from './palette-fixtures';

/**
 * Phase 6, the popup fallback (QS-04, D-08, D-09). Where the overlay cannot run (chrome:// pages, PDFs, the Web Store, a
 * rejected injection) the shortcut opens the extension popup. Playwright does not expose the real popup as a Page, so the
 * POPUP context is observed from the service worker and the popup document is searched in a popup-type window.
 */

type ExtensionApi = {
  runtime: { getContexts(filter: { contextTypes: string[] }): Promise<{ documentUrl?: string }[]> };
  action: { getPopup(details: { tabId?: number }): Promise<string> };
};

/** The document URLs of every open popup context. */
function popupContexts(sw: Worker): Promise<string[]> {
  return sw.evaluate(async () => {
    const api = (globalThis as unknown as { chrome: ExtensionApi }).chrome;
    const contexts = await api.runtime.getContexts({ contextTypes: ['POPUP'] });
    return contexts.map((context) => context.documentUrl ?? '');
  });
}

/** What the toolbar button would open for a tab ('' means nothing is set, so the click fires `action.onClicked`). */
function popupSetting(sw: Worker, tabId?: number): Promise<string> {
  return sw.evaluate(
    async (id) => (globalThis as unknown as { chrome: ExtensionApi }).chrome.action.getPopup(id === undefined ? {} : { tabId: id }),
    tabId,
  );
}

/** The id of the active tab of the focused window (a chrome:// tab's url is hidden from the extension, so it cannot be found by url). */
function activeTabId(sw: Worker): Promise<number | undefined> {
  return sw.evaluate(async () => {
    const api = (globalThis as unknown as { chrome: { tabs: { query(q: object): Promise<{ id?: number }[]> } } }).chrome;
    return (await api.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id;
  });
}

/** The hrefs of the first `n` rows the full page lists for a query (it virtualizes, so only the top rows are in the DOM). */
async function fullPageHrefs(app: Page, query: string, n: number): Promise<string[]> {
  await app.locator('#search-input').fill(query);
  const rows = app.getByTestId('item-row');
  await expect(app.getByText(new RegExp(`results? for .${query}.`))).toBeVisible();
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(n);
  return Promise.all(Array.from({ length: n }, (_, i) => rows.nth(i).getAttribute('href').then((href) => href ?? '')));
}

test('on a chrome:// page the shortcut opens the popup and leaves the toolbar button untouched, and the popup page searches (QS-04)', async ({
  context,
  sw,
}) => {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');
  const expected = await fullPageHrefs(app, 'pricing', 8);

  // openPopup needs the active tab of the focused window.
  const restricted = await context.newPage();
  await restricted.goto('chrome://version');
  await restricted.bringToFront();
  const restrictedTab = await activeTabId(sw);
  expect(restrictedTab).toBeDefined();

  expect(await paletteCommand(sw)).toBe('fallback');
  await expect.poll(() => popupContexts(sw)).toEqual([expect.stringMatching(/\/palette-popup\.html$/)]);
  // Set for this one attempt and cleared again: the next toolbar click still opens the full page.
  expect(await popupSetting(sw, restrictedTab)).toBe('');
  expect(await popupSetting(sw)).toBe('');

  // The popup page itself, in a popup-type window (the real popup is not a Page).
  const opened = context.waitForEvent('page', (page) => page.url().endsWith('/palette-popup.html'));
  await sw.evaluate(async () => {
    const api = (globalThis as unknown as { chrome: { runtime: { getURL(path: string): string }; windows: { create(o: object): Promise<unknown> } } }).chrome;
    await api.windows.create({ url: api.runtime.getURL('palette-popup.html'), type: 'popup', width: 640, height: 592 });
  });
  const popup = await opened;
  await expect(popup.locator('#search-input')).toBeFocused();
  await popup.keyboard.type('pricing');
  const rows = popup.getByTestId('palette-row');
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(8);
  const hrefs = await Promise.all(Array.from({ length: 8 }, (_, i) => rows.nth(i).getAttribute('href').then((href) => href ?? '')));
  expect(hrefs).toEqual(expected);

  const tab = context.waitForEvent('page', (page) => page.url().includes('/app.html#/sample/'));
  await popup.keyboard.press('Enter');
  await tab;
  await expect.poll(() => popup.isClosed()).toBe(true);
});

/** The smallest PDF a viewer accepts: one empty page. */
const MINIMAL_PDF = Buffer.from(
  '%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n' +
    'trailer<</Root 1 0 R/Size 4>>\n%%EOF\n',
);

test('a PDF gets the popup instead of an overlay (D-09, QS-04)', async ({ context, sw }) => {
  const host = await startFakeHost({ '/doc.pdf': { body: MINIMAL_PDF, type: 'application/pdf' } });
  try {
    const page = await context.newPage();
    await page.goto(host.url('/doc.pdf')).catch(() => undefined);
    await page.bringToFront();
    const tabId = await tabIdFor(sw, host.url('/doc.pdf'));

    expect(await paletteCommand(sw, tabId)).toBe('fallback');
    await expect.poll(() => popupContexts(sw)).toEqual([expect.stringMatching(/\/palette-popup\.html$/)]);
    await expect(page.locator('iframe[title="Diggit search"]')).toHaveCount(0);
    expect(await popupSetting(sw, tabId)).toBe('');
  } finally {
    await host.close();
  }
});

test('a second press closes the popup and opens no second one (D-08 for the popup)', async ({ context, sw }) => {
  const restricted = await context.newPage();
  await restricted.goto('chrome://version');
  await restricted.bringToFront();

  expect(await paletteCommand(sw)).toBe('fallback');
  await expect.poll(() => popupContexts(sw)).toHaveLength(1);

  expect(await paletteCommand(sw)).toBe('fallback');
  await expect.poll(() => popupContexts(sw)).toHaveLength(0);
  // Nothing opens it again.
  await restricted.waitForTimeout(1000);
  expect(await popupContexts(sw)).toHaveLength(0);
  expect(await popupSetting(sw)).toBe('');
});

// Needs the network and the real Web Store, so CI never runs it; the headed UAT always does.
test('the Web Store gets the popup (opt-in: DIGGIT_E2E_WEBSTORE)', async ({ context, sw }) => {
  test.skip(!process.env.DIGGIT_E2E_WEBSTORE, 'set DIGGIT_E2E_WEBSTORE=1 to run this against the real Web Store');
  const page = await context.newPage();
  await page.goto('https://chromewebstore.google.com/');
  await page.bringToFront();

  expect(await paletteCommand(sw)).toBe('fallback');
  await expect.poll(() => popupContexts(sw)).toEqual([expect.stringMatching(/\/palette-popup\.html$/)]);
});
