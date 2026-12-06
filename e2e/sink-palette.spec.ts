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
      'hint-status-unavailable-640',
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

/** Two animation frames: a hover fill or a transition has settled before the next screenshot. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.waitForFunction(() => document.getAnimations().length === 0);
}

const TYPE_SCALE_SIZES = new Set(['12px', '14px']);
const TYPE_SCALE_WEIGHTS = new Set(['400', '600']);

/** Every Kbd, `Button size="xs"`, PopoverTitle and PopoverDescription: 12 or 14px, weight 400 or 600 (UI-SPEC "Typography"). */
async function offScale(page: Page): Promise<string[]> {
  return page.evaluate(
    ([sizes, weights]) => {
      const bad: string[] = [];
      const check = (kind: string, element: Element) => {
        const style = getComputedStyle(element);
        if (!sizes!.includes(style.fontSize) || !weights!.includes(style.fontWeight)) {
          bad.push(`${kind} "${element.textContent?.trim().slice(0, 30)}" ${style.fontSize}/${style.fontWeight}`);
        }
      };
      for (const kbd of document.querySelectorAll('[data-slot="kbd"]')) check('kbd', kbd);
      // `size="xs"` is the 24px button; a button's own text is what carries the type.
      for (const button of document.querySelectorAll('button[data-slot="button"]')) {
        if (button.getBoundingClientRect().height === 24) check('button xs', button);
      }
      for (const title of document.querySelectorAll('[data-slot="popover-title"]')) check('popover title', title);
      for (const description of document.querySelectorAll('[data-slot="popover-description"]')) check('popover description', description);
      return bad;
    },
    [[...TYPE_SCALE_SIZES], [...TYPE_SCALE_WEIGHTS]],
  );
}

