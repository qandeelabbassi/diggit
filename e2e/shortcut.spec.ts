// QS-05 on the full page: the live quick-search shortcut at the end of the status row, its popover, and Change shortcut
// opening Chrome's own shortcut settings (06-07).
import type { Frame, Page } from '@playwright/test';
import { expect, loadLibrary, openApp, test } from './fixtures';
import { hostPage, paletteCommand, paletteFrame, startFakeHost, tabIdFor } from './palette-fixtures';

// Chrome reports the suggested key as it is spelled on the OS it runs on (RESEARCH Pattern 5).
const NAME =
  process.platform === 'darwin'
    ? 'Quick search shortcut: Shift Command K from any page'
    : 'Quick search shortcut: Ctrl Shift K from any page';

const PALETTE_KEYS =
  process.platform === 'darwin' ? 'Quick search shortcut: Shift Command K' : 'Quick search shortcut: Control Shift K';

test('the status row ends with the live shortcut; its popover explains it and Change shortcut opens Chrome settings', async ({
  sw,
  context,
}) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  const field = page.getByLabel('Search saved items');
  await field.fill('pricing');

  const hint = page.getByRole('button', { name: NAME });
  await expect(hint).toBeVisible();
  // Never part of the polite live region, so it is not announced as a status.
  await expect(page.locator('p[role="status"]').getByRole('button')).toHaveCount(0);

  await hint.click();
  const popover = page.getByRole('dialog', { name: 'Quick search shortcut' });
  await expect(popover.getByText('Quick search shortcut', { exact: true })).toBeVisible();
  await expect(
    popover.getByText('Press it on any web page to search your saves without leaving the page.', { exact: true }),
  ).toBeVisible();
  await expect(popover.getByText("Opens Chrome's shortcut settings in a new tab.")).toBeVisible();

  // Esc closes the popover, focus returns to its trigger, and the query stays.
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  await expect(hint).toBeFocused();
  await expect(field).toHaveValue('pricing');

  await hint.click();
  const opened = context.waitForEvent('page', (p) => p.url().startsWith('chrome://extensions/shortcuts'));
  await page.getByRole('button', { name: 'Change shortcut' }).click();
  const settings = await opened;
  expect(settings.url()).toBe('chrome://extensions/shortcuts');
});

// The palette footer (06-09): the same keys and Change shortcut, which opens Chrome's page and closes the overlay (D-06).
test('the palette footer shows the live shortcut; Change shortcut is one Tab away, opens Chrome settings and closes the overlay', async ({
  context,
  sw,
}) => {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');

  const host = await startFakeHost({ '/': { body: hostPage('<h1>A normal page</h1>') } });
  try {
    const page = await context.newPage();
    await page.goto(host.url('/'));
    await page.bringToFront();
    expect(await paletteCommand(sw, await tabIdFor(sw, host.url('/')))).toBe('opened');
    const frame = paletteFrame(page);
    const field = frame.locator('#search-input');
    await expect(field).toBeFocused();

    await expect(frame.getByRole('img', { name: PALETTE_KEYS })).toBeVisible();
    const change = frame.getByRole('button', { name: 'Change shortcut' });
    await expect(change).toBeVisible();

    // Tab reaches Change shortcut from the field, and Shift+Tab goes back.
    await page.keyboard.press('Tab');
    await expect(change).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(field).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(change).toBeFocused();

    const opened = context.waitForEvent('page', (p) => p.url().startsWith('chrome://extensions/shortcuts'));
    await page.keyboard.press('Enter');
    expect((await opened).url()).toBe('chrome://extensions/shortcuts');
    await expect(page.locator('iframe[title="Diggit search"]')).toHaveCount(0);
  } finally {
    await host.close();
  }
});

// The edge states (06-09): unassigned (D-07), the live re-read, narrow widths, and a disabled field.
type ShortcutHooks = { diggitPageHooks: { setShortcut(value: string | null): void; failEmbed(kind: string | null): Promise<void> } };

/** Sets what the hint reads and fires the focus event the page gets when the user comes back from Chrome's page. */
function changeShortcut(target: Page | Frame, value: string): Promise<void> {
  return target.evaluate((next) => {
    (globalThis as unknown as ShortcutHooks).diggitPageHooks.setShortcut(next);
    window.dispatchEvent(new Event('focus'));
  }, value);
}

