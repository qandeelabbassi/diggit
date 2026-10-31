import type { Page } from '@playwright/test';
import { expect, loadLibrary, openApp, test } from './fixtures';

type PageHooks = Record<'pauseSeed' | 'resumeSeed' | 'failNextSeed' | 'failSearch' | 'releaseFirstRead', () => void>;

/** Calls a page-side test seam (present in non-production builds only). */
function hook(page: Page, name: keyof PageHooks): Promise<void> {
  return page.evaluate((hookName) => {
    (globalThis as unknown as { diggitPageHooks: PageHooks }).diggitPageHooks[hookName]();
  }, name);
}

/** Row count of the IndexedDB `items` store, read behind the app's back. */
function countItems(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('diggit');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const count = db.transaction('items').objectStore('items').count();
          count.onsuccess = () => {
            db.close();
            resolve(count.result);
          };
          count.onerror = () => reject(count.error);
        };
      }),
  );
}

/** Counts rows by their isDemo flag, read behind the app's back. */
function countByDemo(page: Page, isDemo: 0 | 1): Promise<number> {
  return page.evaluate(
    (flag) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('diggit');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const count = db.transaction('items').objectStore('items').index('isDemo').count(flag);
          count.onsuccess = () => {
            db.close();
            resolve(count.result);
          };
          count.onerror = () => reject(count.error);
        };
      }),
    isDemo,
  );
}

function insertRealItem(page: Page): Promise<void> {
  return page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('diggit');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('items', 'readwrite');
          tx.objectStore('items').put({
            id: 'x:real-1',
            platform: 'x',
            author: 'A real person',
            text: 'A real saved post that is not demo data',
            url: 'https://x.com/real/status/1',
            dateKind: 'saved',
            sortDate: Date.now(),
            isDemo: 0,
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
}

test('theme: persists without flash', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);

  // Reload and read the class at DOMContentLoaded, before the module script (React) has mounted.
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const root = document.documentElement;
      (window as unknown as { __early: unknown }).__early = {
        dark: root.classList.contains('dark'),
        scheme: root.style.colorScheme,
        mounted: document.getElementById('root')!.childElementCount > 0,
      };
    });
  });
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);
  const early = await page.evaluate(() => (window as unknown as { __early: Record<string, unknown> }).__early);
  expect(early).toEqual({ dark: true, scheme: 'dark', mounted: false });

  // The sample item page follows the same choice.
  await loadLibrary(page, 'standard');
  const opened = context.waitForEvent('page');
  await page.getByTestId('item-row').first().click();
  const sample = await opened;
  await sample.waitForLoadState('domcontentloaded');
  await expect(sample.getByText('Sample item', { exact: true })).toBeVisible();
  await expect(sample.locator('html')).toHaveClass(/dark/);
  expect(await sample.evaluate(() => document.documentElement.style.colorScheme)).toBe('dark');
});

test('theme: system follows OS live', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  const root = page.locator('html');
  const choose = (name: string) => page.getByRole('button', { name, exact: true }).click();

  await choose('System');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveClass(/dark/);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).not.toHaveClass(/dark/);

  // An explicit Light ignores the OS.
  await choose('Light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(200);
  await expect(root).not.toHaveClass(/dark/);
});

test('demo: first run, switch on/off', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  const field = page.getByLabel('Search saved items');
  const demo = page.getByRole('switch', { name: 'Demo library' });

  await expect(page.getByText('Nothing saved here yet')).toBeVisible();
  await expect(field).toBeDisabled();
  await expect(field).toHaveAttribute('placeholder', 'Load a library to search');
  await expect(page.locator('[data-slot="input-group"]')).toHaveCSS('opacity', '0.6');
  await expect(page.locator('p[role="status"]')).toHaveText('');

  await demo.click();
  await expect(page.getByText('40 saved items, newest first')).toBeVisible();
  await expect(page.getByText('Sample library loaded').first()).toBeVisible();
  await expect(demo).toBeChecked();
  await expect(field).toBeEnabled();
  await expect(field).toBeFocused();

  await demo.click();
  await expect(page.getByText('Sample library removed').first()).toBeVisible();
  await expect(page.getByText('Nothing saved here yet')).toBeVisible();
  await expect(demo).not.toBeChecked();
  expect(await countItems(page)).toBe(0);

  // A real (non-demo) item survives turning the demo library off.
  await demo.click();
  await expect(page.getByText('40 saved items, newest first')).toBeVisible();
  await insertRealItem(page);
  await demo.click();
  await expect(page.getByText('Sample library removed').first()).toBeVisible();
  await expect.poll(() => countByDemo(page, 1)).toBe(0);
  expect(await countByDemo(page, 0)).toBe(1);
  await expect(page.getByText('1 saved item, newest first')).toBeVisible();
});

test('demo: no match', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  const field = page.getByLabel('Search saved items');

  await field.fill('zzqqxx');
  await expect(page.getByText('Nothing matches “zzqqxx”')).toBeVisible();
  await expect(field).toHaveValue('zzqqxx');

  await page.getByRole('status').getByRole('button', { name: 'Clear search' }).click();
  await expect(field).toHaveValue('');
  await expect(field).toBeFocused();
  await expect(page.getByText('40 saved items, newest first')).toBeVisible();

  // A pasted long query stays whole in the field; the heading echoes the first 60 characters and
  // nothing widens the page.
  const long = 'q'.repeat(200);
  await field.fill(long);
  await expect(field).toHaveValue(long);
  await expect(page.getByText(`Nothing matches “${'q'.repeat(60)}…”`)).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBe(0);
});

