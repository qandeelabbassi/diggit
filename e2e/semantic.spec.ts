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

// The demo item "Zone 2 training: the boring secret to running faster" never uses these words. bge-small scores
// this paraphrase 0.578 against it (top hit 0.591), so it needs the 0.50 floor: a deliberately weak half-memory.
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

// ---------------------------------------------------------------------------------------------------------------------
// Swap rules (D-16). `holdSemantic` parks the meaning leg so "pending" can be observed; `seedVectors` gives the library
// pseudo-random vectors and queries a synthetic vector, so the first two cases need no model (a random vector is never
// within the 0.30 floor of another, i.e. the merged result equals the keyword result).
// ---------------------------------------------------------------------------------------------------------------------

interface PageHooks {
  diggitPageHooks: { holdSemantic(on: boolean): Promise<void>; seedVectors(count: number): Promise<number> };
}
const holdSemantic = (page: Page, on: boolean) =>
  page.evaluate((value) => (globalThis as unknown as PageHooks).diggitPageHooks.holdSemantic(value), on);
const seedVectors = (page: Page, count: number) =>
  page.evaluate((n) => (globalThis as unknown as PageHooks).diggitPageHooks.seedVectors(n), count);

const NONSENSE = 'qzxvjkw';

test('swap: no-match waits for the meaning leg, shows after its empty answer, and after the 3 s ceiling', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  expect(await seedVectors(page, 40)).toBe(40);
  const search = page.getByLabel('Search saved items');
  const noMatch = page.getByText('Nothing matches');

  // Meaning leg parked: the keyword leg is empty, the previous list stays and nothing says "Nothing matches".
  await holdSemantic(page, true);
  await search.fill(NONSENSE);
  await page.waitForTimeout(1500);
  await expect(noMatch).toHaveCount(0);
  await expect(page.getByTestId('item-row').first()).toBeVisible();

  // Released with an empty merged result: now it is final.
  await holdSemantic(page, false);
  await expect(noMatch).toBeVisible({ timeout: 10_000 });

  // The ceiling: a parked leg stops blocking the verdict after 3 s.
  await holdSemantic(page, true);
  await search.fill('');
  await expect(page.getByTestId('item-row').first()).toBeVisible();
  await search.fill(`${NONSENSE}x`);
  await page.waitForTimeout(1500);
  await expect(noMatch).toHaveCount(0);
  await expect(noMatch).toBeVisible({ timeout: 5_000 });
  // A late answer is still applied by the normal rule (here: empty again, so still no match).
  await holdSemantic(page, false);
  await page.waitForTimeout(600);
  await expect(noMatch).toBeVisible();
});

test('swap: an identical merged result changes nothing on screen', async ({ sw, context }) => {
  const page = await openApp(sw, context);
  await loadLibrary(page, 'standard');
  await seedVectors(page, 40);
  const search = page.getByLabel('Search saved items');

  await holdSemantic(page, true);
  await search.fill('pricing');
  await expect(page.getByTestId('item-row').first()).toBeVisible();
  await expect(page.getByText(/results? for/)).toBeVisible();

  // Watch the list: after this point any DOM change or replaced row node is a re-render.
  await page.evaluate(() => {
    const list = document.querySelector('[role="listbox"]')!;
    const w = window as unknown as { __mutations: number; __firstRow: Element | null };
    w.__mutations = 0;
    w.__firstRow = list.querySelector('[role="option"]');
    new MutationObserver((records) => (w.__mutations += records.length)).observe(list, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
  });
  await holdSemantic(page, false);
  await page.waitForTimeout(1200);
  const after = await page.evaluate(() => {
    const w = window as unknown as { __mutations: number; __firstRow: Element | null };
    return { mutations: w.__mutations, sameNode: document.querySelector('[role="listbox"] [role="option"]') === w.__firstRow };
  });
  expect(after).toEqual({ mutations: 0, sameNode: true });

  // Whitespace around the words is not a new query.
  await search.fill('pricing  ');
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as unknown as { __mutations: number }).__mutations)).toBe(0);
});

test('swap: the merged list replaces the keyword list silently and the selection follows its item', async ({ sw, context }) => {
  const page = await openApp(sw, context, { meaning: true });
  await loadLibrary(page, 'standard');
  await waitForVectors(sw);
  const search = page.getByLabel('Search saved items');
  // Keep the pointer off the rows: a hover colour transition under a moving list is not a swap animation.
  await page.mouse.move(2, 2);
  const selectedId = () =>
    page.evaluate(() => {
      const row = document.querySelector('[role="option"][aria-selected="true"]');
      return decodeURIComponent((row?.getAttribute('href') ?? '').split('#/sample/')[1] ?? '');
    });

  await holdSemantic(page, true);
  await search.fill('pricing agencies');
  // Wait for the keyword result of THIS query before counting: right after the fill the browse rows are still
  // on screen and then blank for a moment ("Getting search ready…") until the keyword reply is applied, so a
  // first-row check plus an immediate count can sample either state.
  await expect(page.getByText(/results? for “pricing agencies”/)).toBeVisible();
  await expect(page.getByTestId('item-row').first()).toBeVisible();
  await expect(page.getByText('Similar in meaning')).toHaveCount(0);
  const rows = page.getByTestId('item-row');
  await expect.poll(() => rows.count()).toBeGreaterThan(0);
  const keywordCount = await rows.count();

  // Before any arrow key the selection is row 1; after one it is pinned to an item id.
  await search.press('ArrowDown');
  const chosen = await selectedId();
  expect(chosen).not.toBe('');
  const scrollBefore = await page.evaluate(() => window.scrollY);

  await holdSemantic(page, false);
  await expect(page.getByText('Similar in meaning').first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => rows.count()).toBeGreaterThan(keywordCount);
  expect(await selectedId()).toBe(chosen);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);
  // The swap itself starts no CSS animation (a colour transition on a row the pointer rests on is not one).
  const swapAnimations = () =>
    page.evaluate(() => document.getAnimations().filter((a) => a instanceof CSSAnimation).map((a) => (a as CSSAnimation).animationName));
  expect(await swapAnimations()).toEqual([]);
});