test('unassigned: one quiet line with Set one, no banner, toast or alert, and it opens Chrome settings', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  await expect(page.getByRole('button', { name: NAME })).toBeVisible();

  await changeShortcut(page, '');
  const setOne = page.getByRole('button', { name: 'Set one' });
  await expect(setOne).toBeVisible();
  await expect(setOne.locator('xpath=..')).toHaveText('No shortcut set · Set one');
  await expect(page.getByRole('button', { name: NAME })).toHaveCount(0);
  // Never a nag: nothing announced, no toast, no banner.
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('[data-sonner-toast], [role="banner"]')).toHaveCount(0);

  const opened = context.waitForEvent('page', (p) => p.url().startsWith('chrome://extensions/shortcuts'));
  await setOne.click();
  expect((await opened).url()).toBe('chrome://extensions/shortcuts');
});

test('returning to the page after changing the shortcut shows the new keys without a reload', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  await expect(page.getByRole('button', { name: NAME })).toBeVisible();

  await changeShortcut(page, 'Alt+Shift+P');
  await expect(page.getByRole('button', { name: 'Quick search shortcut: Alt Shift P from any page' })).toBeVisible();
  await expect(page.getByRole('button', { name: NAME })).toHaveCount(0);
});

test('narrow: from any page hides and the key caps stay; the hint gives way to the unavailable sentence at every width and returns when it goes (G-6-9)', async ({
  sw,
  context,
}) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  const hint = page.getByRole('button', { name: NAME });
  await expect(hint).toBeVisible();
  await expect(hint.getByText('from any page')).toBeVisible();

  await page.setViewportSize({ width: 520, height: 800 });
  await expect(hint).toBeVisible();
  await expect(hint.getByText('from any page')).toBeHidden();
  await expect(hint.locator('kbd').first()).toBeVisible();

  // The unavailable sentence and Retry need the whole row (G-6-9): the hint is hidden at every width while it shows.
  await page.evaluate(() => (globalThis as unknown as ShortcutHooks).diggitPageHooks.failEmbed('load'));
  await expect(page.getByRole('button', { name: 'Retry meaning search' })).toBeVisible({ timeout: 30_000 });
  await expect(hint).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(hint).toBeHidden();

  // It hides only while the sentence shows: once Retry starts loading the sentence goes and the hint returns.
  await page.evaluate(() => (globalThis as unknown as ShortcutHooks).diggitPageHooks.failEmbed(null));
  await page.getByRole('button', { name: 'Retry meaning search' }).click();
  await expect(page.locator('p[role="status"]')).toContainText('Getting meaning search ready…', { timeout: 10_000 });
  await expect(hint).toBeVisible();
});

test('the hint stays visible while the field is disabled on first run', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await expect(page.getByLabel('Search saved items')).toBeDisabled();
  await expect(page.getByRole('button', { name: NAME })).toBeVisible();
});

test('the palette footer says No shortcut set · Set one when Chrome left the command unassigned', async ({ context, sw }) => {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');

  const host = await startFakeHost({ '/': { body: hostPage('<h1>A normal page</h1>') } });
  try {
    const page = await context.newPage();
    await page.goto(host.url('/'));
    await page.bringToFront();
    expect(await paletteCommand(sw, await tabIdFor(sw, host.url('/')))).toBe('opened');
    const frame = paletteFrame(page);
    await expect(frame.locator('#search-input')).toBeFocused();
    await expect(frame.getByRole('img', { name: PALETTE_KEYS })).toBeVisible();

    const inFrame = page.frames().find((f) => f.url().endsWith('/palette.html'));
    expect(inFrame).toBeDefined();
    await changeShortcut(inFrame!, '');
    const setOne = frame.getByRole('button', { name: 'Set one' });
    await expect(setOne.locator('xpath=..')).toHaveText('No shortcut set · Set one');
    await expect(frame.getByRole('button', { name: 'Change shortcut' })).toHaveCount(0);
    await expect(frame.getByRole('alert')).toHaveCount(0);
  } finally {
    await host.close();
  }
});
