import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BrowserContext, FrameLocator, Page, Worker } from '@playwright/test';

/**
 * Shared by every Phase 6 palette spec. Generic on purpose: a spec adds its own pages to `startFakeHost` and never
 * edits this file. The host is a 127.0.0.1 server on a random port (the e2e manifest's host permissions match every
 * port, which is also what lets the e2e build inject the palette without a real shortcut press).
 */

export interface HostPageSpec {
  body: string | Buffer;
  /** Content-Type header; defaults to `text/html; charset=utf-8`. */
  type?: string;
  headers?: Record<string, string>;
}

export interface FakeHost {
  origin: string;
  /** The full URL of a path served by this host. */
  url(path: string): string;
  close(): Promise<void>;
}

/**
 * Serves the given pages by path, and always `/host-logger.js`: a script that pushes every `keydown` key that reaches
 * `window` in the capture phase into `window.__hostKeys`, the way a hostile page would watch the user type.
 */
export async function startFakeHost(pages: Record<string, HostPageSpec>): Promise<FakeHost> {
  const sockets = new Set<import('node:net').Socket>();
  const server = http.createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (path === '/host-logger.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      res.end(HOST_LOGGER);
      return;
    }
    const page = pages[path];
    if (!page) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': page.type ?? 'text/html; charset=utf-8', ...page.headers });
    res.end(page.body);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    url: (path) => `${origin}${path}`,
    close: () =>
      new Promise<void>((resolve) => {
        // Keep-alive sockets must not hold the server open.
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

const HOST_LOGGER = `window.__hostKeys = [];
window.addEventListener('keydown', function (event) { window.__hostKeys.push(event.key); }, true);
`;

/** An HTML document that loads the key logger; `head` is extra markup for the head. */
export function hostPage(body: string, head = ''): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Host page</title>${head}<script src="/host-logger.js"></script></head><body>${body}</body></html>`;
}

type Hooks = { diggitTestHooks: { paletteCommand(tabId?: number): Promise<'opened' | 'closed' | 'fallback'> } };

/** Presses the shortcut the way the service worker hears it (keyboard commands cannot be simulated). */
export function paletteCommand(sw: Worker, tabId?: number): Promise<'opened' | 'closed' | 'fallback'> {
  return sw.evaluate((id) => (globalThis as unknown as Hooks).diggitTestHooks.paletteCommand(id), tabId);
}

/** The id of the tab showing exactly `url`. Throws when none does. */
export async function tabIdFor(sw: Worker, url: string): Promise<number> {
  const id = await sw.evaluate(async (target) => {
    const api = (globalThis as unknown as { chrome: { tabs: { query(q: object): Promise<{ id?: number; url?: string }[]> } } }).chrome;
    const tabs = await api.tabs.query({});
    return tabs.find((tab) => tab.url === target)?.id;
  }, url);
  if (id === undefined) throw new Error(`No tab is showing ${url}`);
  return id;
}

/** The palette frame on a host page. */
export function paletteFrame(page: Page): FrameLocator {
  return page.frameLocator('iframe[title="Diggit search"]');
}

/** Every key the host page saw in a capture-phase keydown listener on window. */
export function hostKeys(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __hostKeys?: string[] }).__hostKeys ?? []);
}

const decoders = new WeakMap<BrowserContext, Page>();

/**
 * The [r, g, b] of one pixel of a screenshot. The PNG is decoded inside a reused about:blank page with
 * createImageBitmap and an OffscreenCanvas: no new dependency and no private Playwright module.
 */
export async function pixelAt(
  context: BrowserContext,
  png: Buffer,
  x: number,
  y: number,
): Promise<[number, number, number]> {
  let decoder = decoders.get(context);
  if (!decoder || decoder.isClosed()) {
    decoder = await context.newPage();
    await decoder.goto('about:blank');
    decoders.set(context, decoder);
  }
  return decoder.evaluate(
    async ([base64, px, py]) => {
      const bytes = Uint8Array.from(atob(base64 as string), (char) => char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(px as number, py as number, 1, 1);
      return [data[0]!, data[1]!, data[2]!] as [number, number, number];
    },
    [png.toString('base64'), x, y] as const,
  );
}
