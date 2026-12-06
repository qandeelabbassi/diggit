import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type Scheme = 'light' | 'dark';

/** Opens the Phase 6 kitchen-sink view with the theme set to System and the OS scheme emulated, motion reduced. */
async function openSink(page: Page, extensionId: string, scheme: Scheme): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  // Dates and retry times are zone-relative: pin the zone so baselines hold anywhere.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
  await page.goto(`chrome-extension://${extensionId}/kitchen-sink.html?view=phase6`);
  await page.getByRole('heading', { level: 1, name: 'Kitchen sink' }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => document.getAnimations().length === 0);
}

async function expectTheme(page: Page, scheme: Scheme): Promise<void> {
  await expect(page.locator('html')).toHaveClass(scheme === 'dark' ? /dark/ : /^(?!.*dark).*$/);
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 4) }))).toEqual([]);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`phase 6 sink: ${scheme} screenshot and axe`, async ({ context, extensionId }) => {
    const page = await context.newPage();
    await openSink(page, extensionId, scheme);
    await expectTheme(page, scheme);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);

    // Every state of the UI-SPEC Enforcement list is on the page.
    for (const name of [
      'recent',
      'results-a',
      'results-b',
      'open-all-selected',
      'open-all-single',
      'results-a-400',
      'results-b-400',
      'no-match',
      'first-run',
      'importing',
      'error',
      'loading',
      'popup',
      'footer-mac',
      'footer-windows',
      'footer-mac-unassigned',
      'footer-narrow',
      'hint-mac',
      'hint-windows',
      'hint-unassigned',
      'hint-narrow',
      'hint-status-unavailable-520',
    ]) {
      await expect(page.getByTestId(`p6-${name}`), `${name} is on the page`).toHaveCount(1);
    }
    await expect(page.getByText('Open 1 result in Diggit', { exact: true })).toHaveCount(1);
    await expect(page.getByText('Similar in meaning', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('No shortcut set').first()).toBeVisible();

    await expect(page).toHaveScreenshot(`sink-phase6-${scheme}.png`, { fullPage: true, maxDiffPixelRatio: 0.001 });

    await expectNoAxeViolations(page);
  });
}
