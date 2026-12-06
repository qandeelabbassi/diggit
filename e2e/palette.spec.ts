import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect, loadLibrary, openApp, test } from './fixtures';
import { hostKeys, hostPage, paletteCommand, paletteFrame, startFakeHost, tabIdFor, type FakeHost } from './palette-fixtures';

/**
 * Phase 6, the overlay shell (QS-01, QS-03, D-08, D-09). The service worker hook `paletteCommand` is the function the
 * keyboard shortcut calls; the e2e build injects through its localhost host permissions.
 */

let host: FakeHost;

test.beforeEach(async () => {
  host = await startFakeHost({
    '/': { body: hostPage('<h1>A normal page</h1><input id="host-input">') },
    '/notes.txt': { body: 'Just some plain text.', type: 'text/plain' },
  });
});

test.afterEach(async () => {
  await host.close();
});

/**
 * Loads the standard library through the full page first. On an empty profile the palette opens in its pending state
 * with the field focused, then switches to first run once the empty library is known: the field is disabled and the
 * first-run button takes focus (06-08). A test that types or checks field focus without a library races that switch;
 * the slower CI runner lost it (2026-12-07).
 */
async function withLibrary(sw: Worker, context: BrowserContext): Promise<void> {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');
}

test('the command opens one focused palette and the host page sees no key (QS-01, QS-03)', async ({ context, sw }) => {
  await withLibrary(sw, context);
  const page = await context.newPage();
  await page.goto(host.url('/'));
  const outcome = await paletteCommand(sw, await tabIdFor(sw, host.url('/')));
  expect(outcome).toBe('opened');

  await expect(page.locator('iframe[title="Diggit search"]')).toHaveCount(1);
  const field = paletteFrame(page).locator('#search-input');
  await expect(field).toBeFocused();

  await page.keyboard.type('abc');
  await expect(field).toHaveValue('abc');
  expect(await hostKeys(page)).toEqual([]);
});

test('a second press closes the palette and gives focus back to the host element (D-08)', async ({ context, sw }) => {
  await withLibrary(sw, context);
  const page = await context.newPage();
  await page.goto(host.url('/'));
  await page.locator('#host-input').focus();
  const tabId = await tabIdFor(sw, host.url('/'));

  expect(await paletteCommand(sw, tabId)).toBe('opened');
  await expect(paletteFrame(page).locator('#search-input')).toBeFocused();
  expect(await paletteCommand(sw, tabId)).toBe('closed');

  await expect(page.locator('iframe[title="Diggit search"]')).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('host-input');
});

test('a non-HTML document takes the no-overlay path and draws nothing (D-09)', async ({ context, sw }) => {
  const page = await context.newPage();
  await page.goto(host.url('/notes.txt'));
  const outcome = await paletteCommand(sw, await tabIdFor(sw, host.url('/notes.txt')));
  expect(outcome).toBe('fallback');
  await expect(page.locator('iframe[title="Diggit search"]')).toHaveCount(0);
});

test('the overlay is a modal dialog that never animates; a scrim click and Esc close it (QS-02, D-04)', async ({
  context,
  sw,
}) => {
  // A library, so the palette opens on recent saves: the first-run state keeps its pickaxe strike and button transitions.
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');
  const page = await context.newPage();
  await page.goto(host.url('/'));
  const tabId = await tabIdFor(sw, host.url('/'));
  const iframes = page.locator('iframe[title="Diggit search"]');
  const frame = paletteFrame(page);
  const field = frame.locator('#search-input');

  expect(await paletteCommand(sw, tabId)).toBe('opened');
  await expect(field).toBeFocused();
  // The dialog is labelled and modal, and nothing fades or zooms in.
  const panel = frame.getByTestId('palette-panel');
  await expect(panel).toHaveAttribute('role', 'dialog');
  await expect(panel).toHaveAccessibleName('Search Diggit');
  // Right after opening, only the field's own 150 ms focus colour transition may run (never a fade or zoom of the
  // dialog); it settles to nothing.
  const running = await frame.locator('body').evaluate(() =>
    document
      .getAnimations()
      .filter((animation) => animation instanceof CSSAnimation || !(animation.effect as KeyframeEffect).target?.closest('[data-slot="input-group"]'))
      .map((animation) => animation.id || (animation as CSSAnimation).animationName || 'transition'),
  );
  expect(running).toEqual([]);
  await expect.poll(() => frame.locator('body').evaluate(() => document.getAnimations().length)).toBe(0);

  // A click on the scrim, outside the panel, closes the frame.
  await page.mouse.click(20, 20);
  await expect(iframes).toHaveCount(0);

  // Esc closes whatever the query, and the next open starts empty.
  expect(await paletteCommand(sw, tabId)).toBe('opened');
  await expect(field).toBeFocused();
  await page.keyboard.type('pricing');
  await expect(field).toHaveValue('pricing');
  await page.keyboard.press('Escape');
  await expect(iframes).toHaveCount(0);

  expect(await paletteCommand(sw, tabId)).toBe('opened');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('');
  expect(await hostKeys(page)).toEqual([]);
});

