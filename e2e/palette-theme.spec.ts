import { expect, test, type BrowserContext, type Page, type Worker } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchExtension, loadLibrary, openApp } from './fixtures';
import {
  hostPage,
  paletteCommand,
  paletteFrame,
  pixelAt,
  startFakeHost,
  tabIdFor,
  type FakeHost,
} from './palette-fixtures';

/**
 * G-6-7: with Diggit's theme on System and the browser preferring dark, the overlay palette renders dark, and it keeps
 * a transparent canvas (the D-04 scrim) in every combination of browser preference and Diggit theme.
 *
 * The browser preference here is real: it comes from Blink launch flags with Playwright's colour-scheme emulation
 * switched off (`colorScheme: null`). Emulation reaches the out-of-process palette frame directly, so it masks the bug
 * (the iframe element's `color-scheme` decides the frame's `prefers-color-scheme`); a System-theme test needs the real
 * preference. `--blink-settings=preferredColorScheme=0|1` is a renderer setting, not an OS hook. The precondition below
 * fails loudly when it did not take effect on a runner: that is a harness fact to report, never a palette bug.
 */

const PANEL = '[data-testid="palette-panel"]';
const OWNER = 'iframe[title="Diggit search"]';

type Preference = 'dark' | 'light';
type Theme = 'system' | 'light' | 'dark';

/** Everything a test needs once the browser, the app page and the fake host are up. */
interface Session {
  context: BrowserContext;
  sw: Worker;
  app: Page;
  host: FakeHost;
}

/** The synthetic host pages: a light page, a page that declares `color-scheme: dark`, and one with no styles at all. */
const HOST_PAGES = {
  '/light': {
    body: hostPage(
      '<h1>Quarterly report</h1><p>Revenue grew in every region.</p>',
      '<style>html { background: rgb(250, 245, 235); } body { background: transparent; color: rgb(30, 30, 30); }</style>',
    ),
  },
  '/dark-scheme': {
    body: hostPage(
      '<h1>Quarterly report</h1><p>Revenue grew in every region.</p>',
      '<meta name="color-scheme" content="dark"><style>html { color-scheme: dark; background: rgb(200, 60, 60); } body { background: transparent; color: rgb(225, 225, 235); }</style>',
    ),
  },
  '/plain': { body: hostPage('<p>A page with no styles at all.</p>') },
};

type StorageApi = { chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } } };

/**
 * Sets the Diggit theme the way the app does (chrome.storage, the source of truth), then waits for the synchronous
 * localStorage mirror the palette frame reads before first paint.
 */
async function setTheme(app: Page, theme: Theme): Promise<void> {
  await app.evaluate((value) => (globalThis as unknown as StorageApi).chrome.storage.local.set({ theme: value }), theme);
  await expect.poll(() => app.evaluate(() => localStorage.getItem('diggit-theme'))).toBe(theme);
}

/**
 * Launches a fresh profile with a real browser colour preference (no emulation), opens the app, asserts the
 * preference took effect on a top-level page, loads the sample library and starts the fake host.
 */
