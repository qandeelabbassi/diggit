// Meaning search end to end (SRCH-02, SRCH-03, SRCH-07, QUAL-05): page -> offscreen -> embed Worker -> Dexie ->
// search Worker -> RRF -> row. Runs the real bundled model on the e2e build (no network, no mocks).
import type { Page, Worker } from '@playwright/test';
import { expect, loadLibrary, openApp, test } from './fixtures';

interface SearchStatus {
  ready: boolean;
  indexed: number;
  vectors: number;
}
interface KeywordReply {
  total: number;
  semantic?: 'pending' | 'off';
}
interface Timing {
  ms: number;
  backfilling: boolean;
}
interface Hooks {
  diggitTestHooks: {
    searchStatus(): Promise<SearchStatus>;
    searchKeyword(query: string): Promise<KeywordReply>;
    ensureOffscreen(): Promise<unknown>;
    demoCount(): Promise<number>;
  };
}

const status = (sw: Worker) => sw.evaluate(() => (globalThis as unknown as Hooks).diggitTestHooks.searchStatus());
const keywordLeg = (sw: Worker, query: string) =>
  sw.evaluate((q) => (globalThis as unknown as Hooks).diggitTestHooks.searchKeyword(q), query);

/** Waits until the search Worker holds a vector for every one of the 40 standard demo items. */
async function waitForVectors(sw: Worker, count = 40) {
  await expect
    .poll(async () => (await status(sw)).vectors, { timeout: 90_000, intervals: [250, 500, 1000] })
    .toBeGreaterThanOrEqual(count);
}

/** Rows stored in the Dexie `embeddings` table, read through raw IndexedDB from an extension page. */
function storedEmbeddings(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('diggit');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const database = open.result;
          const request = database.transaction('embeddings').objectStore('embeddings').count();
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            database.close();
            resolve(request.result);
          };
        };
      }),
  );
}

// The demo item "Zone 2 training: the boring secret to running faster" never uses these words.
const PARAPHRASE = 'relaxed jogging effort to build stamina';
const TARGET_TITLE = 'Zone 2 training';

test.describe.configure({ mode: 'serial' });
test.setTimeout(150_000);

test('meaning: a reworded half-memory finds the demo item with the badge and no highlight', async ({ sw, context }) => {
  const page = await openApp(sw, context, { meaning: true });
  await loadLibrary(page, 'standard');
  await waitForVectors(sw);

  // The keyword leg alone finds nothing for this wording: only meaning can.
  expect((await keywordLeg(sw, PARAPHRASE)).total).toBe(0);

  await page.getByLabel('Search saved items').fill(PARAPHRASE);
  const row = page.getByTestId('item-row').filter({ hasText: TARGET_TITLE });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.getByText('Similar in meaning')).toBeVisible();
  await expect(row.locator('mark')).toHaveCount(0);

  // The half-memory finds the item in the top few results (core value).
  const titles = await page.getByTestId('item-row').allTextContents();
  const rank = titles.findIndex((text) => text.includes(TARGET_TITLE));
  console.log(`paraphrase rank: ${rank + 1} of ${titles.length}`);
  expect(rank).toBeGreaterThanOrEqual(0);
  expect(rank).toBeLessThan(3);
});

test('meaning: an item matched by keyword shows highlights and no badge', async ({ sw, context }) => {
  const page = await openApp(sw, context, { meaning: true });
  await loadLibrary(page, 'standard');
  await waitForVectors(sw);

  // Ada Okafor's post contains both words; the retainer and pricing posts around it match by meaning only.
  expect((await keywordLeg(sw, 'pricing agencies')).total).toBeGreaterThan(0);
  await page.getByLabel('Search saved items').fill('pricing agencies');
  const keywordRow = page.getByTestId('item-row').filter({ hasText: 'Ada Okafor' });
  // The merged result arrives as one swap: meaning-only rows join the list.
  await expect(page.getByText('Similar in meaning').first()).toBeVisible({ timeout: 30_000 });
  await expect(keywordRow).toBeVisible();
  await expect(keywordRow.locator('mark').first()).toBeVisible();
  await expect(keywordRow.getByText('Similar in meaning')).toHaveCount(0);
});

