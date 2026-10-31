import { expect, loadLibrary, openApp, test } from './fixtures';

test('results: highlighted row opens sample page', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');

  // "Postgres" appears only in the title of one YouTube item.
  await page.getByLabel('Search saved items').fill('postgres');
  await expect(page.getByText(/1 result for “postgres”/)).toBeVisible();

  const row = page.getByTestId('item-row').first();
  await expect(row.locator('mark')).toHaveText('Postgres');
  await expect(row).toContainText(/Saved |Posted /);

  const opened = context.waitForEvent('page');
  await row.click();
  const sample = await opened;
  await sample.waitForLoadState('domcontentloaded');
  expect(sample.url()).toContain('app.html#/sample/');
  await expect(sample.getByText('Sample item', { exact: true })).toBeVisible();
});
