import type { Page } from '@playwright/test';
import { expect, loadLibrary, openApp, test } from './fixtures';

/** The fields of a stored item that these cases set; everything else a real item may carry is left out on purpose. */
interface SeedItem {
  id: string;
  platform: 'x' | 'youtube' | 'linkedin';
  author: string;
  text: string;
  url: string;
  dateKind: 'posted' | 'saved';
  sortDate: number;
  isDemo: 0;
  title?: string;
  context?: string;
  lists?: string[];
  media?: { kind: 'video' | 'image'; thumbnail: string; duration?: string };
}

/**
 * Writes real (non-demo) items straight into IndexedDB, behind the app's back, as the item-seeding
 * path of the theme/demo specs does, and bumps `meta.seq` the way every real writer does. The page
 * is reloaded afterwards so its live queries read the new rows.
 */
async function seedItems(page: Page, items: SeedItem[]): Promise<void> {
  await page.evaluate(
    (rows) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('diggit');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['items', 'meta'], 'readwrite');
          for (const row of rows) tx.objectStore('items').put(row);
          const meta = tx.objectStore('meta');
          const seq = meta.get('seq');
          seq.onsuccess = () => meta.put({ key: 'seq', value: ((seq.result as { value: number } | undefined)?.value ?? 0) + 1 });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    items,
  );
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
}

const DAY = 86_400_000;
const NOW = Date.now();

/** The result row whose anchor is this permalink. */
function rowFor(page: Page, url: string) {
  return page.locator(`[data-testid="item-row"][href="${url}"]`);
}

/** What every real row must satisfy, whatever fields it has: fixed height, no placeholder text, its badge, its permalink. */
async function expectCleanRow(page: Page, url: string, badge: string): Promise<void> {
  const row = rowFor(page, url);
  await expect(row).toBeVisible();
  expect((await row.boundingBox())?.height).toBe(128);
  const text = await row.innerText();
  expect(text).not.toContain('undefined');
  expect(text).not.toContain('null');
  await expect(row.getByText(badge, { exact: true })).toBeVisible();
  await expect(row).toHaveAttribute('href', url);
  await expect(row).toHaveAttribute('target', '_blank');
}

test('a real YouTube item never loads or renders its remote thumbnail', async ({ sw, context }) => {
  const requested: string[] = [];
  context.on('request', (request) => requested.push(request.url()));
  const page = await openApp(sw, context);
  const url = 'https://www.youtube.com/watch?v=abc';
  await seedItems(page, [
    {
      id: 'youtube:abc',
      platform: 'youtube',
      author: 'Systems Channel',
      title: 'Thumbnail guard video',
      text: 'A description that is long enough to need a snippet.',
      url,
      dateKind: 'posted',
      sortDate: NOW - 2 * DAY,
      isDemo: 0,
      lists: ['watch_later'],
      media: { kind: 'video', thumbnail: 'https://i.ytimg.com/vi/abc/hqdefault.jpg', duration: '12:34' },
    },
  ]);

  await page.getByLabel('Search saved items').fill('thumbnail guard');
  const row = rowFor(page, url);
  await expect(row).toBeVisible();
  await expect(row.locator('img')).toHaveCount(0);
  // Give a lazy image every chance to start: the row is on screen, so it would have requested by now.
  await page.waitForTimeout(500);
  expect(requested.filter((u) => u.includes('i.ytimg.com'))).toEqual([]);
  expect(requested.filter((u) => /^https?:\/\/(?!127\.0\.0\.1|localhost)/.test(u))).toEqual([]);
});

test('a demo YouTube item still shows its local thumbnail', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  await page.getByLabel('Search saved items').fill('Postgres indexes explained');
  const row = page.getByTestId('item-row').filter({ hasText: 'Postgres indexes explained' }).first();
  await expect(row).toBeVisible();
  await expect(row.locator('img')).toHaveCount(1);
  await expect(row.locator('img')).toHaveAttribute('src', /\/demo-thumbs\/thumb-\d\.svg$/);
});

