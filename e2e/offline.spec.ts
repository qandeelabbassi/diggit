// EMB-01 / SC4: with the network cut on every extension context, the whole embed -> search path still works,
// and every request any of those contexts makes stays on the chrome-extension:// origin.
//
// How it is observed: a raw CDP client on the browser's own debugging port (Playwright's CDPSession cannot address
// child sessions) auto-attaches to every target and, recursively, to each target's dedicated Workers, so the
// offscreen document, the search Worker and the embed Worker each get `Network.enable` and a network cut BEFORE
// they run a line of code (waitForDebuggerOnStart): `Network.emulateNetworkConditions({ offline: true })` on the page
// and the offscreen document, and `Network.setBlockedURLs` for http(s)/ws(s) on the two Workers (a Worker session
// answers "Not supported" to network emulation and has no Fetch domain). Every `Network.requestWillBeSent` is logged
// with the type of the target it came from.
//
// What it covers: requests the Chromium network stack sees from those targets. A canary (the embed Worker's own
// global `fetch` to https://example.com, bypassing the guarded env.fetch) is the control: it must reject with
// blockedReason `inspector` (the Worker-level block, independent of this machine's connectivity) and its attempt must show
// up in the Worker's own request log, which proves Worker traffic is observed at all. It does not cover contexts that
// do not exist in this run (the service worker is attached and logged but makes no meaning-search requests).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Worker } from '@playwright/test';
import { expect, launchExtension, loadLibrary, openApp, test } from './fixtures';

interface CdpMessage {
  id?: number;
  method?: string;
  sessionId?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message: string };
}

interface Seen {
  type: string;
  targetUrl: string;
  url: string;
}

class RawCdp {
  private next = 0;
  private readonly pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>();
  readonly requests: Seen[] = [];
  /** type + url of every target a session was opened for (page, other, service_worker, worker, ...). */
  readonly targets: Array<{ type: string; url: string; offline: boolean; cut?: string; why?: string }> = [];
  /** Requests that failed, by URL, with Chromium's reason (a blocked one carries blockedReason `inspector`). */
  readonly failures: Array<{ type: string; url: string; errorText: string; blockedReason?: string }> = [];
  private readonly urlOf = new Map<string, string>();
  origin = '';
  private readonly byTarget = new Map<string, { type: string; url: string }>();
  private readonly sessions = new Map<string, { type: string; url: string }>();

  private constructor(private readonly ws: WebSocket) {
    ws.addEventListener('message', (event) => void this.onMessage(JSON.parse(String(event.data)) as CdpMessage));
  }

