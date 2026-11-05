import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
import path from 'node:path';
import { expect, loadLibrary, openApp, test } from './fixtures';

// The dev-only eval helper (D-01, D-02): list, filter, copy an id, export the library. The exported file is the
// input `pnpm eval` reads (gitignored eval/local/), so the last step of the plan's verify scores it.
const EXPORT_PATH = path.resolve(import.meta.dirname, '..', 'eval', 'local', 'demo-library.json');

test('eval helper: filter, copy id, export, axe and screenshot', async ({ sw, context, extensionId }) => {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');

  const origin = `chrome-extension://${extensionId}`;
  const page = await context.newPage();
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto(`${origin}/eval-helper.html?includeDemo=1`);

  await expect(page.getByRole('heading', { name: 'Eval helper' })).toBeVisible();
  const rows = page.getByTestId('eval-row');
  await expect(rows).toHaveCount(40);

  // Filter by author.
  const filter = page.getByPlaceholder('Filter by title, author or id');
  await filter.fill('Jo Tanaka');
  await expect(rows.first()).toContainText('Jo Tanaka');
  const filtered = await rows.count();
  expect(filtered).toBeGreaterThanOrEqual(1);
  expect(filtered).toBeLessThan(40);

  // No match.
  await filter.fill('zzzz-no-such-item');
  await expect(page.getByText('No items match “zzzz-no-such-item”. Clear the filter to see all items.')).toBeVisible();
  await expect(rows).toHaveCount(0);
  await filter.fill('Jo Tanaka');
  await expect(rows).toHaveCount(filtered);

  // Copy id: the label flips to Copied and the clipboard holds the id shown in the row.
  const first = rows.first();
  const id = ((await first.locator('[data-slot="item-description"]').textContent()) ?? '').split(' · ').at(-1)!.trim();
  expect(id).toMatch(/^[a-z]+:/);
  await first.getByRole('button', { name: 'Copy id' }).click();
  await expect(first.getByRole('button', { name: 'Copied' })).toBeVisible();
  await expect(first.getByRole('button', { name: 'Copy id' })).toBeVisible({ timeout: 4000 });
  // Reading the clipboard needs a permission an extension page cannot be granted here, so paste it instead.
  await filter.fill('');
  await filter.focus();
  await page.keyboard.press('ControlOrMeta+V');
  await expect(filter).toHaveValue(id);
  await filter.fill('Jo Tanaka');
  await expect(rows).toHaveCount(filtered);

  // Accessibility and one light screenshot (idle state: label back to Copy id).
  const axe = await new AxeBuilder({ page }).analyze();
  expect(
    axe.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 4) })),
  ).toEqual([]);
  await expect(page).toHaveScreenshot('eval-helper-light.png', { fullPage: true, maxDiffPixelRatio: 0.001 });

  // Export the whole library to the gitignored eval/local directory.
  await filter.fill('');
  fs.mkdirSync(path.dirname(EXPORT_PATH), { recursive: true });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export library' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('library.json');
  await download.saveAs(EXPORT_PATH);
  await expect(page.getByText('Library exported. Move the file to eval/local/.')).toBeVisible();

  const exported = JSON.parse(fs.readFileSync(EXPORT_PATH, 'utf8')) as { exportedAt: string; items: { id: string }[] };
  expect(typeof exported.exportedAt).toBe('string');
  expect(exported.items).toHaveLength(40);
  expect(exported.items.some((item) => item.id === id)).toBe(true);

  // The non-production hooks mirror the buttons; importLibrary bumps the seq so the index reconciles.
  const roundTrip = await page.evaluate(async () => {
    const hooks = (
      globalThis as unknown as {
        diggitEvalHooks: { exportLibrary(): Promise<{ items: unknown[] }>; importLibrary(l: unknown): Promise<number> };
      }
    ).diggitEvalHooks;
    const lib = await hooks.exportLibrary();
    const count = await hooks.importLibrary(lib);
    return { exported: lib.items.length, imported: count };
  });
  expect(roundTrip).toEqual({ exported: 40, imported: 40 });
});

test('eval helper: hides the demo library by default', async ({ sw, context, extensionId }) => {
  const app = await openApp(sw, context);
  await loadLibrary(app, 'standard');
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/eval-helper.html`);
  await expect(page.getByRole('heading', { name: 'Eval helper' })).toBeVisible();
  // Only demo items exist, so nothing is listed and nothing matches.
  await expect(page.getByTestId('eval-row')).toHaveCount(0);
});
