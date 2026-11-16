import type { BrowserContext, Page, Worker } from '@playwright/test';
import { startFakeLinkedIn, LINKEDIN_COOKIE, type FakeLinkedIn } from './fake-linkedin-server';
import { startFakeReddit, SESSION_COOKIE, type FakeReddit } from './fake-reddit-server';
import { expect, openApp, test as base } from './fixtures';

/**
 * ROADMAP SC3 against the fake LinkedIn server, run with LINKEDIN_SOURCE 'dom' (the value 04-08
 * ships): off by default, risk notice first, imports only after acceptance, manual-only, no trace.
 */

/** Calls a service worker test hook with JSON-serialisable arguments. */
function call<T = unknown>(sw: Worker, name: string, ...args: unknown[]): Promise<T> {
  return sw.evaluate(
    ([hookName, hookArgs]) =>
      (globalThis as unknown as { diggitTestHooks: Record<string, (...a: unknown[]) => Promise<unknown>> }).diggitTestHooks[
        hookName as string
      ]!(...(hookArgs as unknown[])),
    [name, args] as const,
  ) as Promise<T>;
}

const test = base.extend<{ li: FakeLinkedIn }>({
  // eslint-disable-next-line no-empty-pattern
  li: async ({}, use) => {
    const server = await startFakeLinkedIn();
    await use(server);
    // Diggit issues no request of its own: the server only ever sees the page's own GETs.
    server.assertReadOnly();
    await server.close();
  },
});

async function prepare(sw: Worker, context: BrowserContext, li: FakeLinkedIn, loggedIn = true): Promise<void> {
  if (loggedIn) {
    await context.addCookies([
      { name: LINKEDIN_COOKIE, value: 'e2e', domain: li.host, path: '/', expires: Math.floor(Date.now() / 1000) + 86_400 },
    ]);
  }
  await call(sw, 'setPlatformOrigin', 'linkedin', li.origin);
  await call(sw, 'setPacing', 0);
}

async function openRow(page: Page) {
  await page.getByRole('button', { name: /^Platforms/ }).click();
  const row = page.getByTestId('platform-linkedin');
  await expect(row).toBeVisible();
  return row;
}

interface LiState {
  connected: boolean;
  consentAt?: number;
  lastSyncedAt?: number;
  error?: { kind: string };
  session?: unknown;
  lease?: unknown;
  consecutiveFailures?: number;
  firstImportDone?: boolean;
  lastFullImport?: { outcome: string };
  partialImport?: { reason?: string };
}
const stateOf = (sw: Worker) => call<LiState | undefined>(sw, 'syncState', 'linkedin');

/** Tabs open on the fake LinkedIn origin, read through the service worker. */
function tabsOn(sw: Worker, origin: string): Promise<number> {
  return sw.evaluate(async (prefix) => {
    const tabs = await (globalThis as unknown as { chrome: { tabs: { query(q: object): Promise<{ url?: string }[]> } } }).chrome.tabs.query({});
    return tabs.filter((tab) => (tab.url ?? '').startsWith(prefix)).length;
  }, origin);
}

/** Closes the window that holds the capture tab (the user closing the import window). */
function closeCaptureWindow(sw: Worker, origin: string): Promise<void> {
  return sw.evaluate(async (prefix) => {
    const api = (globalThis as unknown as {
      chrome: { tabs: { query(q: object): Promise<{ url?: string; windowId: number }[]> }; windows: { remove(id: number): Promise<void> } };
    }).chrome;
    const tab = (await api.tabs.query({})).find((t) => (t.url ?? '').startsWith(prefix));
    if (tab) await api.windows.remove(tab.windowId);
  }, origin);
}

/** Waits until a run has finished: no lease, no capture session, no tab on the fake origin. */
async function settled(sw: Worker, li: FakeLinkedIn): Promise<void> {
  await expect
    .poll(
      async () => {
        const s = await stateOf(sw);
        return !s?.lease && !s?.session && (await tabsOn(sw, li.origin)) === 0;
      },
      { timeout: 60_000 },
    )
    .toBe(true);
}

async function turnOn(page: Page, row: ReturnType<Page['getByTestId']>) {
  await row.getByRole('button', { name: 'Turn on LinkedIn' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'I understand, turn on' }).click();
}

const voyager = (li: FakeLinkedIn) => li.requests().filter((r) => r.path === '/voyager/api/saved').length;
/** The `start` offsets of every saved-posts request so far. */
const starts = (li: FakeLinkedIn) => li.requests().flatMap((r) => (r.path === '/voyager/api/saved' && r.start !== undefined ? [r.start] : []));

