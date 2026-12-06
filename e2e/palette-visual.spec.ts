import type { BrowserContext, Page, Worker } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, launchExtension, loadLibrary, openApp, test } from './fixtures';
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
  // The overlay's document is the palette frame; the popup page and the full page are the page itself.
  const target = page.frames().find((f) => f.url().endsWith('/palette.html')) ?? page;
  await target.evaluate(() => document.fonts.ready);
  await target.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  await expect.poll(() => target.evaluate(() => document.getAnimations().length)).toBe(0);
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

// ---------------------------------------------------------------------------------------------------------------------
// The popup page (QS-04): a constant 640 by 592 in every state.
// ---------------------------------------------------------------------------------------------------------------------

/** Opens the popup page in a popup-type window the way 06-04 does (Playwright does not expose the real popup as a Page). */
async function openPopupPage(sw: Worker, context: BrowserContext): Promise<Page> {
  const opened = context.waitForEvent('page', (page) => page.url().endsWith('/palette-popup.html'));
  await sw.evaluate(async () => {
    const api = (
      globalThis as unknown as {
        chrome: { runtime: { getURL(path: string): string }; windows: { create(options: object): Promise<unknown> } };
      }
    ).chrome;
    await api.windows.create({ url: api.runtime.getURL('palette-popup.html'), type: 'popup', width: 640, height: 592 });
  });
  const popup = await opened;
  await popup.waitForLoadState('domcontentloaded');
  return popup;
}

/** The document's scroll size: the popup must never need a scrollbar. */
function scrollSize(popup: Page): Promise<{ width: number; height: number; clientWidth: number }> {
  return popup.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
    clientWidth: document.documentElement.clientWidth,
  }));
}

async function expectPopupSize(popup: Page, state: string): Promise<void> {
  // Let the list reach its final state (the skeleton shows first) before measuring. The first-run pickaxe strike and the
  // skeleton pulse run forever, so this waits for two frames only, not for the animations to end.
  await popup.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const size = await scrollSize(popup);
  expect(size.width, `${state}: scroll width`).toBe(640);
  expect(size.height, `${state}: scroll height is at most 592, never above 600`).toBeLessThanOrEqual(592);
  expect(size.height).toBeLessThanOrEqual(600);
}

for (const theme of ['light', 'dark'] as const) {
  test(`popup page: 640 wide and at most 592 tall in recent saves, results and no match; baseline, ${theme} theme (QS-04)`, async ({
    context,
    sw,
  }) => {
    await withLibrary(sw, context, theme);
    const popup = await openPopupPage(sw, context);
    await popup.setViewportSize({ width: 640, height: 592 });
    await expect(popup.locator('#search-input')).toBeFocused();
    await expect(popup.getByTestId('palette-row').first()).toBeVisible();
    await expect(popup.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark).*$/);
    await expectPopupSize(popup, 'recent saves');
    await expect(popup).toHaveScreenshot(`palette-popup-${theme}.png`, { maxDiffPixelRatio: 0.01 });

    await popup.keyboard.type('pricing');
    await expect.poll(() => popup.getByTestId('palette-row').count()).toBeGreaterThanOrEqual(3);
    await expectPopupSize(popup, 'results for pricing');

    await popup.locator('#search-input').fill('zzqxv');
    await expect(popup.getByText('Nothing matches')).toBeVisible();
    await expectPopupSize(popup, 'no match');
  });
}

test('popup page in a fresh profile (first run) is 640 wide and at most 592 tall (QS-04)', async ({ context, sw }) => {
  const popup = await openPopupPage(sw, context);
  await popup.setViewportSize({ width: 640, height: 592 });
  await expect(popup.getByRole('button', { name: 'Open Diggit' })).toBeVisible();
  await expectPopupSize(popup, 'first run');
});

// ---------------------------------------------------------------------------------------------------------------------
// The full page: the sticky block stays 116px with the shortcut hint (QS-05).
// ---------------------------------------------------------------------------------------------------------------------

type FailHooks = { diggitPageHooks: { failEmbed(kind: string | null): Promise<void> } };

const HINT_NAME = /^Quick search shortcut: .* from any page$/;

/** The box of a locator, or undefined when it is not rendered. */
async function boxOf(locator: ReturnType<Page['locator']>): Promise<{ x: number; y: number; width: number; height: number } | undefined> {
  if ((await locator.count()) === 0 || !(await locator.first().isVisible())) return undefined;
  return (await locator.first().boundingBox()) ?? undefined;
}

