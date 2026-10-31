import { NONSENSE_WORD, RARE_WORD } from '../src/demo/generator';
import { expect, holdIndex, loadLibrary, openApp, test } from './fixtures';

test('search: keyword finds sample item via offscreen worker', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');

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

test('search: 10k library searchable after indexing', async ({ sw, context }) => {
  test.setTimeout(90_000);
  const page = await openApp(sw, context);
  await loadLibrary(page, 'large');

  const search = page.getByLabel('Search saved items');
  await search.fill(RARE_WORD);
  const status = page.locator('p[role="status"]');
  await expect(status).toHaveText(new RegExp(`^\\d+ results? for “${RARE_WORD}”$`), { timeout: 30_000 });
  const found = Number((await status.textContent())?.split(' ')[0]);
  expect(found).toBeGreaterThanOrEqual(1);
  expect(found).toBeLessThan(100);

  await search.fill(NONSENSE_WORD);
  // No match: the status line stays empty and the no-match message carries the news.
  await expect(page.getByText(`Nothing matches “${NONSENSE_WORD}”`)).toBeVisible();
  await expect(status).toHaveText('');
  await expect(page.getByTestId('item-row')).toHaveCount(0);
});

test('search: typing during index build runs when ready', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await holdIndex(sw, true);
  await loadLibrary(page, 'standard', { waitForCount: false });

  const status = page.locator('p[role="status"]');
  await expect(status).toHaveText('Getting search ready…');
  await expect(page.getByTestId('item-row').first()).toBeVisible();

  await page.getByLabel('Search saved items').fill('tofu');
  await expect(status).toHaveText('Getting search ready…');
  await expect(page.getByTestId('item-row').first()).toBeVisible();

  await holdIndex(sw, false);
  await expect(status).toHaveText('1 result for “tofu”');
  await expect(page.getByTestId('item-row')).toHaveCount(1);
  await expect(page.getByTestId('item-row').first()).toContainText('Jo Tanaka');
});