for (const scheme of ['light', 'dark'] as const) {
  test(`phase 6 sink: ${scheme} hover fills, the shortcut popover, the type scale and the 56px row`, async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 1000 });
    await openSink(page, extensionId, scheme);
    await expectTheme(page, scheme);

    // A row is exactly 56px: with and without a snippet, with a long title, with both Badges, and the skeleton.
    const rows = page.getByTestId('palette-row');
    expect(await rows.count()).toBeGreaterThan(30);
    const heights = await rows.evaluateAll((all) => all.map((row) => row.getBoundingClientRect().height));
    for (const height of heights) expect(height, 'palette row height').toBe(56);
    const skeletons = await page.locator('[data-row="skeleton"]').evaluateAll((all) => all.map((row) => row.getBoundingClientRect().height));
    expect(skeletons.length).toBeGreaterThan(5);
    for (const height of skeletons) expect(height, 'skeleton row height').toBe(56);
    const edge = page.getByTestId('p6-results-b').getByTestId('palette-row');
    await expect(edge.filter({ hasText: 'A link post with no self-text' }), 'no snippet').toHaveCount(1);
    await expect(edge.filter({ hasText: 'An exceptionally long post title' }).getByText('Similar in meaning'), 'both Badges').toHaveCount(1);
    await expect(edge.filter({ hasText: 'An exceptionally long post title' }).getByText('Reddit'), 'both Badges').toHaveCount(1);

    // The panel is 640px at a 1280px viewport and 400px where asked; the popup document holds 592px at most.
    expect((await page.getByTestId('p6-results-a-panel').boundingBox())!.width).toBe(640);
    expect((await page.getByTestId('p6-results-a-400-panel').boundingBox())!.width).toBe(400);
    expect((await page.getByTestId('p6-popup-panel').boundingBox())!.height).toBeLessThanOrEqual(592);

    // A key cap inside a hovered xs ghost button keeps a visible fill: it differs from the button's own hover fill.
    const xs = page.getByTestId('p6-xs-kbd');
    await xs.scrollIntoViewIfNeeded();
    await xs.hover();
    await settle(page);
    const fills = await xs.evaluate((button) => ({
      button: getComputedStyle(button).backgroundColor,
      kbd: getComputedStyle(button.querySelector('kbd')!).backgroundColor,
    }));
    expect(fills.kbd, 'the key cap has a fill').not.toBe('rgba(0, 0, 0, 0)');
    expect(fills.kbd, 'the key cap fill differs from the hovered button').not.toBe(fills.button);
    await expect(page.getByTestId('p6-xs-buttons')).toHaveScreenshot(`sink-phase6-xs-hover-${scheme}.png`, { maxDiffPixelRatio: 0.001 });
    await page.mouse.move(2, 2);

    // A hovered meaning-only row: the Badge swaps to the background fill so the pill stays visible.
    const meaningRow = page.getByTestId('p6-results-a').getByTestId('palette-row').nth(1);
    await expect(meaningRow.getByText('Similar in meaning')).toBeVisible();
    await meaningRow.scrollIntoViewIfNeeded();
    await meaningRow.hover();
    await settle(page);
    await expect(meaningRow).toHaveScreenshot(`sink-phase6-meaning-row-hover-${scheme}.png`, { maxDiffPixelRatio: 0.001 });
    await page.mouse.move(2, 2);
    await settle(page);

    // The shortcut popover, opened from the assigned inline hint.
    const hint = page.getByTestId('p6-hint-mac').getByRole('button', { name: 'Quick search shortcut: Shift Command K from any page' });
    await hint.scrollIntoViewIfNeeded();
    await hint.click();
    const popover = page.locator('[data-slot="popover-content"]');
    await expect(popover).toBeVisible();
    await expect(popover.getByText('Quick search shortcut', { exact: true })).toBeVisible();
    await expect(popover.getByRole('button', { name: 'Change shortcut' })).toBeVisible();
    await settle(page);
    // While the popover is open the trigger keeps the key caps' fill too (aria-expanded).
    const open = await hint.evaluate((button) => ({
      button: getComputedStyle(button).backgroundColor,
      kbd: getComputedStyle(button.querySelector('kbd')!).backgroundColor,
    }));
    expect(open.kbd, 'the key cap fill differs from the open trigger').not.toBe(open.button);
    await expect(popover).toHaveScreenshot(`sink-phase6-popover-${scheme}.png`, { maxDiffPixelRatio: 0.001 });

    // The type scale, with the popover's title and description in the document.
    expect(await offScale(page)).toEqual([]);

    // Axe again with the popover open.
    await expectNoAxeViolations(page);

    // Esc closes it and focus returns to the hint.
    await page.keyboard.press('Escape');
    await expect(popover).toHaveCount(0);
    await expect(hint).toBeFocused();
  });

  test(`phase 6 sink: ${scheme} narrow: 400px panels and a 520px page keep the date, hint words and overflow rules`, async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 1000 });
    await openSink(page, extensionId, scheme);

    // A 400px panel: the date, the move and background hints and the words "from any page" are hidden, and nothing
    // overflows, with a 2,000-character post, an 80-character handle, an unbroken string and both Badges inside.
    for (const name of ['results-a-400', 'results-b-400', 'recent-400']) {
      const panel = page.getByTestId(`p6-${name}-panel`);
      await panel.scrollIntoViewIfNeeded();
      const overflow = await panel.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
      expect(overflow.scroll, `${name} scrollWidth`).toBeLessThanOrEqual(overflow.client);
      const box = (await panel.boundingBox())!;
      for (const row of await panel.getByTestId('palette-row').all()) {
        const rect = (await row.boundingBox())!;
        expect(rect.x, `${name} row left edge`).toBeGreaterThanOrEqual(box.x - 0.5);
        expect(rect.x + rect.width, `${name} row right edge`).toBeLessThanOrEqual(box.x + box.width + 0.5);
        expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth), `${name} row content stays in the row`).toBe(true);
      }
      await expect(panel.getByText(/^Saved (today|yesterday|\d+ )/).filter({ visible: true }), `${name} date hidden`).toHaveCount(0);
      await expect(panel.getByText('move', { exact: true }), `${name} move hint hidden`).toBeHidden();
      await expect(panel.getByText('background', { exact: true }), `${name} background hint hidden`).toBeHidden();
      await expect(panel.getByText('open', { exact: true }), `${name} open hint stays`).toBeVisible();
      await expect(panel.getByText('close', { exact: true }), `${name} close hint stays`).toBeVisible();
    }
    // The wide panel keeps all of them.
    const wide = page.getByTestId('p6-results-a-panel');
    await expect(wide.getByText('move', { exact: true })).toBeVisible();
    await expect(wide.getByText('background', { exact: true })).toBeVisible();
    await expect(wide.getByText('Saved 3 days ago')).toBeVisible();

    await expect(page.getByTestId('p6-results-a-400-panel')).toHaveScreenshot(`sink-phase6-400-results-${scheme}.png`, { maxDiffPixelRatio: 0.001 });
    await expect(page.getByTestId('p6-results-b-400-panel')).toHaveScreenshot(`sink-phase6-400-long-text-${scheme}.png`, { maxDiffPixelRatio: 0.001 });

    // The inline hint at 400px: key caps stay, "from any page" goes; the footer keeps Change shortcut and drops its caps.
    const narrowHint = page.getByTestId('p6-hint-narrow');
    await expect(narrowHint.locator('kbd').first()).toBeVisible();
    await expect(narrowHint.getByRole('button').getByText('from any page', { exact: true })).toBeHidden();
    const footer = page.getByTestId('p6-footer-narrow');
    await expect(footer.getByRole('button', { name: 'Change shortcut' })).toBeVisible();
    await expect(footer.getByRole('img', { name: /^Quick search shortcut:/ })).toBeHidden();

    // The status row while meaning search is unavailable (G-6-9): no hint at any width, and the sentence is one line
    // that ends at or before Retry. At 640px (reason lost, the longest) it is truncated, and only after the count
    // segment has collapsed completely.
    for (const name of ['unavailable-640', 'unavailable-520']) {
      const block = page.getByTestId(`p6-hint-status-${name}`);
      await block.scrollIntoViewIfNeeded();
      await expect(block.getByRole('button', { name: /^Quick search shortcut:/ }), `${name} has no hint`).toHaveCount(0);
      const m = await block.evaluate((el) => {
        const status = el.querySelector('p[role="status"]') as HTMLElement;
        const leaf = [...status.querySelectorAll('span')].find(
          (span) => span.children.length === 0 && (span.textContent ?? '').startsWith('Meaning search unavailable:'),
        ) as HTMLElement;
        const retry = [...el.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Retry meaning search') as HTMLElement;
        const leafBox = leaf.getBoundingClientRect();
        return {
          statusScroll: status.scrollWidth,
          statusClient: status.clientWidth,
          leafRight: leafBox.right,
          leafHeight: leafBox.height,
          leafLineHeight: parseFloat(getComputedStyle(leaf).lineHeight),
          clipped: leaf.scrollWidth > leaf.clientWidth,
          count: (status.firstElementChild as HTMLElement).getBoundingClientRect().width,
          retryLeft: retry.getBoundingClientRect().left,
        };
      });
      expect(m.statusScroll, `${name} status text overflows`).toBeLessThanOrEqual(m.statusClient);
      expect(m.leafRight, `${name} sentence meets Retry`).toBeLessThanOrEqual(m.retryLeft + 0.5);
      expect(m.leafHeight, `${name} sentence is one line`).toBeLessThan(m.leafLineHeight * 2);
      if (name === 'unavailable-640') expect(m.clipped, 'the 640px lost sentence is truncated').toBe(true);
      if (m.clipped) expect(m.count, `${name} count gives way first`).toBeLessThanOrEqual(1);
    }

    // A 520px full page: the same rules, and nothing scrolls sideways.
    await page.setViewportSize({ width: 520, height: 900 });
    await settle(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(520);
    for (const name of ['results-a', 'results-b', 'recent']) {
      const panel = page.getByTestId(`p6-${name}-panel`);
      await expect(panel.getByText('move', { exact: true }), `${name} move hint hidden at 520`).toBeHidden();
      const overflow = await panel.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
      expect(overflow.scroll, `${name} scrollWidth at 520`).toBeLessThanOrEqual(overflow.client);
    }
    await expect(page).toHaveScreenshot(`sink-phase6-narrow-${scheme}.png`, { fullPage: true, maxDiffPixelRatio: 0.001 });
    await expectNoAxeViolations(page);
  });
}
