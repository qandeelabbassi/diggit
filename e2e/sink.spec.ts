import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';

type Scheme = 'light' | 'dark';

/** Opens the kitchen sink with the theme set to System and the OS scheme emulated, motion reduced. */
async function openSink(page: Page, extensionId: string, scheme: Scheme): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  // Retry times ("Retrying at 12:30 PM") are local clock times: pin the zone so baselines hold anywhere.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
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

/**
 * G-02-10: the dialog's footer and every footer button lie inside the dialog's box on all four edges,
 * nothing scrolls sideways, and (when `oneRow`) the two buttons share a row.
 */
async function expectInsideDialog(dialog: Locator, { oneRow }: { oneRow: boolean }): Promise<void> {
  const box = (await dialog.boundingBox())!;
  const footer = dialog.locator('[data-slot="alert-dialog-footer"]');
  const buttons = footer.getByRole('button');
  const parts: Array<[string, Locator]> = [['footer', footer]];
  const buttonCount = await buttons.count();
  for (let i = 0; i < buttonCount; i++) parts.push([`footer button ${i + 1}`, buttons.nth(i)]);
  for (const [name, part] of parts) {
    const rect = (await part.boundingBox())!;
    expect(rect.x, `${name} left edge`).toBeGreaterThanOrEqual(box.x - 0.5);
    expect(rect.x + rect.width, `${name} right edge`).toBeLessThanOrEqual(box.x + box.width + 0.5);
    expect(rect.y, `${name} top edge`).toBeGreaterThanOrEqual(box.y - 0.5);
    expect(rect.y + rect.height, `${name} bottom edge`).toBeLessThanOrEqual(box.y + box.height + 0.5);
  }
  for (const [name, part] of [['dialog', dialog], ['footer', footer]] as const) {
    const overflow = await part.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(overflow.scroll, `${name} scrollWidth`).toBeLessThanOrEqual(overflow.client);
  }
  if (oneRow) {
    expect(buttonCount).toBe(2);
    const first = (await buttons.nth(0).boundingBox())!;
    const second = (await buttons.nth(1).boundingBox())!;
    expect(Math.abs(first.y - second.y), 'footer buttons share a row').toBeLessThanOrEqual(1);
  }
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

    // Phase 2 narrow rules (UI-SPEC): `Platforms` is an icon button that keeps its name, `Syncing…` is
    // hidden but still in the document for screen readers, nothing scrolls sideways.
    const syncing = page.getByTestId('p2-header-syncing');
    const label = syncing.getByRole('button', { name: 'Platforms' });
    await expect(label).toBeVisible();
    const labelText = await label.locator('span').last().boundingBox();
    expect(labelText!.width).toBeLessThanOrEqual(1);
    const indicator = syncing.getByRole('status');
    await expect(indicator).toHaveText('Syncing…');
    expect((await indicator.boundingBox())!.width).toBeLessThanOrEqual(1);

    await expect(page).toHaveScreenshot(`sink-narrow-${scheme}.png`, { fullPage: true, maxDiffPixelRatio: 0.001 });

    // The open sheet leaves a gutter instead of covering the viewport, and the page does not scroll sideways.
    await page.getByRole('button', { name: 'Open sheet' }).click();
    const sheet = page.locator('[data-slot="sheet-content"]');
    await expect(sheet).toBeVisible();
    const box = (await sheet.boundingBox())!;
    expect(box.width).toBeGreaterThan(300);
    expect(box.width).toBeLessThan(520);
    expect(box.x + box.width).toBeLessThanOrEqual(520);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(520);
  });

  test(`sink: ${scheme} phase 2 states render their contract`, async ({ context, extensionId }) => {
    const page = await context.newPage();
    await openSink(page, extensionId, scheme);

    // Header indicator: idle shows nothing, syncing and attention name themselves.
    await expect(page.getByTestId('p2-header-idle').getByRole('status')).toHaveText('');
    await expect(page.getByTestId('p2-header-syncing').getByRole('status')).toHaveText('Syncing…');
    await expect(page.getByTestId('p2-header-attention-one').getByRole('status')).toHaveText('Reddit needs attention');
    await expect(page.getByTestId('p2-header-attention-many').getByRole('status')).toHaveText('2 platforms need attention');
    await expect(page.getByTestId('p2-header-attention-one').getByTestId('attention-icon')).toBeVisible();

    // One row per Copywriting state, with the exact sentence and the account line where it applies.
    const states = page.getByTestId('p2-row-state');
    await expect(states).toHaveCount(14);
    const row = (label: string) => states.filter({ hasText: label }).first();
    await expect(row('Not connected').getByText('Not connected', { exact: true }).last()).toBeVisible();
    await expect(row('Not connected').getByRole('button', { name: 'Connect Reddit' })).toBeEnabled();
    await expect(row('Connecting').getByRole('button', { name: 'Connecting…' })).toBeDisabled();
    await expect(row('Permission declined')).toContainText('Nothing was connected.');
    await expect(row('Syncing, first import')).toContainText('Syncing… 240 items');
    await expect(row('Syncing, first import')).toContainText('The first import can take a few minutes.');
    await expect(row('Syncing, later sync')).not.toContainText('The first import can take a few minutes.');
    await expect(row('Synced, hit the 1,000 cap')).toContainText('Reddit only lists your most recent 1,000 saves.');
    await expect(row('Error: auth_required').getByRole('button', { name: 'Log in to Reddit' })).toBeVisible();
    await expect(row('Error: rate_limited')).toContainText(/Retrying at \d{1,2}:\d{2}/);
    await expect(row('Error: rate_limited').getByRole('button', { name: 'Sync now for Reddit' })).toBeDisabled();
    await expect(row('Error: schema_changed').getByRole('button', { name: 'Check for updates' })).toBeVisible();
    await expect(row('Error: network')).toContainText("Diggit couldn't reach Reddit.");
    await expect(row('Error: platform_blocked').getByRole('button', { name: 'Sync now for Reddit' })).toBeDisabled();
    await expect(row('Error: unknown').getByRole('button', { name: 'Try syncing again for Reddit' })).toHaveText('Try syncing again');
    for (const name of ['Syncing, first import', 'Synced', 'Error: auth_required', 'Error: unknown']) {
      await expect(row(name).getByText('u/diggit_tester')).toBeVisible();
    }
    for (const name of ['Not connected', 'Connecting', 'Permission declined']) {
      await expect(row(name).getByText('u/diggit_tester')).toHaveCount(0);
    }
    // At most one filled (primary) button per row.
    for (let i = 0; i < 14; i++) {
      expect(await states.nth(i).locator('[data-slot="button"].bg-primary').count()).toBeLessThanOrEqual(1);
    }
    // X and YouTube are live: a Connect row with nothing connected, not a Coming soon badge.
    await expect(page.getByTestId('platform-x')).toContainText('Not connected');
    await expect(page.getByTestId('platform-x').getByRole('button', { name: 'Connect X' })).toBeEnabled();
    await expect(page.getByTestId('platform-x')).not.toContainText('Coming soon');
    // YouTube is live: a Connect row with nothing connected, not a Coming soon badge.
    await expect(page.getByTestId('platform-youtube')).toContainText('Not connected');
    await expect(page.getByTestId('platform-youtube').getByRole('button', { name: 'Connect YouTube' })).toBeEnabled();
    await expect(page.getByTestId('platform-youtube')).not.toContainText('Coming soon');
    // LinkedIn is live as an opt-in row: Off with a Turn on… button, not a Coming soon badge.
    await expect(page.getByTestId('platform-linkedin')).toContainText('Off');
    await expect(page.getByTestId('platform-linkedin').getByRole('button', { name: 'Turn on LinkedIn' })).toBeEnabled();
    await expect(page.getByTestId('platform-linkedin')).not.toContainText('Coming soon');

    // Reddit result rows: 128px, badge and date always visible, long meta truncates, no `undefined`.
    const rows = page.getByRole('listbox', { name: 'Reddit rows' }).getByTestId('item-row');
    await expect(rows).toHaveCount(5);
    for (let i = 0; i < 5; i++) {
      const result = rows.nth(i);
      const rowBox = (await result.boundingBox())!;
      expect(rowBox.height).toBe(128);
      await expect(result.getByText('Reddit', { exact: true })).toBeVisible();
      const date = result.getByText(/^Posted /);
      await expect(date).toBeVisible();
      const dateBox = (await date.boundingBox())!;
      expect(dateBox.x + dateBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width);
      expect(await result.textContent()).not.toContain('undefined');
    }
    await expect(rows.nth(2)).toContainText('Comment on Thread about topic 5');
    await expect(rows.nth(3)).toContainText('Comment on Thread about topic 9');
    await expect(rows.nth(1)).not.toContainText('Comment on');
    const longAuthor = rows.nth(4).getByText(/^u\/a_very_long/);
    expect(await longAuthor.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);

    // First run offers `Connect a platform`; the importing state is a disabled field, skeletons and its status.
    await expect(page.getByRole('button', { name: 'Connect a platform' })).toBeVisible();
    const importing = page.getByTestId('p2-importing');
    const field = importing.getByRole('combobox', { name: 'Search saved items' });
    await expect(field).toBeDisabled();
    await expect(field).toHaveAttribute('placeholder', 'Importing from Reddit…');
    await expect(importing.getByRole('status')).toHaveText('Importing your Reddit saves');
    await expect(importing.locator('[data-row="skeleton"]')).toHaveCount(5);
    await expect(page.getByText('40 saved items, newest first · Still importing from Reddit')).toBeVisible();
  });

  test(`sink: ${scheme} reduced motion with the sheet and dialog open`, async ({ context, extensionId }) => {
    const page = await context.newPage();
    await openSink(page, extensionId, scheme);
    const animations = () => page.evaluate(() => document.getAnimations().length);
    const settle = () =>
      page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const axeViolations = async () =>
      (await new AxeBuilder({ page }).analyze()).violations.map((v) => ({
        id: v.id,
        nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 4),
      }));

    // A syncing row and the syncing header (looping pickaxe) are on screen, and nothing moves.
    await expect(page.getByTestId('p2-header-syncing').getByRole('status')).toHaveText('Syncing…');
    await expect(page.getByText('Syncing… 240 items').first()).toBeVisible();
    expect(await animations()).toBe(0);

    // Sheet open.
    await page.getByRole('button', { name: 'Open sheet' }).click();
    const sheet = page.locator('[data-slot="sheet-content"]');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText('Syncing… 240 items')).toBeVisible();
    await settle();
    expect(await animations()).toBe(0);
    expect(await axeViolations()).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);

    // Dialog open, in each variant.
    const open = (name: string) => page.getByRole('button', { name, exact: true }).click();
    const dialog = page.getByRole('alertdialog');

    await open('Open disconnect dialog');
    await expect(dialog).toBeVisible();
    await settle();
    expect(await animations()).toBe(0);
    await expect(dialog.getByRole('heading', { name: 'Disconnect Reddit?' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Keep Reddit connected' })).toBeFocused();
    const box = dialog.getByRole('checkbox', { name: "Also delete Reddit's 412 items from Diggit" });
    await expect(box).not.toBeChecked();
    await expect(dialog.getByRole('button', { name: 'Disconnect Reddit', exact: true })).toBeVisible();
    await expect(dialog).not.toContainText("This can't be undone.");
    expect(await axeViolations()).toEqual([]);
    await box.click();
    await expect(dialog).toContainText("This can't be undone.");
    await expect(dialog.getByRole('button', { name: 'Disconnect Reddit and delete items' })).toBeVisible();
    await settle();
    expect(await animations()).toBe(0);
    expect(await axeViolations()).toEqual([]);
    await dialog.getByRole('button', { name: 'Keep Reddit connected' }).click();
    await expect(dialog).toHaveCount(0);

    await open('Open disconnect dialog with no items');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('checkbox')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Disconnect Reddit', exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Keep Reddit connected' }).click();
    await expect(dialog).toHaveCount(0);

    await open('Open disconnect dialog while syncing');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('The current sync will stop.');
    await settle();
    expect(await animations()).toBe(0);
    expect(await axeViolations()).toEqual([]);
    await dialog.getByRole('button', { name: 'Keep Reddit connected' }).click();
    await expect(dialog).toHaveCount(0);
  });

  test(`sink: ${scheme} disconnect dialog keeps its footer and buttons inside the box`, async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 900 });
    await openSink(page, extensionId, scheme);
    const settleFrames = () =>
      page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    // Two frames, then no running animation: boxes are never read from a mid-transform popup.
    const settle = async () => {
      await settleFrames();
      await page.waitForFunction(() => document.getAnimations().length === 0);
    };
    const dialog = page.getByRole('alertdialog');
    // Containment holds at every width. The one-row check is font-metric dependent (the footer
    // deliberately wraps rather than overflows), so it only runs at 1280, where the design targets it.
    const oneRowAt = (width: number) => width === 1280;

    for (const width of [1280, 640, 520]) {
      await page.setViewportSize({ width, height: 900 });
      await settle();
      for (const trigger of ['Open disconnect dialog', 'Open disconnect dialog while syncing']) {
        await page.getByRole('button', { name: trigger, exact: true }).click();
        await expect(dialog).toBeVisible();
        await settle();
        await expectInsideDialog(dialog, { oneRow: oneRowAt(width) });

        await dialog.getByRole('checkbox', { name: "Also delete Reddit's 412 items from Diggit" }).click();
        await expect(dialog.getByRole('button', { name: 'Disconnect Reddit and delete items' })).toBeVisible();
        await settle();
        await expectInsideDialog(dialog, { oneRow: oneRowAt(width) });
        if (width === 1280 && trigger === 'Open disconnect dialog') {
          await expect(dialog).toHaveScreenshot(`disconnect-dialog-destructive-${scheme}.png`, { maxDiffPixelRatio: 0.001 });
        }

        await dialog.getByRole('button', { name: 'Keep Reddit connected' }).click();
        await expect(dialog).toHaveCount(0);
      }
    }
  });

  test(`sink: ${scheme} meaning search states keep the 116px block, stay inside the row and move nothing`, async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    for (const width of [1280, 640, 520]) {
      await page.setViewportSize({ width, height: 900 });
      await openSink(page, extensionId, scheme);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `no sideways scroll at ${width}`).toBeLessThanOrEqual(width);
      // Every state: reduced motion starts no animation (building, unavailable, ready).
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);

      for (const name of SEMANTIC_STATES) {
        const block = page.getByTestId(`p3-status-${name}`);
        await block.scrollIntoViewIfNeeded();
        const box = (await block.boundingBox())!;
        expect(box.height, `${name} block height at ${width}`).toBeCloseTo(116, 0);
        // The status row is the block's second child; everything in it stays inside its box.
        const row = block.locator('> div > div').nth(1);
        const rowBox = (await row.boundingBox())!;
        for (const part of await row.locator('p, button, [role="status"] > *').all()) {
          const rect = await part.boundingBox();
          if (!rect) continue;
          expect(rect.x + rect.width, `${name} right edge at ${width}`).toBeLessThanOrEqual(rowBox.x + rowBox.width + 0.5);
          expect(rect.x, `${name} left edge at ${width}`).toBeGreaterThanOrEqual(rowBox.x - 0.5);
        }
        // The count segment is the one that truncates: the semantic segment is never clipped by its own box
        // (the unavailable sentence on a narrow page is the documented exception).
        const clipped = await block.evaluate((el) => {
          const segment = el.querySelector('p[role="status"]')?.lastElementChild as HTMLElement | null;
          return segment ? segment.scrollWidth > segment.clientWidth + 1 : false;
        });
        if (!(name === 'unavailable' && width === 520)) expect(clipped, `${name} segment clipped at ${width}`).toBe(false);
        if (width === 520 && ['building-webgpu', 'unavailable', 'ready-wasm-k'].includes(name)) {
          await expect(block).toHaveScreenshot(`status-520-${name}-${scheme}.png`, { maxDiffPixelRatio: 0.001 });
        }
      }
      if (width === 520) {
        // The two-Badge meta line with a long author stays inside the row.
        const rows = page.getByTestId('p3-meaning-rows');
        await rows.scrollIntoViewIfNeeded();
        await expect(rows).toHaveScreenshot(`meaning-rows-520-${scheme}.png`, { maxDiffPixelRatio: 0.001 });
      }
    }
  });

  test(`sink: ${scheme} meaning search rows, status lines and tooltips: baselines, axe`, async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 1400 });
    await openSink(page, extensionId, scheme);
    await expectTheme(page, scheme);

    // Meaning-only rows: rest, selected, long author/context, Reddit text-only, with media.
    const rows = page.getByTestId('p3-meaning-rows');
    await expect(rows.getByText('Similar in meaning')).toHaveCount(5);
    await expect(rows.locator('mark')).toHaveCount(0);
    await expect(rows).toHaveScreenshot(`meaning-rows-${scheme}.png`, { maxDiffPixelRatio: 0.001 });
    // A hovered row (the pointer is parked on the first row, then everything settles).
    await rows.getByTestId('item-row').first().hover();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(rows.getByTestId('item-row').first()).toHaveScreenshot(`meaning-row-hover-${scheme}.png`, { maxDiffPixelRatio: 0.001 });
    await page.mouse.move(2, 2);

    // Every status state next to the (stand-in) field.
    for (const name of SEMANTIC_STATES) {
      await expect(page.getByTestId(`p3-status-${name}`)).toHaveScreenshot(`status-${name}-${scheme}.png`, { maxDiffPixelRatio: 0.001 });
    }

    // Open tooltips: WebGPU is 3 lines, WASM 4; with and without the "no text to match" count. Inside the field's
    // focus ring area the popup must never cover the search field (it opens below the icon, the field is above).
    for (const name of ['ready', 'ready-webgpu-k', 'ready-wasm', 'ready-wasm-k']) {
      const block = page.getByTestId(`p3-status-${name}`);
      const info = block.getByRole('button', { name: /^Meaning search:/ });
      await info.hover();
      await page.keyboard.press('Shift');
      await info.focus();
      const popup = page.locator('[data-slot="tooltip-content"]');
      await expect(popup).toBeVisible();
      expect(await page.evaluate(() => document.getAnimations().length), `${name} tooltip animates`).toBe(0);
      const popupBox = (await popup.boundingBox())!;
      const blockBox = (await block.boundingBox())!;
      const fieldBottom = blockBox.y + 24 + 48;
      expect(popupBox.y, `${name} tooltip clears the field`).toBeGreaterThanOrEqual(fieldBottom - 0.5);
      expect(popupBox.x + popupBox.width, `${name} tooltip inside the viewport`).toBeLessThanOrEqual(1280);
      const x = Math.max(0, Math.min(blockBox.x, popupBox.x) - 8);
      const y = Math.max(0, blockBox.y - 8);
      const bottom = Math.max(blockBox.y + blockBox.height, popupBox.y + popupBox.height) + 8;
      const right = Math.max(blockBox.x + blockBox.width, popupBox.x + popupBox.width) + 8;
      await expect(page).toHaveScreenshot(`tooltip-${name}-${scheme}.png`, {
        clip: { x, y, width: Math.min(1280, right) - x, height: bottom - y },
        maxDiffPixelRatio: 0.001,
      });
      await page.keyboard.press('Escape');
      await expect(popup).toHaveCount(0);
      await page.mouse.move(2, 2);
    }

    // Retry and the info icon are keyboard reachable buttons with names; axe finds nothing in this scheme.
    await expect(page.getByTestId('p3-status-unavailable').getByRole('button', { name: 'Retry meaning search' })).toBeVisible();
    await expect(page.getByTestId('p3-buttons').getByRole('button', { name: 'Retry' })).toBeVisible();
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 4) }))).toEqual([]);
  });
}

const SEMANTIC_STATES = [
  'browse-loading',
  'building-webgpu',
  'building-wasm',
  'building-importing',
  'searching-building',
  'nomatch-building',
  'unavailable',
  'ready',
  'ready-webgpu-k',
  'ready-wasm',
  'ready-wasm-k',
];