test('x rows with missing optional fields render cleanly', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  const full = 'https://x.com/ada/status/1900000000000000001';
  const bare = 'https://x.com/beta/status/1900000000000000002';
  await seedItems(page, [
    {
      id: 'x:1900000000000000001',
      platform: 'x',
      author: 'Ada Lovelace (@ada)',
      text: 'Complete tweet alpha with an author and a body.',
      url: full,
      dateKind: 'posted',
      sortDate: NOW - 3 * DAY,
      isDemo: 0,
    },
    // Only text, url and date: no title, no author, no context.
    {
      id: 'x:1900000000000000002',
      platform: 'x',
      author: '',
      text: 'Bare tweet beta with nothing else.',
      url: bare,
      dateKind: 'posted',
      sortDate: NOW - 4 * DAY,
      isDemo: 0,
    },
  ]);

  await expectCleanRow(page, full, 'X');
  await expectCleanRow(page, bare, 'X');
  await expect(rowFor(page, full)).toContainText('Ada Lovelace (@ada)');
  await expect(rowFor(page, full)).toContainText('Posted 3 days ago');
  await expect(rowFor(page, bare)).toContainText('Bare tweet beta');
  // A tweet has no title: the body is the only text part.
  await expect(rowFor(page, bare).locator('p')).toHaveCount(1);
  await expect(rowFor(page, bare).locator('.font-semibold').filter({ hasNotText: /^X$/ })).toHaveCount(0);
});

test('youtube rows with missing optional fields render cleanly', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  const full = 'https://www.youtube.com/watch?v=fullvideo01';
  const bare = 'https://www.youtube.com/watch?v=barevideo02';
  // Noon UTC, so the long date reads the same in every time zone the suite runs in.
  const posted = Date.UTC(2026, 2, 4, 12);
  await seedItems(page, [
    {
      id: 'youtube:fullvideo01',
      platform: 'youtube',
      author: 'Systems Channel',
      title: 'A complete video',
      text: 'The description of the complete video.',
      url: full,
      dateKind: 'posted',
      sortDate: posted,
      isDemo: 0,
      lists: ['watch_later', 'liked'],
      media: { kind: 'video', thumbnail: 'https://i.ytimg.com/vi/fullvideo01/hqdefault.jpg', duration: '12:34' },
    },
    // A title and the date only: no description snippet, no lists, no media.
    {
      id: 'youtube:barevideo02',
      platform: 'youtube',
      author: 'Quiet Channel',
      title: 'A video without a description',
      text: '',
      url: bare,
      dateKind: 'posted',
      sortDate: NOW - 5 * DAY,
      isDemo: 0,
    },
  ]);

  await expectCleanRow(page, full, 'YouTube');
  await expectCleanRow(page, bare, 'YouTube');

  const fullRow = rowFor(page, full);
  await expect(fullRow).toContainText('Watch Later · Liked · 12:34');
  await expect(fullRow.locator('img')).toHaveCount(0);
  // The approximate date: the tooltip, which is also the accessible description, says so.
  const date = fullRow.getByText(/^Posted /);
  await expect(date).toHaveAttribute('aria-description', 'About March 4, 2026');
  await date.hover();
  await expect(page.locator('[data-slot="tooltip-content"]')).toHaveText('About March 4, 2026');

  const bareRow = rowFor(page, bare);
  await expect(bareRow.locator('p')).toHaveCount(0);
  await expect(bareRow).toContainText('A video without a description');
  await expect(bareRow).not.toContainText('·');
});

test('linkedin rows with missing optional fields render cleanly', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  const full = 'https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000001/';
  const bare = 'https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000002/';
  await seedItems(page, [
    {
      id: 'linkedin:urn:li:activity:7000000000000000001',
      platform: 'linkedin',
      author: 'Grace Hopper',
      text: 'Complete LinkedIn post gamma with an author.',
      url: full,
      dateKind: 'posted',
      sortDate: NOW - 6 * DAY,
      isDemo: 0,
    },
    // Only text, url and date: no title, no author, no context.
    {
      id: 'linkedin:urn:li:activity:7000000000000000002',
      platform: 'linkedin',
      author: '',
      text: 'Bare LinkedIn post delta with nothing else.',
      url: bare,
      dateKind: 'saved',
      sortDate: NOW - 7 * DAY,
      isDemo: 0,
    },
  ]);

  await expectCleanRow(page, full, 'LinkedIn');
  await expectCleanRow(page, bare, 'LinkedIn');
  await expect(rowFor(page, full)).toContainText('Grace Hopper');
  await expect(rowFor(page, bare)).toContainText('Bare LinkedIn post delta');
  await expect(rowFor(page, bare)).toContainText('Saved 1 week ago');
  await expect(rowFor(page, bare).locator('p')).toHaveCount(1);
});
