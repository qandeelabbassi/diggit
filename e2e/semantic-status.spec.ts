// The semantic-index status line (SRCH-05, D-14, D-15) end to end: embed Worker progress -> offscreen -> embed.status
// -> hook -> status line. Runs the real bundled model on the e2e build (no network, no mocks).
import type { Page, Worker } from '@playwright/test';
import { MODELS, SHIPPED_MODEL } from '../src/embed/config';
import { expect, loadLibrary, openApp, test } from './fixtures';

const LABEL = MODELS[SHIPPED_MODEL].label;

interface EmbedDebugResult {
  backend: string | null;
}

/** Starts a WASM q8 session in the embed Worker through the debug seam; its init starts the backfill. */
function forceWasm(sw: Worker): Promise<EmbedDebugResult> {
  return sw.evaluate(
    () =>
      (
        globalThis as unknown as { diggitTestHooks: { embedDebug(d: unknown): Promise<EmbedDebugResult> } }
      ).diggitTestHooks.embedDebug({ texts: ['warm up'], device: 'wasm' }),
  );
}

test.describe.configure({ mode: 'serial' });
test.setTimeout(150_000);

test('building: keyword search works while the semantic index builds, and the pickaxe stays still', async ({ sw, context }) => {
  test.setTimeout(180_000);
  // 10,000 items on a forced WASM session take minutes to index: the build is observable for the whole test.
  const page = await openApp(sw, context);
  await loadLibrary(page, 'large');
  expect((await forceWasm(sw)).backend).toBe('wasm');

  const status = page.locator('p[role="status"]');
  await expect(status).toContainText('Semantic index', { timeout: 30_000 });
  await expect(status).toContainText('on-device (WASM)');
  await expect(status).toContainText(/Semantic index [\d,]+ \/ 10,000/);

  // Keyword results keep arriving while the index builds.
  await page.getByLabel('Search saved items').fill('pricing');
  await expect(page.getByTestId('item-row').first()).toBeVisible();
  await expect(status).toContainText('Semantic index');

  // Semantic indexing never makes the header mark swing.
  await expect(page.locator('header .animate-pickaxe-swing')).toHaveCount(0);
});

test('ready: the segment is gone and an info button names the model', async ({ sw, context }) => {
  const page = await openApp(sw, context, { meaning: true });
  await loadLibrary(page, 'standard');

  const info = page.getByRole('button', { name: /^Meaning search:/ });
  await expect(info).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('p[role="status"]')).not.toContainText('Semantic index');
  await expect(page.locator('p[role="status"]')).toHaveText('40 saved items, newest first');
  await expect(info).toHaveAccessibleName(new RegExp(`^Meaning search: ${LABEL}, on-device \\((WebGPU|WASM)\\), 40 items indexed$`));
});

const UNAVAILABLE_LOAD = "Meaning search unavailable: the on-device model didn't load. Keyword search still works.";

/** Calls a page hook that only exists in non-production builds. */
function failEmbed(page: Page, kind: string | null): Promise<void> {
  return page.evaluate(
    (value) =>
      (globalThis as unknown as { diggitPageHooks: { failEmbed(k: string | null): Promise<void> } }).diggitPageHooks.failEmbed(value),
    kind,
  );
}

test('unavailable: the exact sentence and Retry show, keyword search carries on, Retry fails again then succeeds', async ({
  sw,
  context,
}) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  const status = page.locator('p[role="status"]');
  const field = page.getByLabel('Search saved items');
  const retry = page.getByRole('button', { name: 'Retry meaning search' });

  await failEmbed(page, 'load');
  await expect(status).toContainText(UNAVAILABLE_LOAD, { timeout: 30_000 });
  await expect(retry).toBeVisible();
  await expect(retry).toHaveText('Retry');

  // Keyword search is unaffected.
  await field.fill('pricing');
  await expect(page.getByTestId('item-row').first()).toBeVisible();
  await expect(page.getByText('Similar in meaning')).toHaveCount(0);
  await expect(status).toContainText(UNAVAILABLE_LOAD);

  // Retry while the injected failure is still set: the segment and Retry come back, focus is on the search field,
  // and nothing loops.
  await retry.click();
  await expect(field).toBeFocused();
  await expect(status).toContainText(UNAVAILABLE_LOAD, { timeout: 30_000 });
  await expect(retry).toBeVisible();

  // Clear the failure and retry: it gets ready, then collapses to the info icon.
  await failEmbed(page, null);
  await expect(status).toContainText(UNAVAILABLE_LOAD);
  await retry.click();
  await expect(field).toBeFocused();
  await expect(status).toContainText('Getting meaning search ready…', { timeout: 10_000 });
  await expect(page.getByRole('button', { name: /^Meaning search:/ })).toBeVisible({ timeout: 90_000 });
  await expect(retry).toHaveCount(0);
  await expect(status).not.toContainText('unavailable');
});

test('wasm fallback: the tooltip explains the slower indexing and Esc keeps the query', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  expect((await forceWasm(sw)).backend).toBe('wasm');

  const info = page.getByRole('button', { name: /^Meaning search:/ });
  await expect(info).toBeVisible({ timeout: 90_000 });
  await expect(info).toHaveAccessibleName(/on-device \(WASM\)/);

  const field = page.getByLabel('Search saved items');
  await field.fill('pricing');
  await info.hover();
  await page.keyboard.press('Shift');
  await info.focus();
  const tooltip = page.getByText("WebGPU isn't available here, so indexing is slower.");
  await expect(tooltip).toBeVisible();
  await expect(page.getByText(`Meaning search is on, running on-device (WASM) with ${LABEL}.`)).toBeVisible();
  await expect(page.getByText('40 items searchable by meaning.')).toBeVisible();
  await expect(page.getByText('No item text leaves this device.')).toBeVisible();

  // Esc closes the tooltip and does not clear the query.
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
  await expect(field).toHaveValue('pricing');
});

test('reduced motion and geometry: nothing animates and the sticky block stays 116px in every state', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadLibrary(page, 'standard');
  const sticky = page.locator('main > div.sticky');
  const retry = page.getByRole('button', { name: 'Retry meaning search' });
  const height = async () => Math.round((await sticky.boundingBox())!.height);
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

  await failEmbed(page, 'load');
  await expect(retry).toBeVisible({ timeout: 30_000 });
  for (const width of [1280, 640, 520]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await height()).toBe(116);
    expect(await noOverflow()).toBe(true);
    // Retry stays inside the status row.
    const row = (await page.locator('p[role="status"]').locator('xpath=..').boundingBox())!;
    const retryBox = (await retry.boundingBox())!;
    expect(retryBox.x + retryBox.width).toBeLessThanOrEqual(row.x + row.width + 1);
  }
  await page.waitForFunction(() => document.getAnimations().length === 0);

  await failEmbed(page, null);
  await retry.click();
  const info = page.getByRole('button', { name: /^Meaning search:/ });
  await expect(info).toBeVisible({ timeout: 90_000 });
  for (const width of [1280, 640, 520]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await height()).toBe(116);
    expect(await noOverflow()).toBe(true);
  }
  await info.hover();
  await expect(page.getByText('No item text leaves this device.')).toBeVisible();
  // Checked at once, not awaited: under reduced motion the tooltip never starts an animation.
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});