/** Every control of the status row that is rendered lies inside the row's own box. */
async function expectInsideRow(page: Page, names: { hint: boolean; retry: boolean; info: boolean }): Promise<void> {
  const row = page.locator('p[role="status"]').locator('xpath=..');
  const rowBox = (await row.boundingBox())!;
  const parts: Record<string, ReturnType<Page['locator']>> = {
    hint: page.getByRole('button', { name: HINT_NAME }),
    retry: page.getByRole('button', { name: 'Retry meaning search' }),
    info: page.getByRole('button', { name: /^Meaning search:/ }),
  };
  for (const [part, locator] of Object.entries(parts)) {
    const expected = names[part as keyof typeof names];
    const box = await boxOf(locator);
    expect(box !== undefined, `${part} is ${expected ? 'present' : 'absent'}`).toBe(expected);
    if (!box) continue;
    expect(box.x, `${part} left edge`).toBeGreaterThanOrEqual(rowBox.x - 0.5);
    expect(box.x + box.width, `${part} right edge`).toBeLessThanOrEqual(rowBox.x + rowBox.width + 0.5);
    expect(box.y, `${part} top edge`).toBeGreaterThanOrEqual(rowBox.y - 0.5);
    expect(box.y + box.height, `${part} bottom edge`).toBeLessThanOrEqual(rowBox.y + rowBox.height + 0.5);
  }
}

async function stickyHeight(page: Page): Promise<number> {
  return (await page.locator('main > div.sticky').boundingBox())!.height;
}

/** The three failure reasons and their exact sentences (src/lib/semantic-copy.ts `unavailableText`). */
const UNAVAILABLE_SENTENCES: Record<'load' | 'oom' | 'lost', string> = {
  load: "Meaning search unavailable: the on-device model didn't load. Keyword search still works.",
  oom: 'Meaning search unavailable: the device ran out of memory. Keyword search still works.',
  lost: 'Meaning search unavailable: the on-device model stopped unexpectedly. Keyword search still works.',
};

interface UnavailableMeasure {
  statusScroll: number;
  statusClient: number;
  leafRight: number;
  leafHeight: number;
  leafLineHeight: number;
  leafClipped: boolean;
  countWidth: number;
  retryLeft: number;
  retryWidth: number;
  retryShrink: string;
}

/**
 * Measures the unavailable sentence leaf (the childless span inside the status line whose text starts with the
 * sentence; the wrapper span's text starts the same way, so it cannot be picked by text alone), Retry and the count
 * span, after one frame so a width change has laid out.
 */
async function measureUnavailable(page: Page): Promise<UnavailableMeasure> {
  return page.evaluate(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const status = document.querySelector('p[role="status"]') as HTMLElement;
    const leaf = [...status.querySelectorAll('span')].find(
      (el) => el.children.length === 0 && (el.textContent ?? '').startsWith('Meaning search unavailable:'),
    ) as HTMLElement;
    const count = status.firstElementChild as HTMLElement;
    const retry = [...document.querySelectorAll('button')].find(
      (el) => el.getAttribute('aria-label') === 'Retry meaning search',
    ) as HTMLElement;
    const leafBox = leaf.getBoundingClientRect();
    const retryBox = retry.getBoundingClientRect();
    return {
      statusScroll: status.scrollWidth,
      statusClient: status.clientWidth,
      leafRight: leafBox.right,
      leafHeight: leafBox.height,
      leafLineHeight: parseFloat(getComputedStyle(leaf).lineHeight),
      leafClipped: leaf.scrollWidth > leaf.clientWidth,
      countWidth: count.getBoundingClientRect().width,
      retryLeft: retryBox.left,
      retryWidth: retryBox.width,
      retryShrink: getComputedStyle(retry).flexShrink,
    };
  });
}

