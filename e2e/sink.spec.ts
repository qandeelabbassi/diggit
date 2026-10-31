import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type Scheme = 'light' | 'dark';

/** Opens the kitchen sink with the theme set to System and the OS scheme emulated, motion reduced. */
async function openSink(page: Page, extensionId: string, scheme: Scheme): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  await page.goto(`chrome-extension://${extensionId}/kitchen-sink.html`);
  await page.getByRole('heading', { level: 1, name: 'Kitchen sink' }).waitFor();
  // The toast raised on mount, the font and every thumbnail (the missing one has failed) have settled.
  await page.locator('[data-slot="toast"]:not([data-ending-style]):not([data-limited])').getByText('Sample library loaded').waitFor();
  await page.evaluate(() => document.fonts.ready);
  // Result rows lazy-load their thumbnails; a full-page screenshot never scrolls, so load them all now.
  await page.evaluate(() => {
    for (const image of document.images) image.loading = 'eager';
  });
  await page.waitForFunction(() => [...document.images].every((image) => image.complete));
  await page.waitForFunction(() => document.getAnimations().length === 0);
}

async function expectTheme(page: Page, scheme: Scheme): Promise<void> {
  await expect(page.locator('html')).toHaveClass(scheme === 'dark' ? /dark/ : /^(?!.*dark).*$/);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`sink: ${scheme} screenshot, axe and type scale`, async ({ context, extensionId }) => {
    const page = await context.newPage();
    await openSink(page, extensionId, scheme);
    await expectTheme(page, scheme);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);

    await expect(page).toHaveScreenshot(`sink-${scheme}.png`, { fullPage: true, maxDiffPixelRatio: 0.001 });

    const axe = await new AxeBuilder({ page }).analyze();
    expect(
      axe.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 4) })),
    ).toEqual([]);

    // Every element with its own text is on the type scale: 12, 14 or 16 px at weight 400 or 600.
    const offScale = await page.evaluate(() => {
      const sizes = new Set(['12px', '14px', '16px']);
      const weights = new Set(['400', '600']);
      const bad: string[] = [];
      for (const element of document.body.querySelectorAll('*')) {
        if (element.closest('svg')) continue;
        const own = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
        if (!own) continue;
        const style = getComputedStyle(element);
        if (!sizes.has(style.fontSize) || !weights.has(style.fontWeight)) {
          bad.push(`${element.tagName.toLowerCase()} "${element.textContent?.trim().slice(0, 30)}" ${style.fontSize}/${style.fontWeight}`);
        }
      }
      return bad;
    });
    expect(offScale).toEqual([]);
  });

  test(`sink: ${scheme} at a 520px viewport`, async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 520, height: 900 });
    await openSink(page, extensionId, scheme);
    await expectTheme(page, scheme);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(520);

    await expect(page).toHaveScreenshot(`sink-narrow-${scheme}.png`, { fullPage: true, maxDiffPixelRatio: 0.001 });
  });
}