  static async connect(userDataDir: string): Promise<RawCdp> {
    const portFile = path.join(userDataDir, 'DevToolsActivePort');
    let lines: string[] = [];
    for (let i = 0; i < 100 && lines.length < 2; i++) {
      if (fs.existsSync(portFile)) lines = fs.readFileSync(portFile, 'utf8').trim().split('\n');
      if (lines.length < 2) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(lines.length, 'DevToolsActivePort was written').toBeGreaterThanOrEqual(2);
    const ws = new WebSocket(`ws://127.0.0.1:${lines[0]}${lines[1]}`);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(new Error('CDP websocket failed')));
    });
    return new RawCdp(ws);
  }

  send(method: string, params: object = {}, sessionId?: string): Promise<Record<string, unknown>> {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  private async onMessage(message: CdpMessage): Promise<void> {
    if (message.id !== undefined) {
      const entry = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) entry?.reject(new Error(message.error.message));
      else entry?.resolve(message.result ?? {});
      return;
    }
    if (message.method === 'Target.attachedToTarget') {
      const params = message.params as {
        sessionId: string;
        targetInfo: { targetId: string; type: string; url: string };
        waitingForDebugger: boolean;
      };
      const { sessionId, targetInfo } = params;
      const entry: { type: string; url: string; offline: boolean; cut?: string; why?: string } = {
        type: targetInfo.type,
        url: targetInfo.url,
        offline: false,
      };
      this.sessions.set(sessionId, entry);
      this.byTarget.set(targetInfo.targetId, entry);
      this.targets.push(entry);
      try {
        await this.send('Network.enable', {}, sessionId);
        if (targetInfo.type === 'worker') {
          // A dedicated Worker's session does not support network emulation ("Not supported") or the Fetch domain,
          // so every http(s) / ws(s) request it makes is blocked by URL pattern instead.
          await this.send('Network.setBlockedURLs', { urls: ['http://*', 'https://*', 'ws://*', 'wss://*'] }, sessionId);
          entry.cut = 'blocked-urls';
        } else {
          await this.send(
            'Network.emulateNetworkConditions',
            { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
            sessionId,
          );
          entry.cut = 'emulation';
        }
        entry.offline = true;
      } catch (error) {
        // Not every target type accepts network emulation: recorded as not offline, with the reason.
        entry.why = String(error);
      }
      // Dedicated Workers of this target: attach recursively and hold them until they are set up too.
      await this.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId).catch(
        () => undefined,
      );
      if (params.waitingForDebugger) await this.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => undefined);
    } else if (message.method === 'Target.targetInfoChanged') {
      const info = (message.params as { targetInfo: { targetId: string; url: string } }).targetInfo;
      const entry = this.byTarget.get(info.targetId);
      if (entry) entry.url = info.url;
    } else if (message.method === 'Network.requestWillBeSent' && message.sessionId) {
      const target = this.sessions.get(message.sessionId);
      const url = (message.params as { request: { url: string } }).request.url;
      this.requests.push({ type: target?.type ?? 'unknown', targetUrl: target?.url ?? '', url });
      this.urlOf.set(`${message.sessionId}:${(message.params as { requestId: string }).requestId}`, url);
    } else if (message.method === 'Network.loadingFailed' && message.sessionId) {
      const { requestId, errorText, blockedReason } = message.params as { requestId: string; errorText: string; blockedReason?: string };
      const url = this.urlOf.get(`${message.sessionId}:${requestId}`);
      if (url) this.failures.push({ type: this.sessions.get(message.sessionId)?.type ?? 'unknown', url, errorText, ...(blockedReason ? { blockedReason } : {}) });
    }
  }

  async autoAttach(): Promise<void> {
    await this.send('Target.setDiscoverTargets', { discover: true });
    await this.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  }

  close(): void {
    this.ws.close();
  }
}

interface PageHooks {
  diggitPageHooks: { canary(): Promise<{ outcome: 'rejected' | 'resolved'; message?: string } | undefined> };
}
interface SwHooks {
  diggitTestHooks: { searchStatus(): Promise<{ vectors: number }> };
}

