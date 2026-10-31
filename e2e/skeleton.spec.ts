import { expect, openApp, test } from './fixtures';

test('skeleton: load sample library persists', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await openApp(sw, context);
  const appPages = context.pages().filter((p) => p.url().endsWith('/app.html'));
  expect(appPages).toHaveLength(1);

  await page.getByRole('button', { name: 'Load sample library' }).click();
  await expect(page.getByText('40 saved items, newest first')).toBeVisible();

  await page.reload();
  await expect(page.getByText('40 saved items, newest first')).toBeVisible();

  // Smallest day offset (2 days) is the newest: u/brightloop's retainer post.
  await expect(page.getByTestId('item-row').first()).toContainText('u/brightloop');
});