/** The hrefs of the first `n` rows the full page lists for a query (it virtualizes, so only the top rows are in the DOM). */
async function fullPageHrefs(app: Page, query: string, n: number): Promise<string[]> {
  await app.locator('#search-input').fill(query);
  const rows = app.getByTestId('item-row');
  await expect(app.getByText(new RegExp(`results? for .${query}.`))).toBeVisible();
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(n);
  return Promise.all(Array.from({ length: n }, (_, i) => rows.nth(i).getAttribute('href').then((href) => href ?? '')));
}

test('the palette lists what the full page lists and Enter opens the item (QS-01, QS-02, D-03)', async ({ context, sw }) => {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');
  const expected = await fullPageHrefs(app, 'pricing', 8);

  const page = await context.newPage();
  await page.goto(host.url('/'));
  expect(await paletteCommand(sw, await tabIdFor(sw, host.url('/')))).toBe('opened');
  const frame = paletteFrame(page);
  await expect(frame.locator('#search-input')).toBeFocused();

  await page.keyboard.type('pricing');
  const rows = frame.getByTestId('palette-row');
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(8);
  expect(await rows.count()).toBeLessThanOrEqual(50);
  const hrefs = await Promise.all(Array.from({ length: 8 }, (_, i) => rows.nth(i).getAttribute('href').then((href) => href ?? '')));
  expect(hrefs).toEqual(expected);
  await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
  expect(await hostKeys(page)).toEqual([]);

  const opened = context.waitForEvent('page');
  await page.keyboard.press('Enter');
  const tab = await opened;
  await tab.waitForLoadState('domcontentloaded');
  expect(tab.url()).toContain('/app.html#/sample/');
  await expect(page.locator('iframe[title="Diggit search"]')).toHaveCount(0);
  expect(await hostKeys(page)).toEqual([]);
});

test('arrows clamp, Esc closes and forgets the query, a click opens, and the host sees no key (QS-02, QS-03)', async ({
  context,
  sw,
}) => {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');

  const page = await context.newPage();
  await page.goto(host.url('/'));
  const tabId = await tabIdFor(sw, host.url('/'));
  const iframes = page.locator('iframe[title="Diggit search"]');
  const frame = paletteFrame(page);
  const field = frame.locator('#search-input');
  const rows = frame.getByTestId('palette-row');
  const selectedRow = async () => rows.evaluateAll((all) => all.findIndex((row) => row.getAttribute('aria-selected') === 'true'));

  // Clamp: no wrap at either end.
  expect(await paletteCommand(sw, tabId)).toBe('opened');
  await expect(field).toBeFocused();
  await page.keyboard.type('pricing');
  await expect.poll(() => rows.count()).toBeGreaterThan(2);
  const count = await rows.count();
  await page.keyboard.press('ArrowUp');
  expect(await selectedRow()).toBe(0);
  await page.keyboard.press('ArrowDown');
  expect(await selectedRow()).toBe(1);
  await page.keyboard.press('ArrowUp');
  expect(await selectedRow()).toBe(0);
  // The Open all option is the last option: the arrows rest on it, and the option count includes it.
  const openAll = frame.getByTestId('palette-open-all');
  for (let i = 0; i < count + 3; i++) await page.keyboard.press('ArrowDown');
  expect(await selectedRow()).toBe(-1);
  await expect(openAll).toHaveAttribute('aria-selected', 'true');
  await expect(openAll).toHaveAttribute('aria-posinset', String(count + 1));
  await expect(openAll).toHaveAttribute('aria-setsize', String(count + 1));
  await expect(rows.first()).toHaveAttribute('aria-setsize', String(count + 1));
  await expect(field).toHaveAttribute('aria-activedescendant', `palette-results-option-${count}`);
  await page.keyboard.press('ArrowUp');
  expect(await selectedRow()).toBe(count - 1);
  await expect(field).toHaveAttribute('aria-activedescendant', `palette-results-option-${count - 1}`);

  // Esc closes whatever the query, and the next open starts empty.
  await page.keyboard.press('Escape');
  await expect(iframes).toHaveCount(0);
  expect(await paletteCommand(sw, tabId)).toBe('opened');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('');

  // A plain click on a row opens it like Enter.
  await page.keyboard.type('pricing');
  await expect.poll(() => rows.count()).toBeGreaterThan(2);
  const opened = context.waitForEvent('page');
  await rows.nth(1).click();
  const tab = await opened;
  await tab.waitForLoadState('domcontentloaded');
  expect(tab.url()).toContain('/app.html#/sample/');
  await expect(iframes).toHaveCount(0);

  // Typing, moving, Esc and the click never reached the host.
  expect(await hostKeys(page)).toEqual([]);
});