test('full page: the sticky block stays 116px, with the hint when ready and without it while unavailable (load, oom, lost), and the sentence never runs into Retry at 1280 to 520 (QS-05, G-6-9)', async ({
  context,
  sw,
}) => {
  test.setTimeout(300_000);
  const page = await openApp(sw, context, { meaning: true });
  await loadLibrary(page, 'standard');
  // Ready: meaning search is on, so the info icon sits in the row beside the hint.
  await expect(page.getByRole('button', { name: /^Meaning search:/ })).toBeVisible({ timeout: 90_000 });

  for (const width of [1280, 640, 520]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.getByRole('button', { name: HINT_NAME }), `hint at ${width}`).toBeVisible();
    expect(await stickyHeight(page), `ready at ${width}`).toBe(116);
    await expectInsideRow(page, { hint: true, retry: false, info: true });
  }

  await page.evaluate(() => (globalThis as unknown as FailHooks).diggitPageHooks.failEmbed('load'));
  // The model is already loaded in this offscreen document, so the hook alone shows nothing: reload so the next init fails.
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  await expect(page.getByRole('button', { name: 'Retry meaning search' })).toBeVisible({ timeout: 60_000 });

  const status = page.locator('p[role="status"]');
  const measured: string[] = [];
  for (const reason of ['load', 'oom', 'lost'] as const) {
    if (reason !== 'load') {
      // The next model init fails with this reason; Retry runs it and the new sentence replaces the old one.
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.evaluate((kind) => (globalThis as unknown as FailHooks).diggitPageHooks.failEmbed(kind), reason);
      await page.getByRole('button', { name: 'Retry meaning search' }).click();
      await expect(status).toContainText(UNAVAILABLE_SENTENCES[reason], { timeout: 60_000 });
      await expect(page.getByRole('button', { name: 'Retry meaning search' })).toBeVisible();
    }
    for (const width of [1280, 640, 600, 560, 520]) {
      await page.setViewportSize({ width, height: 800 });
      const at = `${reason} at ${width}`;
      // (a) The unavailable sentence and Retry keep the whole row: no inline hint at any width (G-6-9).
      await expect(page.getByRole('button', { name: HINT_NAME }), `hint ${at}`).toHaveCount(0);
      // (b), (c) The sticky block keeps its height and Retry stays inside the row.
      expect(await stickyHeight(page), `sticky ${at}`).toBe(116);
      await expectInsideRow(page, { hint: false, retry: true, info: false });
      // (g) The full sentence is always in the live region, text and accessibility tree.
      await expect(status, `text ${at}`).toContainText(UNAVAILABLE_SENTENCES[reason]);
      expect(await status.ariaSnapshot(), `aria ${at}`).toContain(UNAVAILABLE_SENTENCES[reason]);
      const m = await measureUnavailable(page);
      measured.push(
        `${at}: status ${m.statusScroll}/${m.statusClient}, gap ${(m.retryLeft - m.leafRight).toFixed(1)}, retry ${m.retryWidth.toFixed(1)} flex-shrink ${m.retryShrink}, clipped ${m.leafClipped}, count ${m.countWidth.toFixed(1)}`,
      );
      // (d) The status text never overflows its box.
      expect(m.statusScroll, `status overflow ${at}`).toBeLessThanOrEqual(m.statusClient);
      // (e) The sentence ends at or before Retry.
      expect(m.leafRight, `sentence meets Retry ${at}`).toBeLessThanOrEqual(m.retryLeft + 0.5);
      // (f) The sentence is exactly one line.
      expect(m.leafHeight, `sentence is one line ${at}`).toBeLessThan(m.leafLineHeight * 2);
      // (h) The count segment keeps its priority: it is gone before the sentence shows an ellipsis.
      if (m.leafClipped) expect(m.countWidth, `count first ${at}`).toBeLessThanOrEqual(1);
      // (i) At 1280 no reason is truncated.
      if (width === 1280) expect(m.leafClipped, `sentence clipped ${at}`).toBe(false);
    }
  }
  console.log(measured.join('\n'));
});

// ---------------------------------------------------------------------------------------------------------------------
// Reduced motion (UI-SPEC Interaction Contract, Motion).
// ---------------------------------------------------------------------------------------------------------------------

test.describe('reduced motion', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  /**
   * A profile launched with the browser's own reduced-motion switch. This Chromium build ignores the switch (measured:
   * `matchMedia` stays false with it), so every page here ALSO gets Playwright's media emulation, which reaches the
   * out-of-process palette frame as well; each test asserts the media query in the document it measures.
   */
  async function withReducedMotion(run: (context: BrowserContext, sw: Worker) => Promise<void>): Promise<void> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diggit-pw-rm-'));
    const context = await launchExtension(dir, ['--force-prefers-reduced-motion']);
    try {
      let [sw] = context.serviceWorkers();
      if (!sw) sw = await context.waitForEvent('serviceworker');
      await run(context, sw);
    } finally {
      await context.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  const animations = (frame: { evaluate<R>(fn: () => R): Promise<R> }) =>
    frame.evaluate(() => document.getAnimations().map((animation) => animation.id || animation.constructor.name));

  test('nothing animates in the palette frame on recent saves, with results and on no match', async () => {
    host = await startFakeHost({ '/': { body: LIGHT_HOSTILE } });
    await withReducedMotion(async (context, sw) => {
      await withLibrary(sw, context, 'light');
      const page = await context.newPage();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(host!.url('/'));
      await page.bringToFront();
      expect(await paletteCommand(sw, await tabIdFor(sw, host!.url('/')))).toBe('opened');
      await expect(paletteFrame(page).locator('#search-input')).toBeFocused();
      await expect(paletteFrame(page).getByTestId('palette-row').first()).toBeVisible();
      const inFrame = page.frames().find((f) => f.url().endsWith('/palette.html'))!;
      expect(await inFrame.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);

      await expect.poll(() => animations(inFrame), { message: 'recent saves' }).toEqual([]);

      await page.keyboard.type('pricing');
      await expect.poll(() => inFrame.locator('[data-testid="palette-row"]').count()).toBeGreaterThanOrEqual(1);
      await expect.poll(() => animations(inFrame), { message: 'results' }).toEqual([]);

      await inFrame.locator('#search-input').fill('zzqxv');
      await expect(paletteFrame(page).getByText('Nothing matches')).toBeVisible();
      await expect.poll(() => animations(inFrame), { message: 'no match' }).toEqual([]);
    });
  });

  test('nothing animates on the full page with the shortcut Popover open', async () => {
    await withReducedMotion(async (context, sw) => {
      const app = await openApp(sw, context);
      await app.emulateMedia({ reducedMotion: 'reduce' });
      await loadLibrary(app, 'standard');
      expect(await app.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
      await app.getByRole('button', { name: HINT_NAME }).click();
      await expect(app.getByRole('button', { name: 'Change shortcut' })).toBeVisible();
      await expect.poll(() => animations(app), { message: 'popover open' }).toEqual([]);
    });
  });
});
