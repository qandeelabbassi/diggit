// QS-05 on the full page: the live quick-search shortcut at the end of the status row, its popover, and Change shortcut
// opening Chrome's own shortcut settings (06-07).
import { expect, loadLibrary, openApp, test } from './fixtures';
import { hostPage, paletteCommand, paletteFrame, startFakeHost, tabIdFor } from './palette-fixtures';

// Chrome reports the suggested key as it is spelled on the OS it runs on (RESEARCH Pattern 5).
const NAME =
  process.platform === 'darwin'
    ? 'Quick search shortcut: Shift Command K, from any page'
    : 'Quick search shortcut: Control Shift K, from any page';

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
