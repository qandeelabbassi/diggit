// The semantic-index status line (SRCH-05, D-14, D-15) end to end: embed Worker progress -> offscreen -> embed.status
// -> hook -> status line. Runs the real bundled model on the e2e build (no network, no mocks).
import type { Worker } from '@playwright/test';
import { expect, loadLibrary, openApp, test } from './fixtures';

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
  await expect(info).toHaveAccessibleName(/^Meaning search: LEAF, on-device \((WebGPU|WASM)\), 40 items indexed$/);
});