test('demo: one toast at a time', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  const demo = page.getByRole('switch', { name: 'Demo library' });
  const live = page.locator('[data-slot="toast"]:not([data-ending-style]):not([data-limited])');

  await demo.click();
  await expect(page.getByText('Sample library removed').first()).toBeVisible();
  await demo.click();
  await expect(page.getByText('Sample library loaded').first()).toBeVisible();
  await expect(live).toHaveCount(1);
  await expect(live).toContainText('Sample library loaded');
  // Each toast dismisses itself.
  await expect(page.locator('[data-slot="toast"]')).toHaveCount(0, { timeout: 8000 });
});

test('demo: double load never duplicates', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await expect(page.getByText('Nothing saved here yet')).toBeVisible();
  await page.evaluate(() => {
    const button = () =>
      [...document.querySelectorAll('button')].find((b) => b.textContent === 'Load sample library');
    button()?.click();
    document.querySelector<HTMLElement>('[role="switch"]')?.click();
    button()?.click();
  });
  await expect(page.getByText('40 saved items, newest first')).toBeVisible();
  expect(await countItems(page)).toBe(40);
});

test('states: loading', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await hook(page, 'pauseSeed');
  await page.getByRole('button', { name: 'Load sample library' }).click();

  await expect(page.locator('[data-row="skeleton"]')).toHaveCount(5);
  await expect(page.getByText('Adding 40 sample items')).toBeVisible();
  const field = page.getByLabel('Search saved items');
  await expect(field).toBeDisabled();
  await expect(field).toHaveAttribute('placeholder', 'Loading sample library…');
  await expect(page.locator('[data-slot="input-group"]')).toHaveCSS('opacity', '0.6');
  await expect(page.getByRole('switch', { name: 'Demo library' })).toBeDisabled();
  // Both Load buttons are gone while the seed runs, so a second seed cannot be started.
  await expect(page.getByRole('button', { name: /^Load / })).toHaveCount(0);

  await hook(page, 'resumeSeed');
  await expect(page.locator('[data-row="skeleton"]')).toHaveCount(0);
  await expect(page.getByText('40 saved items, newest first')).toBeVisible();
  await expect(page.getByText('Sample library loaded').first()).toBeVisible();
});

test('states: seeding failure', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await hook(page, 'failNextSeed');
  await page.getByRole('button', { name: 'Load sample library' }).click();

  await expect(page.getByText("Couldn't load the sample library. Nothing was added.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load sample library again' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Demo library' })).not.toBeChecked();
  expect(await countItems(page)).toBe(0);

  // Trying again works and clears the alert.
  await page.getByRole('button', { name: 'Load sample library again' }).click();
  await expect(page.getByText('40 saved items, newest first')).toBeVisible();
});

test('states: error', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  await hook(page, 'failSearch');
  await page.getByLabel('Search saved items').fill('postgres');

  await expect(page.getByText("Search isn't available right now")).toBeVisible();
  await page.getByRole('button', { name: 'Reload page' }).click();
  await expect(page.getByText('40 saved items, newest first')).toBeVisible();
  await expect(page.getByLabel('Search saved items')).toHaveValue('');
});

test('states: first read pending', async ({ sw, context, extensionId }) => {
  void sw;
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/app.html?e2e=hold-first-read`);

  await expect(page.locator('[data-row="skeleton"]')).toHaveCount(5);
  await expect(page.getByLabel('Search saved items')).toBeDisabled();
  await expect(page.getByText('Nothing saved here yet')).toHaveCount(0);

  await hook(page, 'releaseFirstRead');
  await expect(page.getByText('Nothing saved here yet')).toBeVisible();
  await expect(page.locator('[data-row="skeleton"]')).toHaveCount(0);
});

const animationCount = (page: Page) => page.evaluate(() => document.getAnimations().length);

test('brand: reduced motion has no animations', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await expect(page.getByText('Nothing saved here yet')).toBeVisible();

  // Positive control: with motion allowed the first-run pickaxe strike is animating.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  expect(await animationCount(page)).toBeGreaterThan(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await animationCount(page)).toBe(0);

  // Seeding the large library: skeleton pulse and the swinging header pickaxe are both still.
  await hook(page, 'pauseSeed');
  await page.getByRole('button', { name: 'Load 10,000 items to test speed' }).click();
  await expect(page.getByText('Adding 10,000 sample items')).toBeVisible();
  expect(await animationCount(page)).toBe(0);
  await hook(page, 'resumeSeed');
  await expect(page.getByText('10,000 saved items, newest first')).toBeVisible({ timeout: 30_000 });

  // No match: the spark strike is still.
  await page.getByLabel('Search saved items').fill('zzqqxx');
  await expect(page.getByText('Nothing matches “zzqqxx”')).toBeVisible({ timeout: 30_000 });
  expect(await animationCount(page)).toBe(0);
});

test('theme: narrow uses menu', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await page.setViewportSize({ width: 520, height: 800 });

  await expect(page.getByRole('group', { name: 'Theme' })).toBeHidden();
  const trigger = page.getByRole('button', { name: 'Choose theme' });
  await expect(trigger).toBeVisible();

  await trigger.click();
  await page.getByRole('menuitemradio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);

  // Back at full width the segmented control returns and shows the same choice.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(trigger).toBeHidden();
  await expect(page.getByRole('button', { name: 'Dark', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
