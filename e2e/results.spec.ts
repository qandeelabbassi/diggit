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

test('results: keyboard model', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');

  const search = page.getByLabel('Search saved items');
  const options = page.getByRole('option');
  await expect(search).toBeFocused();

  const idAt = async (index: number) => (await options.nth(index).getAttribute('id'))!;
  const first = await idAt(0);
  const third = await idAt(2);

  // The first row is selected on load; DOM focus never leaves the field.
  await expect(search).toHaveAttribute('aria-activedescendant', first);
  await search.press('ArrowDown');
  await search.press('ArrowDown');
  await expect(search).toHaveAttribute('aria-activedescendant', third);
  await expect(options.nth(2)).toHaveAttribute('aria-selected', 'true');
  await expect(search).toBeFocused();

  // ArrowUp clamps at the first row instead of wrapping.
  for (let i = 0; i < 5; i++) await search.press('ArrowUp');
  await expect(search).toHaveAttribute('aria-activedescendant', first);

  // Enter opens the selected item in a new tab and focus stays put.
  const opened = context.waitForEvent('page');
  await search.press('Enter');
  const sample = await opened;
  await sample.waitForLoadState('domcontentloaded');
  expect(sample.url()).toContain('app.html#/sample/');
  await sample.close();
  await expect(search).toBeFocused();

  // A new query resets the selection to the first result.
  await search.press('ArrowDown');
  await search.fill('pricing');
  await expect(page.getByText(/results? for “pricing”/)).toBeVisible();
  await expect(search).toHaveAttribute('aria-activedescendant', await idAt(0));

  // Esc clears first, then blurs; `/` brings the focus back.
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  await search.press('Escape');
  await expect(search).not.toBeFocused();
  await page.keyboard.press('/');
  await expect(search).toBeFocused();
});

test('results: unknown sample id shows gone card', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/app.html#/sample/x%3Ademo-99`);
  await expect(page.getByText('This sample item is gone')).toBeVisible();
  await expect(page.getByText('Demo items are removed when Demo library is turned off.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to library' })).toBeVisible();
});
