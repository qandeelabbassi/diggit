import { expect, openApp, test } from './fixtures';

test('search: keyword finds sample item via offscreen worker', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await page.getByRole('button', { name: 'Load sample library' }).click();
  await expect(page.getByText('40 saved items, newest first')).toBeVisible();

  // "tofu" appears only in Jo Tanaka's Kyoto post.
  await page.getByLabel('Search saved items').fill('tofu');
  await expect(page.getByText(/1 result for “tofu”/)).toBeVisible();
  await expect(page.getByTestId('item-row')).toHaveCount(1);
  await expect(page.getByTestId('item-row').first()).toContainText('Jo Tanaka');

  const contexts = await sw.evaluate(() =>
    (
      globalThis as unknown as {
        chrome: { runtime: { getContexts(filter: object): Promise<unknown[]> } };
      }
    ).chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }),
  );
  expect(contexts).toHaveLength(1);
});