test('before typing the palette lists the 8 newest saves, in the full page order, under Recent saves (D-02)', async ({
  context,
  sw,
}) => {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');
  // The full page, empty query: its first 8 browse rows, and the `/` hint in its field.
  const browseRows = app.getByTestId('item-row');
  await expect.poll(() => browseRows.count()).toBeGreaterThanOrEqual(8);
  const browseHrefs = await Promise.all(
    Array.from({ length: 8 }, (_, i) => browseRows.nth(i).getAttribute('href').then((href) => href ?? '')),
  );
  await expect(app.locator('kbd').filter({ hasText: /^\/$/ })).toBeVisible();
  await app.locator('#search-input').fill('pricing');
  const total = (await app.getByText(/results? for .pricing./).first().textContent())?.trim() ?? '';
  expect(total).toMatch(/^[\d,]+ results? for “pricing”$/);

  const page = await context.newPage();
  await page.goto(host.url('/'));
  expect(await paletteCommand(sw, await tabIdFor(sw, host.url('/')))).toBe('opened');
  const frame = paletteFrame(page);
  await expect(frame.locator('#search-input')).toBeFocused();

  const rows = frame.getByTestId('palette-row');
  await expect(rows).toHaveCount(8);
  const hrefs = await Promise.all(Array.from({ length: 8 }, (_, i) => rows.nth(i).getAttribute('href').then((href) => href ?? '')));
  expect(hrefs).toEqual(browseHrefs);
  await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
  await expect(frame.getByTestId('palette-label')).toHaveText('Recent saves');
  await expect(frame.getByTestId('palette-open-all')).toHaveCount(0);
  // The palette field has no `/` hint (the palette has no such shortcut).
  await expect(frame.locator('kbd').filter({ hasText: /^\/$/ })).toHaveCount(0);

  // The label row is the one polite live region, and it reads what the full page's status line reads.
  await expect(frame.getByRole('status')).toHaveCount(1);
  await page.keyboard.type('pricing');
  await expect(frame.getByTestId('palette-label')).toHaveText(total);
  await expect(frame.getByTestId('palette-open-all')).toBeVisible();
});

test('the footer lists labelled key hints that shrink below 560px, and Tab stays inside the panel (D-04)', async ({
  context,
  sw,
}) => {
  await withLibrary(sw, context);
  const page = await context.newPage();
  await page.goto(host.url('/'));
  const tabId = await tabIdFor(sw, host.url('/'));
  expect(await paletteCommand(sw, tabId)).toBe('opened');
  const frame = paletteFrame(page);
  const field = frame.locator('#search-input');
  await expect(field).toBeFocused();

  const shortcuts = frame.getByRole('list', { name: 'Keyboard shortcuts' });
  await expect(shortcuts).toBeVisible();
  for (const label of ['Up arrow', 'Down arrow', 'Escape']) await expect(shortcuts.getByRole('img', { name: label })).toHaveCount(1);
  // Enter appears twice (open, and background with the modifier before it).
  await expect(shortcuts.getByRole('img', { name: 'Enter' })).toHaveCount(2);
  const mac = await frame.locator('body').evaluate(() => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    return /mac/i.test(nav.userAgentData?.platform || nav.platform || '');
  });
  await expect(shortcuts.getByRole('img', { name: mac ? 'Command' : 'Control' })).toHaveCount(1);
  await expect(shortcuts.getByRole('img', { name: mac ? 'Control' : 'Command' })).toHaveCount(0);
  for (const word of ['move', 'open', 'background', 'close']) await expect(shortcuts.getByText(word, { exact: true })).toBeVisible();

  // Tab never leaves the panel, with an empty field and with a query (the clear button is a second stop).
  const panel = frame.getByTestId('palette-panel');
  // The dialog's focus guards hand focus back to the panel a moment after the key, so poll for it.
  const insidePanel = () => panel.evaluate((el) => el.contains(document.activeElement));
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab');
    await expect.poll(insidePanel).toBe(true);
  }
  await field.focus();
  await page.keyboard.type('pri');
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab');
    await expect.poll(insidePanel).toBe(true);
    await page.keyboard.press('Shift+Tab');
    await expect.poll(insidePanel).toBe(true);
  }

  // Narrower than 560px the move and background hints give way; open and close stay.
  await page.keyboard.press('Escape');
  await expect(page.locator('iframe[title="Diggit search"]')).toHaveCount(0);
  await page.setViewportSize({ width: 500, height: 700 });
  expect(await paletteCommand(sw, tabId)).toBe('opened');
  await expect(field).toBeFocused();
  for (const word of ['move', 'background']) await expect(shortcuts.getByText(word, { exact: true })).toBeHidden();
  for (const word of ['open', 'close']) await expect(shortcuts.getByText(word, { exact: true })).toBeVisible();
});