async function withBrowser(preference: Preference, theme: Theme, run: (session: Session) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diggit-pw-theme-'));
  let context: BrowserContext | undefined;
  let host: FakeHost | undefined;
  try {
    // preferredColorScheme: 0 is dark, 1 is light. --force-dark-mode is a secondary flag pointing the same way.
    const args = [`--blink-settings=preferredColorScheme=${preference === 'dark' ? 0 : 1}`];
    if (preference === 'dark') args.push('--force-dark-mode');
    context = await launchExtension(dir, args, { colorScheme: null });
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const app = await openApp(sw, context);

    // Hard precondition, on a top-level page: the launch flags must have produced the intended browser preference.
    const dark = await app.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
    expect(
      dark,
      `Precondition failed: --blink-settings=preferredColorScheme=${preference === 'dark' ? 0 : 1} did not make the browser prefer ${preference} on app.html. The launch flag did not take effect on this runner; this is a harness problem, not a palette bug.`,
    ).toBe(preference === 'dark');

    await loadLibrary(app, 'standard');
    await setTheme(app, theme);
    host = await startFakeHost(HOST_PAGES);
    await run({ context, sw, app, host });
  } finally {
    await host?.close();
    await context?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The palette frame's own document. */
function frameOf(page: Page) {
  const frame = page.frames().find((f) => f.url().endsWith('/palette.html'));
  if (!frame) throw new Error('The palette frame is not on the page');
  return frame;
}

/** Two animation frames and no running animation in the palette frame: a transition has settled. */
async function settled(page: Page): Promise<void> {
  const frame = frameOf(page);
  await frame.evaluate(() => document.fonts.ready);
  await frame.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect.poll(() => frame.evaluate(() => document.getAnimations().length)).toBe(0);
}

interface Opened {
  page: Page;
  /** The host pixel beside the panel before the palette opened. */
  before: [number, number, number];
}

/** Opens the palette on a path of the fake host (1280x800) and waits until it is typeable and lists the recent saves. */
async function openOverlay({ context, sw, host }: Session, urlPath: string): Promise<Opened> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(host.url(urlPath));
  await page.bringToFront();
  const before = await pixelAt(context, await page.screenshot(), 40, 700);
  // The pixel decoder is a page of its own and takes the focus: the palette field focuses itself only in a focused tab.
  await page.bringToFront();
  expect(await paletteCommand(sw, await tabIdFor(sw, host.url(urlPath)))).toBe('opened');
  const frame = paletteFrame(page);
  await expect(frame.locator('#search-input')).toBeFocused();
  await expect(frame.getByTestId('palette-row').first()).toBeVisible();
  await settled(page);
  return { page, before };
}

/** The scrim is a light dim: the host pixel beside the panel is the host colour times 0.9, never a white or black slab. */
async function expectScrimOnly(context: BrowserContext, { page, before }: Opened): Promise<void> {
  const after = await pixelAt(context, await page.screenshot(), 40, 700);
  for (let i = 0; i < 3; i++) {
    expect(Math.abs(after[i]! - before[i]! * 0.9), `channel ${i}: host ${before} became ${after}`).toBeLessThanOrEqual(3);
  }
}

/** Everything the gap is about, asserted on an open overlay. `expected` is the scheme the palette must render in. */
async function expectOverlay(session: Session, opened: Opened, expected: Preference, preference: Preference): Promise<void> {
  const { page } = opened;
  expect(await page.locator(OWNER).evaluate((el) => getComputedStyle(el).colorScheme)).toBe('light dark');
  // Inside the frame the media query follows the browser preference, through the owner element's `light dark`.
  expect(await frameOf(page).evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(preference === 'dark');
  const frame = paletteFrame(page);
  if (expected === 'dark') await expect(frame.locator('html')).toHaveClass(/dark/);
  else await expect(frame.locator('html')).not.toHaveClass(/dark/);
  expect(await frame.locator(PANEL).evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    expected === 'dark' ? 'rgb(23, 23, 23)' : 'rgb(255, 255, 255)',
  );
  // A pixel in the panel's top padding, above the field: nothing is drawn there but the panel background.
  const box = (await frame.locator(PANEL).boundingBox())!;
  const png = await page.screenshot();
  const inside = await pixelAt(session.context, png, Math.round(box.x + box.width / 2), Math.round(box.y + 4));
  for (const channel of inside) {
    if (expected === 'dark') expect(channel).toBeLessThan(80);
    else expect(channel).toBeGreaterThan(200);
  }
  await expectScrimOnly(session.context, opened);
}

/** Presses the shortcut again, which closes the palette. */
async function closeOverlay({ sw, host }: Session, { page }: Opened, urlPath: string): Promise<void> {
  expect(await paletteCommand(sw, await tabIdFor(sw, host.url(urlPath)))).toBe('closed');
  await page.close();
}

test.describe('palette theme follows the real browser preference (G-6-7)', () => {
  test('System with a dark browser preference: the overlay is dark on a light, a dark-scheme and a plain host', async () => {
    await withBrowser('dark', 'system', async (session) => {
      for (const urlPath of ['/light', '/dark-scheme', '/plain']) {
        const opened = await openOverlay(session, urlPath);
        await expectOverlay(session, opened, 'dark', 'dark');
        await closeOverlay(session, opened, urlPath);
      }
    });
  });

  test('System with a light browser preference: the overlay is light on a dark-scheme host and stays transparent', async () => {
    await withBrowser('light', 'system', async (session) => {
      const opened = await openOverlay(session, '/dark-scheme');
      await expectOverlay(session, opened, 'light', 'light');
    });
  });

  test('an explicit Dark theme wins over a light browser preference and the canvas stays transparent', async () => {
    await withBrowser('light', 'dark', async (session) => {
      const opened = await openOverlay(session, '/dark-scheme');
      await expectOverlay(session, opened, 'dark', 'light');
    });
  });

  test('an explicit Light theme wins over a dark browser preference and the canvas stays transparent', async () => {
    await withBrowser('dark', 'light', async (session) => {
      const opened = await openOverlay(session, '/dark-scheme');
      await expectOverlay(session, opened, 'light', 'dark');
    });
  });
});

/** Polls until the open overlay's `html` has (or lacks) the `dark` class and the panel shows the matching background. */
async function expectFrameDark(page: Page, dark: boolean): Promise<void> {
  const frame = paletteFrame(page);
  if (dark) await expect(frame.locator('html')).toHaveClass(/dark/);
  else await expect(frame.locator('html')).not.toHaveClass(/dark/);
  await expect
    .poll(() => frame.locator(PANEL).evaluate((el) => getComputedStyle(el).backgroundColor))
    .toBe(dark ? 'rgb(23, 23, 23)' : 'rgb(255, 255, 255)');
}

/** Opens the popup page in a popup-type window the way 06-04 and 06-11 do. */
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

test.describe('palette follows theme and preference changes while open (G-6-7)', () => {
  test('overlay: a Diggit theme change made elsewhere applies at once, and the canvas stays transparent', async () => {
    await withBrowser('light', 'system', async (session) => {
      const opened = await openOverlay(session, '/dark-scheme');
      await expectFrameDark(opened.page, false);

      await setTheme(session.app, 'dark');
      await expectFrameDark(opened.page, true);
      await expectScrimOnly(session.context, opened);

      await setTheme(session.app, 'system');
      await expectFrameDark(opened.page, false);
      await expectScrimOnly(session.context, opened);
    });
  });

  test('overlay: under System a browser preference change on the host page reaches the open frame, canvas still transparent', async () => {
    await withBrowser('light', 'system', async (session) => {
      const opened = await openOverlay(session, '/dark-scheme');
      await expectFrameDark(opened.page, false);

      // A raw CDP session on the HOST page only: the preference reaches the frame through its owner element, as a real
      // appearance change does. (A session on the frame itself would hand the media query to it directly.)
      const cdp = await session.context.newCDPSession(opened.page);
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
      await expectFrameDark(opened.page, true);
      await expectScrimOnly(session.context, opened);

      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
      await expectFrameDark(opened.page, false);
      await expectScrimOnly(session.context, opened);
    });
  });

  test('popup: a Diggit theme change applies at once, and under System its own media change applies', async () => {
    await withBrowser('light', 'system', async ({ context, sw, app }) => {
      const popup = await openPopupPage(sw, context);
      const root = popup.locator('html');
      await expect(popup.getByTestId('palette-row').first()).toBeVisible();
      await expect(root).not.toHaveClass(/dark/);

      await setTheme(app, 'dark');
      await expect(root).toHaveClass(/dark/);
      await expect.poll(() => popup.evaluate(() => document.documentElement.style.colorScheme)).toBe('dark');

      await setTheme(app, 'system');
      await expect(root).not.toHaveClass(/dark/);
      await expect.poll(() => popup.evaluate(() => document.documentElement.style.colorScheme)).toBe('light');

      // A top-level page, so media emulation is a valid stand-in for the OS preference changing here.
      await popup.emulateMedia({ colorScheme: 'dark' });
      await expect(root).toHaveClass(/dark/);
      await popup.emulateMedia({ colorScheme: 'light' });
      await expect(root).not.toHaveClass(/dark/);
    });
  });
});
