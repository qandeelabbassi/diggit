import { chromium, test as base, type BrowserContext, type Page, type Worker } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXT = path.resolve(import.meta.dirname, '..', '.output', 'chrome-mv3-e2e');

/**
 * Launches the e2e extension build in a persistent profile (the same call the `context` fixture uses). Playwright's
 * default is a `light` colour-scheme emulation on every page; pass `{ colorScheme: null }` to turn emulation off, which
 * a frame-theme test needs because emulation reaches the out-of-process palette frame directly and masks the owner
 * element's colour scheme (G-6-7). Callers that do not pass the option keep Playwright's default.
 */
export function launchExtension(
  userDataDir: string,
  extraArgs: string[] = [],
  options: { colorScheme?: 'light' | 'dark' | null } = {},
): Promise<BrowserContext> {
  return chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, ...extraArgs],
    ...('colorScheme' in options ? { colorScheme: options.colorScheme } : {}),
  });
}

export const test = base.extend<{ context: BrowserContext; sw: Worker; extensionId: string }>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diggit-pw-'));
    const ctx = await launchExtension(dir);
    await use(ctx);
    await ctx.close();
    fs.rmSync(dir, { recursive: true, force: true });
  },
  sw: async ({ context }, use) => {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    await use(sw);
  },
  extensionId: async ({ sw }, use) => {
    await use(sw.url().split('/')[2]!);
  },
});

export { expect } from '@playwright/test';

/**
 * Triggers the service worker's open-or-focus and returns the app.html page. The offscreen document starts
 * WITHOUT the on-device model by default, so specs of the keyword path (and their performance budgets) are not
 * disturbed by a model load and a backfill; pass `{ meaning: true }` to search with meaning like a user does.
 */
export async function openApp(
  sw: Worker,
  context: BrowserContext,
  { meaning = false }: { meaning?: boolean } = {},
): Promise<Page> {
  await sw.evaluate(async (off) => {
    const hooks = (
      globalThis as unknown as { diggitTestHooks: { setEmbeddingOff(off: boolean): Promise<void>; openApp(): Promise<void> } }
    ).diggitTestHooks;
    await hooks.setEmbeddingOff(off);
    await hooks.openApp();
  }, !meaning);
  const isApp = (p: Page) => p.url().endsWith('/app.html');
  const found = context.pages().find(isApp);
  const page = found ?? (await context.waitForEvent('page', isApp));
  await page.waitForLoadState('domcontentloaded');
  return page;
}

/**
 * Clicks the first-run button for a library size and waits until its count shows. Pass
 * `waitForCount: false` when the status line is expected to say something else (index building):
 * then it waits for the first browse row instead.
 */
export async function loadLibrary(
  page: Page,
  size: 'standard' | 'large',
  { waitForCount = true }: { waitForCount?: boolean } = {},
): Promise<void> {
  const name = size === 'standard' ? 'Load sample library' : 'Load 10,000 items to test speed';
  await page.getByRole('button', { name }).click();
  if (!waitForCount) {
    await page.getByTestId('item-row').first().waitFor({ timeout: 30_000 });
    return;
  }
  const label = size === 'standard' ? '40 saved items, newest first' : '10,000 saved items, newest first';
  await page.getByText(label).waitFor({ timeout: 30_000 });
}

/**
 * Holds or releases index reconciliation in the offscreen Worker (non-production builds only),
 * which makes "the keyword index is still building" deterministic. Goes through the service
 * worker test hook, which creates the offscreen document first when needed.
 */
export async function holdIndex(sw: Worker, hold: boolean): Promise<void> {
  await sw.evaluate(
    (value) =>
      (
        globalThis as unknown as { diggitTestHooks: { holdIndex(hold: boolean): Promise<unknown> } }
      ).diggitTestHooks.holdIndex(value),
    hold,
  );
}