/** Opens the palette on the host tab and types `query`; resolves once the Open all option shows. */
async function typeInPalette(sw: Worker, page: Page, tabId: number, query: string) {
  // The host tab is in front, as it is when a user presses the shortcut (Open all brings the full page forward).
  await page.bringToFront();
  expect(await paletteCommand(sw, tabId)).toBe('opened');
  const frame = paletteFrame(page);
  await expect(frame.locator('#search-input')).toBeFocused();
  await page.keyboard.type(query);
  const openAll = frame.getByTestId('palette-open-all');
  await expect(openAll).toBeVisible();
  return { frame, openAll };
}

/** The full page shows `query`: the field holds it, focused, row 1 is selected and the hash is back to `#/`. */
async function expectSeeded(app: Page, query: string) {
  await expect(app.locator('#search-input')).toHaveValue(query);
  await expect(app.locator('#search-input')).toBeFocused();
  await expect(app.getByTestId('item-row').first()).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => new URL(app.url()).hash).toBe('#/');
}

test('Open all opens the full page with the query seeded, focused and row 1 selected (QS-01, QS-02, D-03)', async ({
  context,
  sw,
  extensionId,
}) => {
  // Load the library, then close the full page so none is open when Open all runs.
  const first = await openApp(sw, context);
  await loadLibrary(first, 'standard');
  await first.close();

  const page = await context.newPage();
  await page.goto(host.url('/'));
  const tabId = await tabIdFor(sw, host.url('/'));
  const { frame, openAll } = await typeInPalette(sw, page, tabId, 'pricing');
  await expect(openAll).toHaveText(/^Open (all [\d,]+ results|1 result) in Diggit$/);
  const rows = frame.getByTestId('palette-row');
  const count = await rows.count();
  for (let i = 0; i < count + 2; i++) await page.keyboard.press('ArrowDown');
  await expect(openAll).toHaveAttribute('aria-selected', 'true');

  const opened = context.waitForEvent('page');
  await page.keyboard.press('Enter');
  const app = await opened;
  await app.waitForLoadState('domcontentloaded');
  expect(app.url().startsWith(`chrome-extension://${extensionId}/app.html`)).toBe(true);
  await expectSeeded(app, 'pricing');
  await expect(page.locator('iframe[title="Diggit search"]')).toHaveCount(0);
  expect(await hostKeys(page)).toEqual([]);
});

/** Whether the browser's active tab of its window is the full page (Playwright pages always report themselves visible). */
function appTabActive(sw: Worker): Promise<boolean> {
  return sw.evaluate(async () => {
    const api = (globalThis as unknown as { chrome: { tabs: { query(q: object): Promise<{ url?: string; active: boolean }[]> } } }).chrome;
    const tabs = await api.tabs.query({});
    return tabs.find((tab) => new URL(tab.url ?? 'about:blank').pathname === '/app.html')?.active ?? false;
  });
}

/** The pages of this context that show the full page. */
const appPages = (context: BrowserContext) => context.pages().filter((p) => new URL(p.url()).pathname === '/app.html');

