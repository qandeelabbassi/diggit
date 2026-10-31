import { expect, loadLibrary, openApp, test } from './fixtures';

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
