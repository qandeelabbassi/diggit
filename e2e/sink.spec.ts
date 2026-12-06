import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';

type Scheme = 'light' | 'dark';

/** Opens the kitchen sink with the theme set to System and the OS scheme emulated, motion reduced. */
async function openSink(page: Page, extensionId: string, scheme: Scheme, view?: 'phase4'): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  // Retry times ("Retrying at 12:30 PM") are local clock times: pin the zone so baselines hold anywhere.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
  // The Phase 4 states are a second view of the same page (one page would pass the 16,384px a screenshot holds).
  await page.goto(`chrome-extension://${extensionId}/kitchen-sink.html${view ? `?view=${view}` : ''}`);
  await page.getByRole('heading', { level: 1, name: 'Kitchen sink' }).waitFor();
  // The toast raised on mount, the font and every thumbnail (the missing one has failed) have settled.
  // (The Phase 4 view raises no toast: a fixed toast would cover rows in a full-page screenshot.)
  if (!view) await page.locator('[data-slot="toast"]:not([data-ending-style]):not([data-limited])').getByText('Sample library loaded').waitFor();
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
        // The count segment is the one that truncates: the semantic segment is never clipped by its own box.
        // The one exception is the unavailable sentence (G-6-9): one line with an ellipsis at every width, clipped
        // only once the count segment has collapsed completely, and never at 1280.
        const clipped = await block.evaluate((el) => {
          const status = el.querySelector('p[role="status"]');
          const segment = status?.lastElementChild as HTMLElement | null;
          const leaf = [...(status?.querySelectorAll('span') ?? [])].find(
            (span) => span.children.length === 0 && (span.textContent ?? '').startsWith('Meaning search unavailable:'),
          );
          return {
            segment: segment ? segment.scrollWidth > segment.clientWidth + 1 : false,
            leaf: leaf ? leaf.scrollWidth > leaf.clientWidth : false,
            count: (status?.firstElementChild as HTMLElement | null)?.getBoundingClientRect().width ?? 0,
          };
        });
        expect(clipped.segment, `${name} segment clipped at ${width}`).toBe(false);
        if (name === 'unavailable') {
          if (clipped.leaf) expect(clipped.count, `${name} count gives way first at ${width}`).toBeLessThanOrEqual(1);
          if (width === 1280) expect(clipped.leaf, `${name} sentence clipped at 1280`).toBe(false);
        } else {
          expect(clipped.leaf, `${name} sentence clipped at ${width}`).toBe(false);
        }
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

  // ----- Phase 4 view (`?view=phase4`): X, YouTube and LinkedIn states, 04-UI-SPEC Enforcement and addendum -----

  test(`sink: ${scheme} phase 4 view: baseline, axe, type scale and every state's wording`, async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 900 });
    await openSink(page, extensionId, scheme, 'phase4');
    await expectTheme(page, scheme);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);

    // One row per state; the wording is read from the rendered rows (the minutes and the minimize wording of the
    // window note follow PLATFORM_COPY, so only their shape is pinned here).
    const state = (id: string) => page.getByTestId(`p4-state-${id}`);
    const states = page.locator('[data-testid^="p4-state-"]');
    await expect(states).toHaveCount(STATE_COUNT);

    await expect(state('x-not-connected')).toContainText('Not connected');
    await expect(state('x-not-connected').getByRole('button', { name: 'Connect X' })).toBeEnabled();
    await expect(state('x-declined')).toContainText('Nothing was connected.');
    await expect(state('x-syncing-window')).toContainText('Syncing… 40 items');
    await expect(state('x-syncing-window')).toContainText('Diggit opened a small window on x.com.');
    await expect(state('x-syncing-window')).toContainText(/Keep it open until the import finishes\./);
    await expect(state('x-syncing-window')).toContainText(/It takes about (a minute|\d+ minutes) per 100 bookmarks\./);
    await expect(state('x-syncing-quiet')).toContainText('Syncing… 412 items');
    await expect(state('x-syncing-quiet')).not.toContainText('small window');
    await expect(state('x-synced')).toContainText(
      /Automatic syncs check your newest bookmarks\. Choose Sync now to read the whole list\.|Diggit reads your newest bookmarks each time it syncs\./,
    );
    await expect(state('x-stalled')).toContainText("Imported your newest 20 items; X didn't load more");
    await expect(state('x-window-closed')).toContainText('Imported 50 items; the window was closed. Sync now to continue');
    await expect(state('x-window-closed-empty')).toContainText('The window was closed before anything was imported. Sync now to continue');
    await expect(state('x-paused')).toContainText('Paused after repeated errors');
    await expect(state('x-paused').getByRole('button', { name: 'Try again for X' })).toHaveText('Try again');
    await expect(state('x-auth-required').getByRole('button', { name: 'Log in to X' })).toBeVisible();
    await expect(state('x-blocked-timed')).toContainText(/\d{1,2}:\d{2}/);
    await expect(state('x-blocked-timed').getByRole('button', { name: 'Sync now for X' })).toBeDisabled();
    await expect(state('x-blocked-untimed')).not.toContainText(/\d{1,2}:\d{2}/);
    await expect(state('x-blocked-untimed').getByRole('button', { name: 'Sync now for X' })).toBeEnabled();

    await expect(state('youtube-not-connected').getByRole('button', { name: 'Connect YouTube' })).toBeEnabled();
    await expect(state('youtube-synced')).toContainText('Lists: Watch Later, Liked');
    await expect(state('youtube-partial')).toContainText('Lists: Watch Later, Liked');
    await expect(state('youtube-partial')).toContainText("Imported the first part of Watch Later and Liked; YouTube didn't allow loading more yet");
    await expect(state('youtube-partial')).not.toContainText(/Paused|first import/i);
    await expect(state('youtube-auth-required').getByRole('button', { name: 'Log in to YouTube' })).toBeVisible();

    await expect(state('linkedin-off')).toContainText('Off');
    await expect(state('linkedin-off').getByRole('button', { name: 'Turn on LinkedIn' })).toBeEnabled();
    await expect(state('linkedin-declined')).toContainText('Nothing was turned on.');
    await expect(state('linkedin-syncing-window')).toContainText('Diggit opened a small window on linkedin.com to read your saved posts slowly.');
    await expect(state('linkedin-syncing-window')).toContainText(/It takes about (a minute|\d+ minutes) per 100 saved posts\./);
    await expect(state('linkedin-syncing-quiet')).not.toContainText('small window');
    await expect(state('linkedin-synced')).toContainText('LinkedIn only syncs when you choose Sync now.');
    await expect(state('linkedin-capped')).toContainText('Diggit reads your 5,000 most recent saved posts. It keeps everything it has already imported.');
    await expect(state('linkedin-stalled')).toContainText("Imported your newest 30 items; LinkedIn didn't load more");
    await expect(state('linkedin-window-closed')).toContainText('Imported 80 items; the window was closed. Sync now to continue');
    await expect(state('linkedin-blocked-untimed')).not.toContainText(/\d{1,2}:\d{2}/);
    // No platform row names another platform, and at most one filled (primary) button per row.
    for (let i = 0; i < STATE_COUNT; i++) {
      const row = states.nth(i);
      expect(await row.locator('[data-slot="button"].bg-primary').count()).toBeLessThanOrEqual(1);
      if (/^(X|YouTube|LinkedIn):/.test((await row.locator('p').first().textContent()) ?? '')) {
        await expect(row.locator('[data-testid^="platform-"]')).not.toContainText(/Reddit|u\//);
      }
    }
    expect(await state('linkedin-off').locator('[data-slot="button"].bg-primary').count()).toBe(0);

    // Header: one name and several attention names.
    await expect(page.getByTestId('p4-header-attention-one').getByRole('status')).toHaveText('X needs attention');
    await expect(page.getByTestId('p4-header-attention-many').getByRole('status')).toHaveText('3 platforms need attention');
    await expect(page.getByTestId('p4-header-attention-one').getByTestId('attention-icon')).toBeVisible();

    // Result rows: no title for X, both lists and the duration for YouTube, a LinkedIn post, long author/handle.
    const rows = page.getByTestId('p4-result-rows').getByTestId('item-row');
    await expect(rows).toHaveCount(6);
    for (let i = 0; i < 6; i++) {
      const result = rows.nth(i);
      const rowBox = (await result.boundingBox())!;
      expect(rowBox.height).toBe(128);
      const text = await result.textContent();
      expect(text).not.toContain('undefined');
      expect(text).not.toContain('null');
      // Real items never carry a remote thumbnail image.
      await expect(result.locator('img')).toHaveCount(0);
      const date = result.getByText(/^(Posted|Saved) /);
      await expect(date).toBeVisible();
      const dateBox = (await date.boundingBox())!;
      expect(dateBox.x + dateBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width);
    }
    await expect(rows.nth(0)).toContainText('Ada Lovelace (@ada)');
    await expect(rows.nth(0).getByText('X', { exact: true })).toBeVisible();
    await expect(rows.nth(0).locator('p')).toHaveCount(1);
    await expect(rows.nth(2)).toContainText('Watch Later');
    await expect(rows.nth(2)).toContainText('Liked');
    await expect(rows.nth(2)).toContainText('12:34');
    await expect(rows.nth(4).getByText('LinkedIn', { exact: true })).toBeVisible();
    for (const index of [1, 5]) {
      const meta = rows.nth(index).getByText(/^(A Display Name|A Member With)/);
      expect(await meta.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    }

    // Importing wording for one and for two platforms.
    const one = page.getByTestId('p4-importing-one');
    await expect(one.getByRole('combobox', { name: 'Search saved items' })).toHaveAttribute('placeholder', 'Importing from X…');
    await expect(one.getByRole('status').first()).toHaveText('Importing your saves from X');
    await expect(one.getByText('40 saved items, newest first · Still importing from X')).toBeVisible();
    const two = page.getByTestId('p4-importing-two');
    await expect(two.getByPlaceholder('Importing from Reddit and YouTube…')).toBeDisabled();
    await expect(two.getByRole('status').first()).toHaveText('Importing your saves from Reddit and YouTube');
    await expect(two.getByText('3 results for “pricing” · Still importing from Reddit and YouTube')).toBeVisible();

    await expect(page).toHaveScreenshot(`sink-phase4-${scheme}.png`, { fullPage: true, maxDiffPixelRatio: 0.001 });

    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 4) }))).toEqual([]);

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

  test(`sink: ${scheme} phase 4 view at a 520px viewport: rows wrap, nothing scrolls sideways, the header stays announced`, async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 520, height: 900 });
    await openSink(page, extensionId, scheme, 'phase4');
    await expectTheme(page, scheme);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(520);

    // The header is icon-only and its indicator is still in the document and announced (hidden visually only).
    for (const [id, text] of [
      ['p4-header-narrow-attention', 'X needs attention'],
      ['p4-header-narrow-many', '2 platforms need attention'],
    ] as const) {
      const header = page.getByTestId(id);
      const indicator = header.getByRole('status');
      await expect(indicator).toHaveText(text);
      expect((await indicator.boundingBox())!.width).toBeLessThanOrEqual(1);
      await expect(header.getByRole('button', { name: new RegExp(`^Platforms`) })).toBeVisible();
      await expect(header.getByTestId('attention-icon')).toBeVisible();
    }

    // The four longest rows stay inside their card at this width (X Not connected, LinkedIn Off, YouTube partial).
    for (const id of ['x-not-connected', 'youtube-partial', 'linkedin-off', 'linkedin-syncing-window', 'x-paused']) {
      const row = page.getByTestId(`p4-state-${id}`).locator('[data-testid^="platform-"]');
      const box = (await row.boundingBox())!;
      expect(box.x, `${id} left`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${id} right`).toBeLessThanOrEqual(520);
      expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth), `${id} scrolls sideways`).toBe(true);
    }

    // Long author and handle: the meta line ellipsises while the badge and the date stay visible.
    const narrow = page.getByTestId('p4-result-rows-narrow').getByTestId('item-row');
    await expect(narrow).toHaveCount(3);
    for (let i = 0; i < 3; i++) {
      const rowBox = (await narrow.nth(i).boundingBox())!;
      expect(rowBox.height).toBe(128);
      const date = narrow.nth(i).getByText(/^(Posted|Saved) /);
      await expect(date).toBeVisible();
      const dateBox = (await date.boundingBox())!;
      expect(dateBox.x + dateBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width);
    }

    await expect(page).toHaveScreenshot(`sink-phase4-narrow-${scheme}.png`, { fullPage: true, maxDiffPixelRatio: 0.001 });

    // The open sheet leaves a gutter, its rows wrap inside it, and the page does not scroll sideways.
    await page.getByRole('button', { name: 'Open four-platform sheet' }).click();
    const sheet = page.locator('[data-slot="sheet-content"]');
    await expect(sheet).toBeVisible();
    await page.waitForFunction(() => document.getAnimations().length === 0);
    const sheetBox = (await sheet.boundingBox())!;
    expect(sheetBox.width).toBeGreaterThan(300);
    expect(sheetBox.x + sheetBox.width).toBeLessThanOrEqual(520);
    const sheetRows = sheet.locator('[data-testid^="platform-"]');
    await expect(sheetRows).toHaveCount(4);
    for (let i = 0; i < 4; i++) {
      const box = (await sheetRows.nth(i).boundingBox())!;
      expect(box.x, `sheet row ${i} left`).toBeGreaterThanOrEqual(sheetBox.x - 0.5);
      expect(box.x + box.width, `sheet row ${i} right`).toBeLessThanOrEqual(sheetBox.x + sheetBox.width + 0.5);
      expect(await sheetRows.nth(i).evaluate((el) => el.scrollWidth <= el.clientWidth), `sheet row ${i} scrolls sideways`).toBe(true);
    }
    await expect(sheet).toHaveScreenshot(`sheet-phase4-narrow-${scheme}.png`, { maxDiffPixelRatio: 0.001 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(520);
  });

  test(`sink: ${scheme} phase 4 dialogs: the five-statement notice and the X and LinkedIn disconnect dialogs stay inside the viewport`, async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    const settle = async () => {
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await page.waitForFunction(() => document.getAnimations().length === 0);
    };
    // The pointer is parked in a corner first: a hovered default button (bg-primary/80, 4.25:1 in light) is a
    // transient state of the shared Button, outside what this case checks.
    const axeViolations = async () => {
      await page.mouse.move(2, 2);
      return (await new AxeBuilder({ page }).analyze()).violations.map((v) => ({
        id: v.id,
        nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 4),
      }));
    };
    const open = (name: string) => page.getByRole('button', { name, exact: true }).click();
    const dialog = page.getByRole('alertdialog');
    const insideViewport = async (width: number, height: number) => {
      const box = (await dialog.boundingBox())!;
      expect(box.x, 'dialog left').toBeGreaterThanOrEqual(-0.5);
      expect(box.x + box.width, 'dialog right').toBeLessThanOrEqual(width + 0.5);
      expect(box.y, 'dialog top').toBeGreaterThanOrEqual(-0.5);
      expect(box.y + box.height, 'dialog bottom').toBeLessThanOrEqual(height + 0.5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), 'page scrolls sideways').toBeLessThanOrEqual(width);
    };
    // The one-row footer check is font-metric dependent, so it only runs where the design targets it.
    const oneRowAt = (width: number) => width === 1280;

    await page.setViewportSize({ width: 1280, height: 900 });
    await openSink(page, extensionId, scheme, 'phase4');

    for (const width of [1280, 640, 520]) {
      await page.setViewportSize({ width, height: 900 });
      await settle();

      // The notice: title, the lead-in, the five statements in order, dismiss focused, no permission asked by opening it.
      await open('Open LinkedIn notice');
      await expect(dialog).toBeVisible();
      await settle();
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
      await expect(dialog.getByRole('heading', { name: 'Turn on LinkedIn?' })).toBeVisible();
      const statements = dialog.locator('li');
      await expect(statements).toHaveCount(5);
      await expect(statements).toHaveText([
        "LinkedIn's terms don't allow automated access.",
        'LinkedIn may restrict accounts it believes are automated.',
        'Diggit only reads your saved posts, slowly, when you ask.',
        'It reads them in a small LinkedIn window, where it clicks only the "Show more results" button to load more.',
        'You can turn it off any time.',
      ]);
      await expect(dialog.getByRole('button', { name: 'Keep LinkedIn off' })).toBeFocused();
      await expect(dialog.getByRole('button', { name: 'I understand, turn on' })).toBeEnabled();
      await expectInsideDialog(dialog, { oneRow: oneRowAt(width) });
      await insideViewport(width, 900);
      if (width !== 640) await expect(dialog).toHaveScreenshot(`linkedin-notice-${width}-${scheme}.png`, { maxDiffPixelRatio: 0.001 });
      expect(await axeViolations()).toEqual([]);
      await dialog.getByRole('button', { name: 'Keep LinkedIn off' }).click();
      await expect(dialog).toHaveCount(0);

      // The disconnect dialog for X: unticked, ticked, nothing to delete, syncing.
      await open('Open X disconnect dialog');
      await expect(dialog).toBeVisible();
      await settle();
      await expect(dialog.getByRole('heading', { name: 'Disconnect X?' })).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Keep X connected' })).toBeFocused();
      const xBox = dialog.getByRole('checkbox', { name: "Also delete X's 412 items from Diggit" });
      await expect(xBox).not.toBeChecked();
      await expect(dialog).not.toContainText("This can't be undone.");
      await expectInsideDialog(dialog, { oneRow: oneRowAt(width) });
      await insideViewport(width, 900);
      expect(await axeViolations()).toEqual([]);
      await xBox.click();
      await expect(dialog).toContainText("This can't be undone.");
      await expect(dialog.getByRole('button', { name: 'Disconnect X and delete items' })).toBeVisible();
      await settle();
      await expectInsideDialog(dialog, { oneRow: oneRowAt(width) });
      await insideViewport(width, 900);
      if (width !== 640) await expect(dialog).toHaveScreenshot(`disconnect-x-ticked-${width}-${scheme}.png`, { maxDiffPixelRatio: 0.001 });
      expect(await axeViolations()).toEqual([]);
      await dialog.getByRole('button', { name: 'Keep X connected' }).click();
      await expect(dialog).toHaveCount(0);

      await open('Open X disconnect dialog with no items');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('checkbox')).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: 'Disconnect X', exact: true })).toBeVisible();
      await settle();
      await expectInsideDialog(dialog, { oneRow: oneRowAt(width) });
      await insideViewport(width, 900);
      await dialog.getByRole('button', { name: 'Keep X connected' }).click();
      await expect(dialog).toHaveCount(0);

      await open('Open X disconnect dialog while syncing');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('The current sync will stop.');
      await settle();
      await insideViewport(width, 900);
      await dialog.getByRole('button', { name: 'Keep X connected' }).click();
      await expect(dialog).toHaveCount(0);

      // LinkedIn's turn-off wording of the same dialog.
      await open('Open LinkedIn turn-off dialog');
      await expect(dialog).toBeVisible();
      await settle();
      await expect(dialog.getByRole('heading', { name: 'Turn off LinkedIn?' })).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Keep LinkedIn on' })).toBeFocused();
      const liBox = dialog.getByRole('checkbox', { name: "Also delete LinkedIn's 212 items from Diggit" });
      await expect(liBox).not.toBeChecked();
      await expectInsideDialog(dialog, { oneRow: oneRowAt(width) });
      await insideViewport(width, 900);
      expect(await axeViolations()).toEqual([]);
      await liBox.click();
      await expect(dialog).toContainText("This can't be undone.");
      await settle();
      await expectInsideDialog(dialog, { oneRow: oneRowAt(width) });
      await insideViewport(width, 900);
      if (width !== 640) await expect(dialog).toHaveScreenshot(`disconnect-linkedin-ticked-${width}-${scheme}.png`, { maxDiffPixelRatio: 0.001 });
      expect(await axeViolations()).toEqual([]);
      await dialog.getByRole('button', { name: 'Keep LinkedIn on' }).click();
      await expect(dialog).toHaveCount(0);

      await open('Open LinkedIn turn-off dialog with no items');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('checkbox')).toHaveCount(0);
      await settle();
      await insideViewport(width, 900);
      await dialog.getByRole('button', { name: 'Keep LinkedIn on' }).click();
      await expect(dialog).toHaveCount(0);
    }
  });

  test(`sink: ${scheme} phase 4 reduced motion: no animation while an X row syncs and while the notice is open or waiting`, async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    const animations = () => page.evaluate(() => document.getAnimations().length);
    const settle = () =>
      page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const axeViolations = async () =>
      (await new AxeBuilder({ page }).analyze()).violations.map((v) => ({
        id: v.id,
        nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 4),
      }));
    await openSink(page, extensionId, scheme, 'phase4');

    // An X row is syncing (its looping pickaxe is on screen) and nothing moves.
    const syncingX = page.getByTestId('p4-state-x-syncing-window');
    await expect(syncingX).toContainText('Syncing… 40 items');
    await expect(syncingX.locator('.pickaxe-pivot')).toHaveCount(1);
    await settle();
    expect(await animations()).toBe(0);

    // The notice is open: still nothing moves.
    const dialog = page.getByRole('alertdialog');
    await page.getByRole('button', { name: 'Open LinkedIn notice', exact: true }).click();
    await expect(dialog).toBeVisible();
    await settle();
    expect(await animations()).toBe(0);
    expect(await axeViolations()).toEqual([]);
    await dialog.getByRole('button', { name: 'Keep LinkedIn off' }).click();
    await expect(dialog).toHaveCount(0);

    // The notice while Chrome's prompt is open: the confirm is disabled and says so; the dialog cannot be dismissed.
    await page.getByRole('button', { name: 'Open LinkedIn notice while waiting', exact: true }).click();
    await expect(dialog).toBeVisible();
    await settle();
    expect(await animations()).toBe(0);
    await expect(dialog.getByRole('button', { name: 'Waiting for Chrome…' })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Keep LinkedIn off' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    expect(await axeViolations()).toEqual([]);
    await expect(dialog).toHaveScreenshot(`linkedin-notice-waiting-${scheme}.png`, { maxDiffPixelRatio: 0.001 });
    expect(await animations()).toBe(0);
  });
}

/** Rows in the Phase 4 view's platform-row group (PLATFORM_STATES in KitchenSink.tsx). */
const STATE_COUNT = 25;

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
