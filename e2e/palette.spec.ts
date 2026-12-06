import { expect, test } from './fixtures';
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

test('the command opens one focused palette and the host page sees no key (QS-01, QS-03)', async ({ context, sw }) => {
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