test('Open all refocuses the open full page without reloading it (QS-01, D-03)', async ({ context, sw }) => {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');
  await app.evaluate(() => {
    (window as unknown as { __diggitMarker: string }).__diggitMarker = 'alive';
  });

  // The host tab opens last, so the full page is in the background when Open all runs.
  const page = await context.newPage();
  await page.goto(host.url('/'));
  await expect.poll(() => appTabActive(sw)).toBe(false);
  const tabId = await tabIdFor(sw, host.url('/'));
  const { openAll } = await typeInPalette(sw, page, tabId, 'agency');
  await openAll.click();

  await expect(page.locator('iframe[title="Diggit search"]')).toHaveCount(0);
  await expectSeeded(app, 'agency');
  await expect.poll(() => appTabActive(sw)).toBe(true);
  // The same document: nothing reloaded, and no second full page opened.
  expect(await app.evaluate(() => (window as unknown as { __diggitMarker?: string }).__diggitMarker)).toBe('alive');
  expect(appPages(context)).toHaveLength(1);
});

test('the same query seeds twice, and a reload never seeds again (A11)', async ({ context, sw }) => {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');
  const page = await context.newPage();
  await page.goto(host.url('/'));
  const tabId = await tabIdFor(sw, host.url('/'));

  const first = await typeInPalette(sw, page, tabId, 'agency');
  await first.openAll.click();
  await expectSeeded(app, 'agency');

  // Clear the field in the full page, then send the very same query again: it seeds again.
  await app.locator('#search-input').fill('');
  await expect(app.locator('#search-input')).toHaveValue('');
  const second = await typeInPalette(sw, page, tabId, 'agency');
  await second.openAll.click();
  await expectSeeded(app, 'agency');

  // Sending it while the field still holds it seeds again too (no change of state to render from).
  const third = await typeInPalette(sw, page, tabId, 'agency');
  await third.openAll.click();
  await expectSeeded(app, 'agency');
  expect(appPages(context)).toHaveLength(1);

  // The hash is cleared, so a reload shows the plain library: field empty, nothing re-seeded.
  expect(new URL(app.url()).hash).toBe('#/');
  await app.reload();
  await app.waitForLoadState('domcontentloaded');
  await expect(app.locator('#search-input')).toBeEnabled();
  await expect(app.locator('#search-input')).toHaveValue('');
  expect(new URL(app.url()).hash).toBe('#/');
});

/** Which tabs are active, by URL (Playwright pages always report themselves visible, so ask the browser). */
function activeTabUrls(sw: Worker): Promise<string[]> {
  return sw.evaluate(async () => {
    const api = (globalThis as unknown as { chrome: { tabs: { query(q: object): Promise<{ url?: string; active: boolean }[]> } } }).chrome;
    const tabs = await api.tabs.query({});
    return tabs.filter((tab) => tab.active).map((tab) => tab.url ?? '');
  });
}

test('Cmd/Ctrl+Enter, Cmd/Ctrl-click and middle-click open in the background and the palette stays (QS-02)', async ({
  context,
  sw,
}) => {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');

  const page = await context.newPage();
  await page.goto(host.url('/'));
  await page.bringToFront();
  const tabId = await tabIdFor(sw, host.url('/'));
  const iframes = page.locator('iframe[title="Diggit search"]');
  const frame = paletteFrame(page);
  const field = frame.locator('#search-input');
  const rows = frame.getByTestId('palette-row');

  expect(await paletteCommand(sw, tabId)).toBe('opened');
  await expect(field).toBeFocused();
  await page.keyboard.type('pricing');
  await expect.poll(() => rows.count()).toBeGreaterThan(3);

  // (a) Cmd/Ctrl+Enter on row 2: a new page opens, the host tab stays active, the palette keeps focus and selection.
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
  const openedA = context.waitForEvent('page');
  await page.keyboard.press('ControlOrMeta+Enter');
  const tabA = await openedA;
  await tabA.waitForLoadState('domcontentloaded');
  expect(tabA.url()).toContain('/app.html#/sample/');
  expect(await activeTabUrls(sw)).toEqual([host.url('/')]);
  await expect(iframes).toHaveCount(1);
  await expect(field).toBeFocused();
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(rows.nth(1).locator('svg.lucide-check')).toHaveCount(1);
  await expect(rows.nth(0).locator('svg.lucide-check')).toHaveCount(0);
  await expect(frame.getByText('Opened in a background tab')).toHaveCount(1);
  // The confirmation clears after about 2 s; the Check stays for the rest of the session.
  await expect(frame.getByText('Opened in a background tab')).toHaveCount(0, { timeout: 5_000 });
  await expect(rows.nth(1).locator('svg.lucide-check')).toHaveCount(1);

  // (b) A Cmd/Ctrl click and a middle click on row 3 do the same, and the selection does not move.
  const openedB = context.waitForEvent('page');
  await rows.nth(2).click({ modifiers: ['ControlOrMeta'] });
  const tabB = await openedB;
  await tabB.waitForLoadState('domcontentloaded');
  expect(tabB.url()).toContain('/app.html#/sample/');
  expect(await activeTabUrls(sw)).toEqual([host.url('/')]);
  await expect(iframes).toHaveCount(1);
  await expect(rows.nth(2).locator('svg.lucide-check')).toHaveCount(1);
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');

  const openedC = context.waitForEvent('page');
  await rows.nth(3).click({ button: 'middle' });
  const tabC = await openedC;
  await tabC.waitForLoadState('domcontentloaded');
  expect(tabC.url()).toContain('/app.html#/sample/');
  expect(await activeTabUrls(sw)).toEqual([host.url('/')]);
  await expect(iframes).toHaveCount(1);
  await expect(rows.nth(3).locator('svg.lucide-check')).toHaveCount(1);
  await expect(field).toBeFocused();
  expect(await hostKeys(page)).toEqual([]);
});

