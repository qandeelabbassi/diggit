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

/** The [r, g, b] of one pixel of the host tab, as the user sees it. */
async function hostPixel(page: Page, context: Parameters<typeof pixelAt>[0], x: number, y: number): Promise<[number, number, number]> {
  return pixelAt(context, await page.screenshot(), x, y);
}

test('on a color-scheme dark host the page shows through the frame, never a slab (Host frame contract 1)', async ({ context, sw }) => {
  host = await startFakeHost({
    '/': {
      body: hostPage(
        '<h1>Dark host</h1>',
        '<meta name="color-scheme" content="dark"><style>html { color-scheme: dark; background: rgb(200, 60, 60); } body { background: transparent; }</style>',
      ),
    },
  });
  const page = await context.newPage();
  await page.goto(host.url('/'));
  const before = await hostPixel(page, context, 40, 700);
  expect(before[0]).toBeGreaterThan(150);
  // A screenshot leaves the headless tab without focus, and the palette field focuses itself only in a focused tab.
  await page.bringToFront();

  expect(await paletteCommand(sw, await tabIdFor(sw, host.url('/')))).toBe('opened');
  await expect(paletteFrame(page).locator(PANEL)).toBeVisible();
  await expect(paletteFrame(page).locator('#search-input')).toBeFocused();
  const after = await hostPixel(page, context, 40, 700);

  // The 10 percent scrim of a later plan is allowed; a white or black slab is not.
  for (let channel = 0; channel < 3; channel++) {
    expect(after[channel]!).toBeGreaterThanOrEqual(Math.floor(before[channel]! * 0.85) - 2);
    expect(after[channel]!).toBeLessThanOrEqual(Math.min(255, before[channel]! + 2));
  }
});

for (const declaration of ['font-size: 6px', 'font-size: 40px']) {
  test(`with html ${declaration} and an aggressive reset the panel is 640px wide and the field is 16px (Host frame contract 2, T-06-08)`, async ({
    context,
    sw,
  }) => {
    host = await startFakeHost({
      '/': {
        body: hostPage(
          '<h1>Reset host</h1>',
          `<style>html { ${declaration}; } * { all: revert; font-family: serif; } iframe { display: none !important; opacity: 0 !important; width: 10px !important; }</style>`,
        ),
      },
    });
    const page = await context.newPage();
    await page.goto(host.url('/'));
    expect(await paletteCommand(sw, await tabIdFor(sw, host.url('/')))).toBe('opened');

    const panel = paletteFrame(page).locator(PANEL);
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box?.width).toBe(640);
    const field = paletteFrame(page).locator('#search-input');
    await expect(field).toBeFocused();
    expect(await field.evaluate((input) => getComputedStyle(input).fontSize)).toBe('16px');
  });
}

test('under a strict page CSP the palette opens, is focused and takes typing (Host frame contract 3)', async ({ context, sw }) => {
  host = await startFakeHost({
    '/': {
      body: hostPage('<h1>Strict CSP</h1>'),
      headers: { 'Content-Security-Policy': "default-src 'self'; frame-src 'none'" },
    },
  });
  const page = await context.newPage();
  await page.goto(host.url('/'));
  expect(await paletteCommand(sw, await tabIdFor(sw, host.url('/')))).toBe('opened');
  const field = paletteFrame(page).locator('#search-input');
  await expect(field).toBeFocused();
  await page.keyboard.type('abc');
  await expect(field).toHaveValue('abc');
  expect(await hostKeys(page)).toEqual([]);
});

test('a page that listens for j, k, /, ?, space and f never hears them typed in the palette (QS-03)', async ({ context, sw }) => {
  host = await startFakeHost({
    '/': {
      body: hostPage(
        `<h1>Global hotkeys</h1><input id="host-input">
<script src="/hotkeys.js"></script>`,
      ),
    },
    '/hotkeys.js': {
      type: 'text/javascript; charset=utf-8',
      body: `window.__fired = [];
['j', 'k', '/', '?', ' ', 'f'].forEach(function (key) {
  window.addEventListener('keydown', function (event) { if (event.key === key) window.__fired.push(key); }, true);
  document.addEventListener('keydown', function (event) { if (event.key === key) { window.__fired.push('d' + key); event.preventDefault(); } });
});`,
    },
  });
  const page = await context.newPage();
  await page.goto(host.url('/'));
  expect(await paletteCommand(sw, await tabIdFor(sw, host.url('/')))).toBe('opened');
  const field = paletteFrame(page).locator('#search-input');
  await expect(field).toBeFocused();
  await page.keyboard.type('jk/? f');
  await expect(field).toHaveValue('jk/? f');
  expect(await hostKeys(page)).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { __fired: string[] }).__fired)).toEqual([]);
});