test('Turn on… shows the notice; accepting imports saved posts that search finds', async ({ sw, context, li }) => {
  test.setTimeout(120_000);
  await prepare(sw, context, li);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await expect(row).toContainText('Off');
  await expect(row).toContainText("LinkedIn's terms don't allow automated access");
  await expect(row.getByRole('button', { name: 'Turn on LinkedIn' })).toBeVisible();

  await row.getByRole('button', { name: 'Turn on LinkedIn' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByText('Turn on LinkedIn?')).toBeVisible();
  await expect(dialog.getByText('Please read this first.')).toBeVisible();
  const statements = dialog.getByRole('listitem');
  await expect(statements).toHaveText([
    "LinkedIn's terms don't allow automated access.",
    'LinkedIn may restrict accounts it believes are automated.',
    'Diggit only reads your saved posts, slowly, when you ask.',
    'It reads them in a small LinkedIn window, where it clicks only the "Show more results" button to load more.',
    'You can turn it off any time.',
  ]);
  await expect(dialog.getByRole('button', { name: 'Keep LinkedIn off' })).toBeFocused();

  await dialog.getByRole('button', { name: 'I understand, turn on' }).click();
  await expect(page.getByText('LinkedIn turned on. Importing your saved posts.')).toBeVisible();
  await expect(row).toContainText(/Synced just now · \d+ items/, { timeout: 90_000 });
  await settled(sw, li);
  await expect(page.getByText('Sync all skips LinkedIn. Use its own Sync now.')).toBeVisible();
  expect((await stateOf(sw))?.consentAt).toBeGreaterThan(0);

  await page.keyboard.press('Escape');
  await page.getByLabel('Search saved items').fill('number 7 about topic');
  const result = page.getByTestId('item-row').first();
  await expect(result).toBeVisible();
  await expect(result).toContainText('Saved fake LinkedIn post number 7');
  await expect(result).toContainText('LinkedIn');
});

test('Sync now clicks only Show more results until the button is gone and imports every saved post', async ({ sw, context, li }) => {
  test.setTimeout(150_000);
  await prepare(sw, context, li);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await turnOn(page, row);
  await expect(row).toContainText(/Synced just now · 25 items/, { timeout: 90_000 });
  await settled(sw, li);

  expect(await call(sw, 'itemCount', 'linkedin')).toBe(25);
  expect((await stateOf(sw))?.firstImportDone).toBe(true);
  // Turning on reads the account in one window and then imports in a second: each page load asks for start 0 on its
  // own. Every other request is a click on the button (start 10, then 20, once each); scrolling loads nothing.
  const offsets = starts(li);
  expect([...new Set(offsets)].sort((a, b) => a - b)).toEqual([0, 10, 20]);
  expect(offsets.filter((start) => start === 10)).toHaveLength(1);
  expect(offsets.filter((start) => start === 20)).toHaveLength(1);
  // The decoy "see more" and "Unsave" buttons were never clicked and nothing else was requested.
  li.assertReadOnly();
});

test('Keep LinkedIn off and Esc each leave it off with no consent stored', async ({ sw, context, li }) => {
  await prepare(sw, context, li);
  const page = await openApp(sw, context);
  const row = await openRow(page);

  await row.getByRole('button', { name: 'Turn on LinkedIn' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Keep LinkedIn off' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Turn on LinkedIn' })).toBeFocused();

  await row.getByRole('button', { name: 'Turn on LinkedIn' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);

  await expect(row).toContainText('Off');
  const state = await stateOf(sw);
  expect(state?.connected ?? false).toBe(false);
  expect(state?.consentAt).toBeUndefined();
  expect(li.requests()).toHaveLength(0);
});

test('turning LinkedIn off clears consent, and Turn on… shows the notice again', async ({ sw, context, li }) => {
  test.setTimeout(120_000);
  await prepare(sw, context, li);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await turnOn(page, row);
  await expect(row).toContainText(/Synced just now · \d+ items/, { timeout: 90_000 });
  await settled(sw, li);

  await row.getByRole('button', { name: 'Turn off LinkedIn' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByText('Turn off LinkedIn?')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Keep LinkedIn on' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Turn off LinkedIn', exact: true }).click();
  await expect(page.getByText('LinkedIn turned off. Your items are still here.')).toBeVisible();
  await expect(row).toContainText('Off', { timeout: 30_000 });
  expect((await stateOf(sw))?.consentAt).toBeUndefined();

  await row.getByRole('button', { name: 'Turn on LinkedIn' }).click();
  await expect(page.getByRole('alertdialog').getByText('Please read this first.')).toBeVisible();
});

test('LinkedIn never syncs on the alarm and leaves no script or tab after a sync', async ({ sw, context, li }) => {
  test.setTimeout(120_000);
  await prepare(sw, context, li);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await turnOn(page, row);
  await expect(row).toContainText(/Synced just now · \d+ items/, { timeout: 90_000 });
  await settled(sw, li);

  const scripts = await sw.evaluate(async () => {
    const api = (globalThis as unknown as { chrome: { scripting: { getRegisteredContentScripts(): Promise<{ id: string }[]> } } }).chrome;
    return (await api.scripting.getRegisteredContentScripts()).map((s) => s.id);
  });
  expect(scripts.filter((id) => id.startsWith('diggit-'))).toEqual([]);

  const before = li.requests().length;
  for (let run = 0; run < 2; run += 1) {
    await call(sw, 'ageSync', 'linkedin', 26 * 60_000);
    await call(sw, 'fireAlarm', 'diggit-resume');
    await page.waitForTimeout(1500);
  }
  expect(li.requests().length).toBe(before);
  expect(await tabsOn(sw, li.origin)).toBe(0);
});

test('logged out of LinkedIn shows Log in to LinkedIn', async ({ sw, context, li }) => {
  test.setTimeout(90_000);
  await prepare(sw, context, li, false);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await turnOn(page, row);
  await expect(row.getByRole('button', { name: 'Log in to LinkedIn' })).toBeVisible({ timeout: 60_000 });
});

test('a checkpoint is shown as blocked and is never retried automatically', async ({ sw, context, li }) => {
  test.setTimeout(90_000);
  await prepare(sw, context, li);
  li.checkpoint(true);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await turnOn(page, row);
  await expect.poll(async () => (await stateOf(sw))?.error?.kind, { timeout: 60_000 }).toBe('platform_blocked');
  await settled(sw, li);
  const before = li.requests().length;
  await call(sw, 'fireAlarm', 'diggit-resume');
  await page.waitForTimeout(1500);
  expect(li.requests().length).toBe(before);
});

test('zero saved posts is a successful empty sync', async ({ sw, context, li }) => {
  test.setTimeout(90_000);
  await prepare(sw, context, li);
  li.setTotal(0);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await turnOn(page, row);
  await expect(row).toContainText(/Synced just now · 0 items/, { timeout: 60_000 });
  expect((await stateOf(sw))?.error).toBeUndefined();
});

test('interrupted import restarts from the top without duplicates', async ({ sw, context, li }) => {
  test.setTimeout(180_000);
  await prepare(sw, context, li);
  await call(sw, 'setPacing', 3000);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await turnOn(page, row);
  await expect.poll(() => tabsOn(sw, li.origin), { timeout: 30_000 }).toBe(1);
  await expect.poll(() => call<number>(sw, 'itemCount', 'linkedin'), { timeout: 60_000 }).toBeGreaterThan(0);

  await closeCaptureWindow(sw, li.origin);
  await expect(row).toContainText('Synced', { timeout: 60_000 });
  await expect(row).toContainText('the window was closed. Sync now to continue');
  await expect(row).not.toContainText(/error|slow down|Log in|Paused|blocking|format/i);
  expect((await stateOf(sw))?.error).toBeUndefined();
  await settled(sw, li);

  await call(sw, 'setPacing', 0);
  await row.getByRole('button', { name: /^Sync now/ }).click();
  await expect.poll(() => call<number>(sw, 'itemCount', 'linkedin'), { timeout: 90_000 }).toBe(li.total);
  await settled(sw, li);
  await expect(row).not.toContainText('the window was closed');
  const ids = await call<string[]>(sw, 'itemIds', 'linkedin');
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toHaveLength(li.total);
  li.assertReadOnly();
});

test('a stall after the first batch shows a partial import, not a network error', async ({ sw, context, li }) => {
  test.setTimeout(150_000);
  await prepare(sw, context, li);
  // A short capture stall, and a page whose button stops loading anything after its first load.
  await sw.evaluate(() =>
    (globalThis as unknown as { chrome: { storage: { local: { set(v: object): Promise<void> } } } }).chrome.storage.local.set({
      'e2e.captureStallMs': 3000,
    }),
  );
  li.stallAfter(1);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await turnOn(page, row);
  await expect(row).toContainText(/Synced just now/, { timeout: 90_000 });
  await settled(sw, li);

  expect(await call(sw, 'itemCount', 'linkedin')).toBe(20);
  await expect(row).toContainText("didn't load more");
  await expect(row).not.toContainText("couldn't reach");
  const state = await stateOf(sw);
  expect(state?.error).toBeUndefined();
  expect(state?.consecutiveFailures ?? 0).toBe(0);
  expect(state?.firstImportDone).toBe(false);
  li.assertReadOnly();
});

test('the button hiding while a batch loads is not read as the end', async ({ sw, context, li }) => {
  test.setTimeout(180_000);
  await prepare(sw, context, li);
  // Each load takes 6 s, longer than the 5 s the button must stay gone to read as the end.
  li.setLoadDelayMs(6000);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await turnOn(page, row);
  await expect(row).toContainText(/Synced just now/, { timeout: 150_000 });
  await settled(sw, li);

  expect(await call(sw, 'itemCount', 'linkedin')).toBe(25);
  expect((await stateOf(sw))?.firstImportDone).toBe(true);
  li.assertReadOnly();
});

test('after a complete import, Sync now stops at the first known saved post', async ({ sw, context, li }) => {
  test.setTimeout(180_000);
  await prepare(sw, context, li);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await turnOn(page, row);
  await expect(row).toContainText(/Synced just now · 25 items/, { timeout: 90_000 });
  await settled(sw, li);
  expect((await stateOf(sw))?.firstImportDone).toBe(true);

  // Three posts saved since. A new Sync now reads the newest cards and stops at the first one it already has.
  li.addNewOnTop(3);
  const before = starts(li).length;
  await row.getByRole('button', { name: /^Sync now/ }).click();
  await expect.poll(() => call<number>(sw, 'itemCount', 'linkedin'), { timeout: 90_000 }).toBe(28);
  await settled(sw, li);
  expect(starts(li).slice(before).filter((start) => start > 0)).toEqual([]);
  li.assertReadOnly();
});

test('Sync all syncs Reddit and never starts LinkedIn', async ({ sw, context, li }) => {
  test.setTimeout(180_000);
  const reddit: FakeReddit = await startFakeReddit({ count: 30 });
  try {
    await context.addCookies([
      { name: SESSION_COOKIE, value: 'e2e-session', domain: reddit.host, path: '/', expires: Math.floor(Date.now() / 1000) + 86_400 },
    ]);
    await call(sw, 'setRedditOrigin', reddit.origin);
    await prepare(sw, context, li);
    const page = await openApp(sw, context);
    await page.getByRole('button', { name: /^Platforms/ }).click();
    const redditRow = page.getByTestId('platform-reddit');
    await redditRow.getByRole('button', { name: 'Connect Reddit' }).click();
    await expect(redditRow).toContainText(/Synced just now/, { timeout: 90_000 });
    const row = page.getByTestId('platform-linkedin');
    await turnOn(page, row);
    await expect(row).toContainText(/Synced just now · \d+ items/, { timeout: 90_000 });
    await settled(sw, li);

    const before = voyager(li) + li.requests().length;
    await page.getByRole('button', { name: 'Sync all', exact: true }).click();
    await page.waitForTimeout(4000);
    expect(voyager(li) + li.requests().length).toBe(before);
    await expect(page.getByText('Sync all skips LinkedIn. Use its own Sync now.')).toBeVisible();
  } finally {
    await reddit.close();
  }
});

test('turning LinkedIn off during a walk leaves no tab on the fake LinkedIn origin', async ({ sw, context, li }) => {
  test.setTimeout(120_000);
  await prepare(sw, context, li);
  await call(sw, 'setPacing', 4000);
  const page = await openApp(sw, context);
  const row = await openRow(page);
  await turnOn(page, row);
  await expect(row).toContainText('Diggit opened a small window on linkedin.com', { timeout: 60_000 });
  await expect.poll(() => tabsOn(sw, li.origin), { timeout: 30_000 }).toBe(1);

  await row.getByRole('button', { name: 'Turn off LinkedIn' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Turn off LinkedIn', exact: true }).click();
  await expect(row).toContainText('Off', { timeout: 30_000 });
  await expect.poll(() => tabsOn(sw, li.origin), { timeout: 30_000 }).toBe(0);
});