test('meaning: one or two characters stay keyword-only, three start the meaning leg', async ({ sw, context }) => {
  const page = await openApp(sw, context, { meaning: true });
  await loadLibrary(page, 'standard');
  await waitForVectors(sw);

  expect((await keywordLeg(sw, 'to')).semantic).toBe('off');
  expect((await keywordLeg(sw, 't')).semantic).toBe('off');
  expect((await keywordLeg(sw, 'tof')).semantic).toBe('pending');

  await page.getByLabel('Search saved items').fill('to');
  await expect(page.getByTestId('item-row').first()).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByText('Similar in meaning')).toHaveCount(0);
});

test('meaning: with no vectors the keyword reply says off', async ({ sw }) => {
  // Nothing is loaded, so the index holds no vectors and the page would never ask for a meaning stage.
  await sw.evaluate(() => (globalThis as unknown as Hooks).diggitTestHooks.ensureOffscreen());
  expect((await status(sw)).vectors).toBe(0);
  expect((await keywordLeg(sw, 'pricing for agencies')).semantic).toBe('off');
});

test('backfill: closing the offscreen document and reopening it resumes without duplicate rows', async ({ sw, context }) => {
  const page = await openApp(sw, context, { meaning: true });
  await loadLibrary(page, 'standard');
  await waitForVectors(sw);
  expect(await storedEmbeddings(page)).toBe(40);

  await sw.evaluate(() =>
    (globalThis as unknown as { chrome: { offscreen: { closeDocument(): Promise<void> } } }).chrome.offscreen.closeDocument(),
  );
  await sw.evaluate(() => (globalThis as unknown as Hooks).diggitTestHooks.ensureOffscreen());

  // The new document reloads the persisted vectors; nothing is embedded twice.
  await waitForVectors(sw);
  await page.waitForTimeout(2000);
  expect(await storedEmbeddings(page)).toBe(40);
  expect((await status(sw)).vectors).toBe(40);

  await page.getByLabel('Search saved items').fill(PARAPHRASE);
  await expect(page.getByTestId('item-row').filter({ hasText: TARGET_TITLE }).getByText('Similar in meaning')).toBeVisible({
    timeout: 30_000,
  });
});

test('backfill: query embedding while a WASM backfill runs (spike S5)', async ({ sw, context }) => {
  test.setTimeout(180_000);
  // The document starts without the model (no WebGPU session to race with), then a WASM q8 session is forced
  // through the debug seam; its init starts the backfill, which runs at tens of documents per second.
  const page = await openApp(sw, context);
  await loadLibrary(page, 'large');

  // Force the slow path: a WASM q8 session backfills the 10,000 items at tens of documents per second.
  const debug = (keep: boolean) =>
    sw.evaluate(
      (payload) =>
        (
          globalThis as unknown as {
            diggitTestHooks: { embedDebug(d: unknown): Promise<{ queryTimings: Timing[]; backend: string | null }> };
          }
        ).diggitTestHooks.embedDebug(payload),
      { texts: ['warm up'], device: 'wasm', keep },
    );
  const forced = await debug(false);
  expect(forced.backend).toBe('wasm');
  await expect.poll(async () => (await status(sw)).vectors, { timeout: 60_000 }).toBeGreaterThan(0);

  // Type 3+ character queries (each one is a query embed) while the backfill keeps running.
  const search = page.getByLabel('Search saved items');
  for (let i = 0; i < 24; i++) {
    await search.fill(`agency retainer pricing ${i}`);
    await page.waitForTimeout(800);
  }
  const timings = (await debug(true)).queryTimings.filter((t) => t.backfilling);
  const sorted = timings.map((t) => t.ms).sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  console.log(
    `S5 query embed during WASM backfill: n=${sorted.length} p50=${at(0.5).toFixed(0)}ms p95=${at(0.95).toFixed(0)}ms max=${at(1).toFixed(0)}ms (remedy threshold 150 ms)`,
  );
  // The measurement only means something if the queries really overlapped the backfill.
  expect(sorted.length).toBeGreaterThanOrEqual(10);
  expect((await status(sw)).vectors).toBeLessThan(10_000);
});
