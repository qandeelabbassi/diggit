import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { hostKeys, hostPage, paletteCommand, paletteFrame, pixelAt, startFakeHost, tabIdFor, type FakeHost } from './palette-fixtures';

/**
 * Phase 6, hostile pages (QS-03, D-10, D-11, UI-SPEC Host frame contract). Every page is served by a fake host on
 * 127.0.0.1; the service worker hook `paletteCommand` is the function the keyboard shortcut calls.
 */

test.use({ viewport: { width: 1280, height: 800 } });

let host: FakeHost | undefined;

test.afterEach(async () => {
  await host?.close();
  host = undefined;
});

const PANEL = '[data-testid="palette-panel"]';

/** The centre pixel of the panel in a screenshot of the host tab. */
async function panelCentre(page: Page, context: Parameters<typeof pixelAt>[0]): Promise<[number, number, number]> {
  const box = await paletteFrame(page).locator(PANEL).boundingBox();
  if (!box) throw new Error('The palette panel has no bounding box');
  // The box is in the frame's own coordinates; the frame covers the viewport from (0, 0), so they are page coordinates.
  const png = await page.screenshot();
  return pixelAt(context, png, Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2));
}

async function fullscreenElementTag(page: Page): Promise<string | undefined> {
  return page.evaluate(() => document.fullscreenElement?.tagName);
}

for (const kind of ['div', 'video'] as const) {
  test(`the palette draws above a fullscreen ${kind} and keys reach only the palette (QS-03, T-06-08)`, async ({ context, sw }) => {
    const element =
      kind === 'div'
        ? '<div id="fs" style="width:100vw;height:100vh;background:rgb(0,128,0)"></div>'
        : '<video id="fs" style="width:100vw;height:100vh;background:rgb(0,128,0)"></video>';
    host = await startFakeHost({
      '/': {
        body: hostPage(`${element}<button id="go" style="position:fixed;top:0;left:0;z-index:5">Fullscreen</button>
<script>document.getElementById('go').addEventListener('click', function () { document.getElementById('fs').requestFullscreen(); });</script>`),
      },
    });
    const page = await context.newPage();
    await page.goto(host.url('/'));
    await page.bringToFront();
    await page.click('#go');
    await expect.poll(() => fullscreenElementTag(page)).toBe(kind.toUpperCase());

    expect(await paletteCommand(sw, await tabIdFor(sw, host.url('/')))).toBe('opened');
    const field = paletteFrame(page).locator('#search-input');
    await expect(field).toBeFocused();
    await expect(paletteFrame(page).locator(PANEL)).toBeVisible();

    const [r, g, b] = await panelCentre(page, context);
    expect(Math.min(r, g, b)).toBeGreaterThanOrEqual(245);
    expect([r, g, b]).not.toEqual([0, 128, 0]);

    await page.keyboard.type('abc');
    await expect(field).toHaveValue('abc');
    expect(await hostKeys(page)).toEqual([]);
  });
}

test('a host modal dialog holds the frame, the palette takes the keys, and the dialog survives the toggle (D-11)', async ({
  context,
  sw,
}) => {
  host = await startFakeHost({
    '/': {
      body: hostPage(`<dialog id="d"><input id="dialog-input"></dialog>
<script>var d = document.getElementById('d'); d.showModal(); document.getElementById('dialog-input').focus();</script>`),
    },
  });
  const page = await context.newPage();
  await page.goto(host.url('/'));
  const tabId = await tabIdFor(sw, host.url('/'));
  await expect(page.locator('#dialog-input')).toBeFocused();

  expect(await paletteCommand(sw, tabId)).toBe('opened');
  expect(await page.evaluate(() => document.querySelector('iframe[title="Diggit search"]')?.parentElement?.id)).toBe('d');
  const field = paletteFrame(page).locator('#search-input');
  await expect(field).toBeFocused();

  await page.keyboard.type('xyz');
  await expect(field).toHaveValue('xyz');
  expect(await hostKeys(page)).toEqual([]);

  expect(await paletteCommand(sw, tabId)).toBe('closed');
  await expect(page.locator('iframe[title="Diggit search"]')).toHaveCount(0);
  expect(await page.evaluate(() => (document.getElementById('d') as HTMLDialogElement).open)).toBe(true);
});