test('an empty library shows first run: disabled field, Open Diggit focused, Esc still closes (QS-01)', async ({ context, sw }) => {
  const page = await context.newPage();
  await page.goto(host.url('/'));
  const tabId = await tabIdFor(sw, host.url('/'));
  expect(await paletteCommand(sw, tabId)).toBe('opened');
  const frame = paletteFrame(page);

  await expect(frame.getByRole('heading', { name: 'Nothing saved here yet' })).toBeVisible();
  await expect(frame.getByText('Open Diggit to connect a platform or try the sample library.')).toBeVisible();
  await expect(frame.locator('#search-input')).toBeDisabled();
  const openDiggit = frame.getByRole('button', { name: 'Open Diggit' });
  await expect(openDiggit).toBeFocused();
  // No list, so no Open all and no rows.
  await expect(frame.getByTestId('palette-row')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(page.locator('iframe[title="Diggit search"]')).toHaveCount(0);
});

test('a failed search shows the error state, never a blank palette (QS-01)', async ({ context, sw }) => {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');

  const page = await context.newPage();
  await page.goto(host.url('/'));
  const tabId = await tabIdFor(sw, host.url('/'));
  expect(await paletteCommand(sw, tabId)).toBe('opened');
  const frame = paletteFrame(page);
  await expect(frame.locator('#search-input')).toBeFocused();
  await expect(frame.getByTestId('palette-row')).toHaveCount(8);

  // The palette frame is its own document: the page-side test hook lives there.
  const palette = page.frames().find((candidate) => candidate.url().includes('/palette.html'));
  if (!palette) throw new Error('The palette frame is not in the page');
  await palette.evaluate(() => (globalThis as unknown as { diggitPageHooks: { failSearch(): void } }).diggitPageHooks.failSearch());
  await page.keyboard.type('pricing');

  await expect(frame.getByRole('heading', { name: "Search isn't available right now" })).toBeVisible();
  await expect(frame.getByText("Diggit couldn't open its local library. Open Diggit to try again.")).toBeVisible();
  await expect(frame.getByRole('button', { name: 'Open Diggit' })).toBeVisible();
  await expect(frame.getByTestId('palette-row')).toHaveCount(0);
});

test('a query with no match shows Nothing matches and no Open all (QS-01, D-16)', async ({ context, sw }) => {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');

  const page = await context.newPage();
  await page.goto(host.url('/'));
  const tabId = await tabIdFor(sw, host.url('/'));
  expect(await paletteCommand(sw, tabId)).toBe('opened');
  const frame = paletteFrame(page);
  await expect(frame.locator('#search-input')).toBeFocused();
  await expect(frame.getByTestId('palette-row')).toHaveCount(8);

  await page.keyboard.type('zzqxv');
  await expect(frame.getByRole('heading', { name: 'Nothing matches “zzqxv”' })).toBeVisible();
  await expect(frame.getByText('Try fewer words, or a word you remember from the post itself rather than its title.')).toBeVisible();
  await expect(frame.getByTestId('palette-open-all')).toHaveCount(0);
  await expect(frame.getByTestId('palette-row')).toHaveCount(0);
  // The field stays live and focused.
  await expect(frame.locator('#search-input')).toBeFocused();
});
