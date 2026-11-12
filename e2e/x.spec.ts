import type { BrowserContext, Page, Worker } from '@playwright/test';
import { startFakeX, X_COOKIE, type FakeX } from './fake-x-server';
import { expect, openApp, test as base } from './fixtures';

/** Calls a service worker test hook with JSON-serialisable arguments. */
function call<T = unknown>(sw: Worker, name: string, ...args: unknown[]): Promise<T> {
  return sw.evaluate(
    ([hookName, hookArgs]) =>
      (globalThis as unknown as { diggitTestHooks: Record<string, (...a: unknown[]) => Promise<unknown>> }).diggitTestHooks[
        hookName as string
      ]!(...(hookArgs as unknown[])),
    [name, args] as const,
  ) as Promise<T>;
}

const test = base.extend<{ x: FakeX }>({
  // eslint-disable-next-line no-empty-pattern
  x: async ({}, use) => {
    const server = await startFakeX();
    // The default list is 3 pages of 20 tweets closed by an empty page: 60 bookmarks.
    server.setLayout({ pages: 3, emptyTail: true });
    await use(server);
    // Diggit issues no request of its own: the server only ever sees the page's own GETs.
    server.assertReadOnly();
    await server.close();
  },
});

async function setCookie(context: BrowserContext, x: FakeX): Promise<void> {
  await context.addCookies([
    { name: X_COOKIE, value: 'e2e', domain: x.host, path: '/', expires: Math.floor(Date.now() / 1000) + 86_400 },
  ]);
}

/** Points the X connector at the fake server with instant pacing. */
async function prepare(sw: Worker, context: BrowserContext, x: FakeX): Promise<void> {
  await setCookie(context, x);
  await call(sw, 'setPlatformOrigin', 'x', x.origin);
  await call(sw, 'setPacing', 0);
}

async function openRow(page: Page) {
  await page.getByRole('button', { name: /^Platforms/ }).click();
  const row = page.getByTestId('platform-x');
  await expect(row).toBeVisible();
  return row;
}

test('connect X from the sheet: a bookmarked tweet is found in search', async ({ sw, context, x }) => {
  test.setTimeout(120_000);
  await prepare(sw, context, x);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await expect(row).toContainText('Not connected');

  await row.getByRole('button', { name: 'Connect X' }).click();
  await expect(page.getByText('X connected. Importing your bookmarks.')).toBeVisible();
  await expect(row).toContainText(/Synced just now · \d+ items/, { timeout: 90_000 });

  await page.keyboard.press('Escape');
  await page.getByLabel('Search saved items').fill('number 7 about topic');
  const result = page.getByTestId('item-row').first();
  await expect(result).toBeVisible();
  await expect(result).toContainText('Saved fake tweet number 7');
  await expect(result).toContainText('X');
});
