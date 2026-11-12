import type { BrowserContext, Page, Worker } from '@playwright/test';
import { startFakeYouTube, YT_COOKIE, type FakeYouTube } from './fake-youtube-server';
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

const test = base.extend<{ youtube: FakeYouTube }>({
  // eslint-disable-next-line no-empty-pattern
  youtube: async ({}, use) => {
    const server = await startFakeYouTube();
    await use(server);
    // SYNC-07: whatever the case did, only GETs and the allow-listed continuation POST reached the server.
    server.assertReadOnly();
    await server.close();
  },
});

async function setCookie(context: BrowserContext, youtube: FakeYouTube): Promise<void> {
  await context.addCookies([
    { name: YT_COOKIE, value: 'e2e', domain: youtube.host, path: '/', expires: Math.floor(Date.now() / 1000) + 86_400 },
  ]);
}

/** Points the YouTube connector at the fake server with instant pacing. */
async function prepare(sw: Worker, context: BrowserContext, youtube: FakeYouTube): Promise<void> {
  await setCookie(context, youtube);
  await call(sw, 'setPlatformOrigin', 'youtube', youtube.origin);
  await call(sw, 'setPacing', 0);
}

async function openRow(page: Page) {
  await page.getByRole('button', { name: /^Platforms/ }).click();
  const row = page.getByTestId('platform-youtube');
  await expect(row).toBeVisible();
  return row;
}

async function search(page: Page, query: string) {
  await page.getByLabel('Search saved items').fill(query);
}

test('connect YouTube from the sheet: a Watch Later video is found in search', async ({ sw, context, youtube }) => {
  test.setTimeout(90_000);
  await prepare(sw, context, youtube);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await expect(row).toContainText('Not connected');

  await row.getByRole('button', { name: 'Connect YouTube' }).click();
  await expect(row).toContainText(/Synced just now · \d+ items/, { timeout: 60_000 });

  await page.keyboard.press('Escape');
  await search(page, 'retainers');
  const result = page.getByTestId('item-row').first();
  await expect(result).toBeVisible();
  await expect(result).toContainText('How to price agency retainers');
  await expect(result).toContainText('YouTube');
  expect(await result.getAttribute('href')).toBe('https://www.youtube.com/watch?v=SynWL000001');
});
