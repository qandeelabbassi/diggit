import type { Worker } from '@playwright/test';
import { expect, loadLibrary, openApp, test } from './fixtures';

interface SwScope {
  diggitTestHooks: { ensureOffscreen(): Promise<boolean> };
  chrome: {
    runtime: { getContexts(filter: { contextTypes: string[] }): Promise<unknown[]> };
    offscreen: { closeDocument(): Promise<void> };
  };
}

function offscreenCount(sw: Worker): Promise<number> {
  return sw.evaluate(
    async () =>
      (await (globalThis as unknown as SwScope).chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length,
  );
}

test('offscreen: single document under concurrent ensure', async ({ sw }) => {
  expect(await offscreenCount(sw)).toBe(0);
  await sw.evaluate(async () => {
    const hooks = (globalThis as unknown as SwScope).diggitTestHooks;
    await Promise.all([hooks.ensureOffscreen(), hooks.ensureOffscreen(), hooks.ensureOffscreen()]);
  });
  expect(await offscreenCount(sw)).toBe(1);
});

test('offscreen: reload re-ensures and cold rebuild works', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  await page.getByLabel('Search saved items').fill('pricing');
  await expect(page.getByText(/results? for “pricing”/)).toBeVisible();
  expect(await offscreenCount(sw)).toBe(1);

  await sw.evaluate(() => (globalThis as unknown as SwScope).chrome.offscreen.closeDocument());
  await expect.poll(() => offscreenCount(sw)).toBe(0);

  // A fresh page load asks for the document again, and the index is rebuilt from Dexie.
  await page.reload();
  await page.getByText('40 saved items, newest first').waitFor({ timeout: 30_000 });
  await page.getByLabel('Search saved items').fill('pricing');
  await expect(page.getByText(/results? for “pricing”/)).toBeVisible();
  await expect(page.getByTestId('item-row').first()).toBeVisible();
  expect(await offscreenCount(sw)).toBe(1);
});

test('versionchange: upgrade from another connection does not block', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  const search = page.getByLabel('Search saved items');
  await search.fill('pricing');
  await expect(page.getByText(/results? for “pricing”/)).toBeVisible();

  // Dexie stores its schema version x 10 (schema version 3 is 30), so 40 is an upgrade of the open database.
  const outcome = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const timer = setTimeout(() => resolve('timeout'), 5_000);
        const open = indexedDB.open('diggit', 40);
        open.onupgradeneeded = () => undefined;
        open.onblocked = () => {
          clearTimeout(timer);
          resolve('blocked');
        };
        open.onerror = () => {
          clearTimeout(timer);
          resolve(`error: ${open.error?.message}`);
        };
        open.onsuccess = () => {
          clearTimeout(timer);
          open.result.close();
          resolve('upgraded');
        };
      }),
  );
  expect(outcome).toBe('upgraded');

  // Search keeps answering: a new query reaches the offscreen index and comes back with results.
  await search.fill('postgres');
  await expect(page.getByText(/1 result for “postgres”/)).toBeVisible();
  await search.fill('');
  await search.fill('pricing');
  await expect(page.getByText(/results? for “pricing”/)).toBeVisible();
  expect(await offscreenCount(sw)).toBe(1);
});