// eslint-disable-next-line no-empty-pattern
test('offline: embed and search work with the network cut, and every request is extension-local', async ({}, testInfo) => {
  test.setTimeout(240_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diggit-offline-'));
  const context = await launchExtension(dir, ['--remote-debugging-port=0']);
  const cdp = await RawCdp.connect(dir);
  try {
    // Attach before anything of the extension has started its work (the service worker already runs).
    await cdp.autoAttach();
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    const extensionId = sw.url().split('/')[2]!;
    const origin = `chrome-extension://${extensionId}/`;
    cdp.origin = origin;

    const page = await openApp(sw as Worker, context, { meaning: true });
    await loadLibrary(page, 'standard');
    await expect
      .poll(async () => (await (sw as Worker).evaluate(() => (globalThis as unknown as SwHooks).diggitTestHooks.searchStatus())).vectors, {
        timeout: 120_000,
        intervals: [500, 1000],
      })
      .toBeGreaterThanOrEqual(40);

    // The control: the embed Worker's own global fetch to a remote origin rejects with the network cut.
    const canary = await page.evaluate(() => (globalThis as unknown as PageHooks).diggitPageHooks.canary());
    expect(canary?.outcome, `canary: ${canary?.message ?? ''}`).toBe('rejected');

    // The embed -> search path: a half-memory with no shared word finds the item by meaning, with its badge.
    await page.getByLabel('Search saved items').fill('relaxed jogging effort to build stamina');
    const row = page.getByTestId('item-row').filter({ hasText: 'Zone 2 training' });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row.getByText('Similar in meaning')).toBeVisible();

    // Evidence.
    const byType = new Map<string, number>();
    for (const request of cdp.requests) byType.set(request.type, (byType.get(request.type) ?? 0) + 1);
    const targetTypes = [...new Set(cdp.targets.map((t) => t.type))].sort();
    const offscreenTargets = cdp.targets.filter((t) => t.type === 'other' && t.url.includes('/offscreen.html'));
    const workers = cdp.targets.filter((t) => t.type === 'worker');
    console.log(
      `EMB-01: targets=${cdp.targets.length} types=[${targetTypes.join(', ')}] offscreen=${offscreenTargets.length} workers=${workers.length}; ` +
        `requests=${cdp.requests.length} by type ${JSON.stringify(Object.fromEntries(byType))}; ` +
        `failed requests=${JSON.stringify(cdp.failures)}`,
    );
    await testInfo.attach('requests.json', {
      body: JSON.stringify({ targets: cdp.targets, requests: cdp.requests, failures: cdp.failures }, null, 1),
      contentType: 'application/json',
    });

    // Every context was reached: the page, the offscreen document, the search Worker and the embed Worker.
    expect(cdp.targets.some((t) => t.url.endsWith('/app.html') || t.url.includes('/app.html'))).toBe(true);
    expect(offscreenTargets.length).toBeGreaterThanOrEqual(1);
    expect(workers.length, 'the search Worker and the embed Worker were both attached').toBeGreaterThanOrEqual(2);
    // The page and the offscreen document had offline emulation on; the Workers (no emulation there) had http(s)/ws(s) blocked.
    const cut = (t: { cut?: string; offline: boolean }) => t.offline;
    expect(cdp.targets.filter((t) => t.url.includes('/app.html') || t.type === 'other').every(cut)).toBe(true);
    expect(workers.every(cut)).toBe(true);

    // The canary attempt shows in the embed Worker's own log (the control that Worker traffic is observed) ...
    const canaryRequests = cdp.requests.filter((r) => r.url === 'https://example.com/canary');
    expect(canaryRequests.length, 'the Worker canary was observed').toBeGreaterThanOrEqual(1);
    expect(canaryRequests.every((r) => r.type === 'worker')).toBe(true);
    // Its failure is the Worker-level block, not an unreachable host (the cut does not depend on this machine's network).
    const canaryFailure = cdp.failures.find((f) => f.url === 'https://example.com/canary');
    expect(canaryFailure?.blockedReason, 'blocked by the DevTools URL block, not by an unreachable host').toBe('inspector');
    expect(canaryFailure?.type).toBe('worker');
    // ... and nothing else left the extension origin: page, offscreen document and both Workers.
    // Chrome's own UI targets and the blank tab Playwright opens are not extension contexts.
    const mine = cdp.requests.filter((r) => r.type !== 'browser_ui' && !(r.type === 'page' && !r.targetUrl.startsWith(origin)));
    const outside = mine.filter((r) => r.url !== 'https://example.com/canary' && !r.url.startsWith(origin) && !r.url.startsWith('data:') && !r.url.startsWith('blob:'));
    expect(outside, 'requests outside the extension origin').toEqual([]);
    // The Workers did real, extension-local work (model and runtime files), so "no remote request" is not vacuous.
    expect(mine.filter((r) => r.type === 'worker' && r.url.startsWith(origin)).length).toBeGreaterThan(0);
  } finally {
    cdp.close();
    await context.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
