import { chromium, test as base, type BrowserContext, type Page, type Worker } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXT = path.resolve(import.meta.dirname, '..', '.output', 'chrome-mv3-e2e');

export const test = base.extend<{ context: BrowserContext; sw: Worker; extensionId: string }>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diggit-pw-'));
    const ctx = await chromium.launchPersistentContext(dir, {
      channel: 'chromium',
      headless: true,
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    });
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

/** Triggers the service worker's open-or-focus and returns the app.html page. */
export async function openApp(sw: Worker, context: BrowserContext): Promise<Page> {
  await sw.evaluate(() =>
    (globalThis as unknown as { diggitTestHooks: { openApp(): Promise<void> } }).diggitTestHooks.openApp(),
  );
  const isApp = (p: Page) => p.url().endsWith('/app.html');
  const found = context.pages().find(isApp);
  const page = found ?? (await context.waitForEvent('page', isApp));
  await page.waitForLoadState('domcontentloaded');
  return page;
}
