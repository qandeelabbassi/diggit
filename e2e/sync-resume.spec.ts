import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BrowserContext, Worker } from '@playwright/test';
import { startFakeReddit, SESSION_COOKIE, type FakeReddit, type SavedChild } from './fake-reddit-server';
import { expect, launchExtension, test as base } from './fixtures';

const TOTAL = 1000;

type Hooks = Record<string, (...args: unknown[]) => Promise<unknown>>;

/** Calls a service worker test hook with JSON-serialisable arguments. */
function hook<T = unknown>(sw: Worker, name: string, ...args: unknown[]): Promise<T> {
  return sw.evaluate(
    ([hookName, hookArgs]) =>
      (globalThis as unknown as { diggitTestHooks: Hooks }).diggitTestHooks[hookName as string]!(
        ...(hookArgs as unknown[]),
      ),
    [name, args] as const,
  ) as Promise<T>;
}

async function serviceWorkerOf(context: BrowserContext): Promise<Worker> {
  return context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
}

async function addSession(context: BrowserContext, host: string): Promise<void> {
  await context.addCookies([
    {
      name: SESSION_COOKIE,
      value: 'e2e-session',
      domain: host,
      path: '/',
      expires: Math.floor(Date.now() / 1000) + 86_400,
    },
  ]);
}

/**
 * Connects Reddit with slow pacing and returns once the import is under way but unfinished, so
 * the interruption lands mid-import. Fails (never passes vacuously) when it is already complete.
 */
async function startSlowImport(sw: Worker, context: BrowserContext, reddit: FakeReddit): Promise<void> {
  await addSession(context, reddit.host);
  await hook(sw, 'setRedditOrigin', reddit.origin);
  await hook(sw, 'setPacing', 700);
  expect(((await hook(sw, 'connect', 'reddit')) as { ok: boolean }).ok).toBe(true);
  await expect
    .poll(() => hook<number>(sw, 'itemCount', 'reddit'), { timeout: 30_000, intervals: [50] })
    .toBeGreaterThanOrEqual(300);
  expect(await hook<number>(sw, 'itemCount', 'reddit')).toBeLessThan(TOTAL);
}

async function expectComplete(sw: Worker, snapshot: SavedChild[]): Promise<void> {
  await expect.poll(() => hook<number>(sw, 'itemCount', 'reddit'), { timeout: 45_000 }).toBe(TOTAL);
  const ids = await hook<string[]>(sw, 'itemIds', 'reddit');
  expect(new Set(ids).size).toBe(TOTAL);
  expect([...ids].sort()).toEqual(snapshot.map((child) => `reddit:${child.data.name as string}`).sort());
  await expect
    .poll(async () => {
      const row = await hook<{ job?: unknown; firstImportDone: boolean; lease?: unknown }>(sw, 'syncState', 'reddit');
      return { job: row.job ?? null, done: row.firstImportDone, lease: row.lease ?? null };
    })
    .toEqual({ job: null, done: true, lease: null });
}

const test = base.extend<{ reddit: FakeReddit; snapshot: SavedChild[] }>({
  // eslint-disable-next-line no-empty-pattern
  reddit: async ({}, use) => {
    const server = await startFakeReddit({ count: TOTAL });
    await use(server);
    await server.close();
  },
  snapshot: async ({ reddit }, use) => {
    const snapshot = reddit.saved();
    await use(snapshot);
    // SYNC-07: only allowed GETs reached the server and its list is unchanged.
    reddit.assertReadOnly(snapshot);
  },
});

test('resumes after Chrome closes mid-import', async ({ reddit, snapshot }) => {
  test.setTimeout(120_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diggit-resume-'));
  let context = await launchExtension(dir);
  try {
    await startSlowImport(await serviceWorkerOf(context), context, reddit);
    await context.close();

    // Relaunch the same profile and send nothing: the import must restart by itself.
    context = await launchExtension(dir);
    await expectComplete(await serviceWorkerOf(context), snapshot);
  } finally {
    await context.close().catch(() => undefined);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// OPEN GAP (ROADMAP SC2, extension restart): in the Playwright-driven Chromium used here,
// chrome.runtime.reload() on a --load-extension build unloads the extension and never loads it
// again (measured: the worker closes, no new 'serviceworker' event in 6 s, and
// chrome-extension://<id>/app.html fails with ERR_BLOCKED_BY_CLIENT). CDP ServiceWorker.stopAllWorkers
// does not stop the debugger-attached worker either. The service worker restart is proven in plain
// Node instead (tests/sync-engine.test.ts "resumes after a service worker restart"), and the
// Chrome-close relaunch above proves the same startup path in the browser.
test.fixme('resumes after the extension restarts mid-import (chrome.runtime.reload cannot run in Playwright)', async ({ context, sw, reddit, snapshot }) => {
  test.setTimeout(120_000);
  await startSlowImport(sw, context, reddit);

  const next = context.waitForEvent('serviceworker', { timeout: 30_000 });
  // The worker dies while this call is in flight, so the evaluate rejects by design.
  await sw.evaluate(() =>
    (globalThis as unknown as { chrome: { runtime: { reload(): void } } }).chrome.runtime.reload(),
  ).catch(() => undefined);
  await expectComplete(await next, snapshot);
});
