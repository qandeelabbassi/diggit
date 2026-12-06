import type { Page } from '@playwright/test';
import { expect, loadLibrary, openApp, test } from './fixtures';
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

/**
 * Loads the standard library through the full page, so the palette opens on recent saves with a usable field. An empty
 * profile opens the first-run state instead (06-08): the field is disabled and the first-run button holds focus, which
 * is not the surface the tests that call this prove their contract on.
 */
async function withLibrary(sw: Parameters<typeof openApp>[0], context: Parameters<typeof openApp>[1]): Promise<void> {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');
}

/**
 * One pixel of the panel's own background in a screenshot of the host tab: 4px in from the panel's left edge, halfway
 * down, inside its side padding (rows start 8px in). The panel's centre falls 1px above snippet text, whose
 * anti-aliasing read 244 on Linux; the top padding sits 1px above the search field's focus glow. The side padding has
 * clear background on both sides.
 */
async function panelPixel(page: Page, context: Parameters<typeof pixelAt>[0]): Promise<[number, number, number]> {
  const box = await paletteFrame(page).locator(PANEL).boundingBox();
  if (!box) throw new Error('The palette panel has no bounding box');
  // The box is in the frame's own coordinates; the frame covers the viewport from (0, 0), so they are page coordinates.
  const png = await page.screenshot();
  return pixelAt(context, png, Math.round(box.x + 4), Math.round(box.y + box.height / 2));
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
    await withLibrary(sw, context);
    const page = await context.newPage();
    await page.goto(host.url('/'));
    await page.bringToFront();
    await page.click('#go');
    await expect.poll(() => fullscreenElementTag(page)).toBe(kind.toUpperCase());

    expect(await paletteCommand(sw, await tabIdFor(sw, host.url('/')))).toBe('opened');
    const field = paletteFrame(page).locator('#search-input');
    await expect(field).toBeFocused();
    await expect(paletteFrame(page).locator(PANEL)).toBeVisible();

    const [r, g, b] = await panelPixel(page, context);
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
  await withLibrary(sw, context);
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
    await withLibrary(sw, context);
    const page = await context.newPage();
    await page.goto(host.url('/'));
    // The full page tab was in front; the palette field focuses itself only in a focused tab.
    await page.bringToFront();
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
  await withLibrary(sw, context);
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
  await withLibrary(sw, context);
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

interface HostState {
  html: [string | null, string | null];
  body: [string | null, string | null];
  overflow: string;
  scrollY: number;
}

/** Everything about the host page the palette must leave alone. */
function hostState(page: Page): Promise<HostState> {
  return page.evaluate(() => ({
    html: [document.documentElement.getAttribute('class'), document.documentElement.getAttribute('style')] as [string | null, string | null],
    body: [document.body.getAttribute('class'), document.body.getAttribute('style')] as [string | null, string | null],
    overflow: getComputedStyle(document.body).overflow,
    scrollY: window.scrollY,
  }));
}

const TALL_PAGE = hostPage(
  '<h1>Tall page</h1><div style="height: 4000px">Lots of content</div>',
  '<style>.host-root { scroll-behavior: auto; }</style>',
).replace('<html>', '<html class="host-root theme-x" style="--host-var: 1">').replace('<body>', '<body class="host-body" style="margin: 8px">');

test('the palette leaves the host html, body, overflow and scroll as they were, and wheel never scrolls the host (Host frame contract 4 and 5, T-06-10)', async ({
  context,
  sw,
}) => {
  await withLibrary(sw, context);
  host = await startFakeHost({ '/': { body: TALL_PAGE } });
  const page = await context.newPage();
  await page.goto(host.url('/'));
  await page.evaluate(() => window.scrollTo(0, 300));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(300);
  const before = await hostState(page);
  expect(before.html[0]).toBe('host-root theme-x');
  expect(before.body[0]).toBe('host-body');
  const tabId = await tabIdFor(sw, host.url('/'));

  expect(await paletteCommand(sw, tabId)).toBe('opened');
  await expect(paletteFrame(page).locator('#search-input')).toBeFocused();
  expect(await hostState(page)).toEqual(before);

  // Wheel over the panel, then over the dimmed area outside it: the host stays where it was.
  const box = await paletteFrame(page).locator(PANEL).boundingBox();
  if (!box) throw new Error('The palette panel has no bounding box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 400);
  await page.mouse.move(60, 760);
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(300);
  expect(await hostState(page)).toEqual(before);

  expect(await paletteCommand(sw, tabId)).toBe('closed');
  await expect(page.locator('iframe[title="Diggit search"]')).toHaveCount(0);
  expect(await hostState(page)).toEqual(before);
});

test('closing gives focus back without a page error: nothing focused before, and an input inside a host modal (D-08)', async ({
  context,
  sw,
}) => {
  await withLibrary(sw, context);
  host = await startFakeHost({
    '/': { body: hostPage('<h1>Nothing focused</h1>') },
    '/modal': {
      body: hostPage(`<dialog id="d"><input id="dialog-input"></dialog>
<script>document.getElementById('d').showModal(); document.getElementById('dialog-input').focus();</script>`),
    },
  });
  const errors: string[] = [];

  const plain = await context.newPage();
  plain.on('pageerror', (error) => errors.push(error.message));
  await plain.goto(host.url('/'));
  expect(await plain.evaluate(() => document.activeElement === document.body)).toBe(true);
  const plainTab = await tabIdFor(sw, host.url('/'));
  expect(await paletteCommand(sw, plainTab)).toBe('opened');
  await expect(paletteFrame(plain).locator('#search-input')).toBeFocused();
  expect(await paletteCommand(sw, plainTab)).toBe('closed');
  await expect(plain.locator('iframe[title="Diggit search"]')).toHaveCount(0);
  expect(await plain.evaluate(() => document.activeElement === document.body)).toBe(true);

  const modal = await context.newPage();
  modal.on('pageerror', (error) => errors.push(error.message));
  await modal.goto(host.url('/modal'));
  await expect(modal.locator('#dialog-input')).toBeFocused();
  const modalTab = await tabIdFor(sw, host.url('/modal'));
  expect(await paletteCommand(sw, modalTab)).toBe('opened');
  await expect(paletteFrame(modal).locator('#search-input')).toBeFocused();
  expect(await paletteCommand(sw, modalTab)).toBe('closed');
  await expect(modal.locator('iframe[title="Diggit search"]')).toHaveCount(0);
  await expect(modal.locator('#dialog-input')).toBeFocused();

  expect(errors).toEqual([]);
});

test('a host with a JS focus trap: the toggle still closes and the host DOM survives; the typing outcome is measured (D-11)', async ({
  context,
  sw,
}) => {
  await withLibrary(sw, context);
  host = await startFakeHost({
    '/': {
      body: hostPage(`<div id="trap" role="dialog" aria-modal="true"><input id="trap-input"></div>
<script>
var trap = document.getElementById('trap');
var input = document.getElementById('trap-input');
input.focus();
document.addEventListener('focusin', function (event) {
  if (!trap.contains(event.target)) input.focus();
});
</script>`),
    },
  });
  const page = await context.newPage();
  await page.goto(host.url('/'));
  await expect(page.locator('#trap-input')).toBeFocused();
  const tabId = await tabIdFor(sw, host.url('/'));

  expect(await paletteCommand(sw, tabId)).toBe('opened');
  await page.waitForTimeout(500); // let the trap and the frame's own focus settle against each other
  await page.keyboard.type('abc');
  const fieldValue = await paletteFrame(page)
    .locator('#search-input')
    .inputValue()
    .catch(() => '(unreadable)');
  const typedInHost = await page.locator('#trap-input').inputValue();
  const keys = await hostKeys(page);
  test.info().annotations.push({
    type: 'D-11 focus trap outcome',
    description: `palette field value ${JSON.stringify(fieldValue)}; host trap input value ${JSON.stringify(typedInHost)}; host capture-phase keys ${JSON.stringify(keys)}`,
  });

  // Only the deterministic part is asserted: the shortcut closes the palette and the trap is untouched.
  expect(await paletteCommand(sw, tabId)).toBe('closed');
  await expect(page.locator('iframe[title="Diggit search"]')).toHaveCount(0);
  await expect(page.locator('#trap')).toHaveCount(1);
  await expect(page.locator('#trap-input')).toHaveCount(1);
});
