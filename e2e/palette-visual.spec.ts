import type { Page, Worker } from '@playwright/test';
import { expect, loadLibrary, openApp, test } from './fixtures';
import { hostPage, paletteCommand, paletteFrame, startFakeHost, tabIdFor, type FakeHost } from './palette-fixtures';

/**
 * Phase 6, the finished palette in the real frame (QS-01 to QS-05): geometry on a hostile host page, the overlay
 * baselines in both themes, and (later in this file) the popup, the full page's sticky block and reduced motion.
 * Every library is the synthetic sample library: no real user data reaches a baseline (T-06-23).
 */

const PANEL = '[data-testid="palette-panel"]';

let host: FakeHost | undefined;

test.afterEach(async () => {
  await host?.close();
  host = undefined;
});

type StorageApi = { chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } } };

/**
 * Sets the theme the way the app does: through chrome.storage (the source of truth), then waits for the synchronous
 * localStorage mirror the palette frame reads before first paint (`diggit-theme`).
 */
async function setTheme(app: Page, theme: 'light' | 'dark'): Promise<void> {
  await app.evaluate((value) => (globalThis as unknown as StorageApi).chrome.storage.local.set({ theme: value }), theme);
  await expect.poll(() => app.evaluate(() => localStorage.getItem('diggit-theme'))).toBe(theme);
}

/** Loads the standard library through the full page (an empty profile opens the first-run state instead, 06-08). */
async function withLibrary(sw: Worker, context: Parameters<typeof openApp>[1], theme: 'light' | 'dark'): Promise<void> {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');
  await setTheme(app, theme);
}

/** A host page whose CSS is aggressively hostile: a huge root font size and a reset on every element. Light variant. */
const LIGHT_HOSTILE = hostPage(
  `<h1>Quarterly report</h1><p>Revenue grew in every region.</p><p>The committee will meet again on Thursday.</p><button>Subscribe</button>`,
  `<style>html { font-size: 40px; background: rgb(250, 245, 235); } * { all: revert; font-family: serif; } body { background: rgb(250, 245, 235); color: rgb(30, 30, 30); }</style>`,
);

/** The dark-scheme variant: `color-scheme: dark`, a dark body and the same reset. */
const DARK_HOSTILE = hostPage(
  `<h1>Quarterly report</h1><p>Revenue grew in every region.</p><p>The committee will meet again on Thursday.</p><button>Subscribe</button>`,
  `<meta name="color-scheme" content="dark"><style>html { color-scheme: dark; font-size: 6px; background: rgb(24, 26, 38); } * { all: revert; font-family: serif; } body { background: rgb(24, 26, 38); color: rgb(225, 225, 235); }</style>`,
);

/** Opens the palette on `path` of the fake host in a focused tab and waits until it lists the recent saves. */
async function openPalette(sw: Worker, context: Parameters<typeof openApp>[1], path: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(host!.url(path));
  // The palette field focuses itself only in a focused tab.
  await page.bringToFront();
  expect(await paletteCommand(sw, await tabIdFor(sw, host!.url(path)))).toBe('opened');
  const frame = paletteFrame(page);
  await expect(frame.locator('#search-input')).toBeFocused();
  await expect(frame.getByTestId('palette-row').first()).toBeVisible();
  return page;
}

/** Two animation frames and no running animation: a transition has settled before a screenshot or a measurement. */
async function settled(page: Page): Promise<void> {
  const frame = page.frames().find((f) => f.url().endsWith('/palette.html'));
  await frame?.evaluate(() => document.fonts.ready);
  await frame?.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  await expect.poll(() => frame?.evaluate(() => document.getAnimations().length)).toBe(0);
}

test.describe('geometry in the real frame', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('at 1280x800 the panel is 640px wide, 160px (20 percent) from the top and its rows are 56px (QS-01)', async ({
    context,
    sw,
  }) => {
    host = await startFakeHost({ '/': { body: DARK_HOSTILE } });
    await withLibrary(sw, context, 'light');
    const page = await openPalette(sw, context, '/');

    const panel = paletteFrame(page).locator(PANEL);
    const box = await panel.boundingBox();
    expect(box?.width).toBe(640);
    // 20 percent of the 800px viewport; the frame starts at (0, 0), so frame coordinates are page coordinates.
    expect(Math.abs(box!.y - 160)).toBeLessThanOrEqual(1);

    const rows = paletteFrame(page).getByTestId('palette-row');
    expect(await rows.count()).toBeGreaterThanOrEqual(8);
    for (let i = 0; i < 3; i++) expect((await rows.nth(i).boundingBox())?.height).toBe(56);
  });

  test('at a 600px viewport the panel is never wider than the viewport minus 32px (568)', async ({ context, sw }) => {
    host = await startFakeHost({ '/': { body: LIGHT_HOSTILE } });
    await withLibrary(sw, context, 'light');
    const page = await context.newPage();
    await page.setViewportSize({ width: 600, height: 800 });
    await page.goto(host.url('/'));
    await page.bringToFront();
    expect(await paletteCommand(sw, await tabIdFor(sw, host.url('/')))).toBe('opened');
    const frame = paletteFrame(page);
    await expect(frame.locator('#search-input')).toBeFocused();
    await expect(frame.getByTestId('palette-row').first()).toBeVisible();

    const box = await frame.locator(PANEL).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeLessThanOrEqual(568);
    expect(box!.width).toBeGreaterThan(400);
    // Centred, with the same margin on both sides.
    expect(Math.abs(box!.x + box!.width / 2 - 300)).toBeLessThanOrEqual(1);
  });
});

for (const theme of ['light', 'dark'] as const) {
  test(`overlay baseline on a hostile page, ${theme} theme (QS-01, QS-03)`, async ({ context, sw }) => {
    host = await startFakeHost({ '/': { body: theme === 'dark' ? DARK_HOSTILE : LIGHT_HOSTILE } });
    await withLibrary(sw, context, theme);
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(host.url('/'));
    await page.bringToFront();
    expect(await paletteCommand(sw, await tabIdFor(sw, host.url('/')))).toBe('opened');
    const frame = paletteFrame(page);
    await expect(frame.locator('#search-input')).toBeFocused();
    await expect(frame.getByTestId('palette-row').first()).toBeVisible();
    await expect(frame.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark).*$/);
    await settled(page);

    // No baseline may depend on backdrop blur (UI-SPEC item 16): the tolerance covers the scrim edge pixels if it renders.
    await expect(page).toHaveScreenshot(`palette-overlay-${theme}.png`, { maxDiffPixelRatio: 0.01 });
  });
}
