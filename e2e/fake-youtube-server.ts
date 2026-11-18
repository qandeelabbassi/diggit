import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

/**
 * A local stand-in for youtube.com's Watch Later and Liked list pages, used only by the e2e build. It
 * binds 127.0.0.1 on a random port (the e2e manifest's `http://127.0.0.1/*` host permission matches every
 * port). It serves the synthetic fixtures in tests/fixtures/youtube as list pages embedding `ytcfg` and
 * `ytInitialData`, plus the one continuation endpoint. Write endpoints exist as traps: a request to one
 * would change the user's lists, and `assertReadOnly` fails the spec if any request got there.
 */

export const YT_COOKIE = 'diggit_fake_yt';
/** The value of the fake SAPISID cookie; the server recomputes the SAPISIDHASH from it. */
export const FAKE_SAPISID = 'fake-sapisid-value';

const FIXTURES = path.resolve(import.meta.dirname, '..', 'tests', 'fixtures', 'youtube');

const WRITE_TRAPS =
  /^\/youtubei\/v1\/(like\/|playlist\/|browse\/edit_playlist|subscription\/|comment\/|playlist_edit\/)/;
const GET_PATHS = new Set(['/robots.txt', '/playlist', '/favicon.ico', '/signin']);
const BROWSE_PATH = '/youtubei/v1/browse';

/**
 * How the continuation answers. `accept` serves the next page; `reject` answers 401 with a JSON error;
 * `httponly` serves the same pages but sets the SAPISID cookie HttpOnly, so the page cannot read it and
 * Diggit must make no POST at all.
 */
export type ContinuationMode = 'accept' | 'reject' | 'httponly';

export interface LoggedRequest {
  method: string;
  path: string;
  cookiePresent: boolean;
  /** For a POST: the top-level keys of the JSON body, in order. */
  bodyKeys?: string[];
  /** For a POST: the start of the Authorization header (the scheme only, never the hash). */
  authScheme?: string;
}

export interface FakeYouTube {
  /** `http://127.0.0.1:<port>` */
  origin: string;
  host: string;
  requests(): LoggedRequest[];
  /** Sets how the continuation answers from now on. */
  continuation(mode: ContinuationMode): void;
  /** Saves `count` brand-new videos on top of Watch Later (newest first); returns their titles, each with a unique word. */
  addNewOnTop(count: number): string[];
  /** Throws on any request off the read paths, any POST off the browse endpoint, or any write trap. */
  assertReadOnly(): void;
  close(): Promise<void>;
}

function readFixture(name: string): { initialData: unknown; ytcfg: Record<string, unknown> } {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8')) as { initialData: unknown; ytcfg: Record<string, unknown> };
}

/** Removes every `continuationItemRenderer` entry from a parsed page, so the list ends there. */
function withoutContinuation<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((entry) => !(typeof entry === 'object' && entry !== null && 'continuationItemRenderer' in entry))
      .map((entry) => withoutContinuation(entry)) as T;
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, withoutContinuation(entry)])) as T;
  }
  return value;
}

/** One distinct word per added video, so a spec can find exactly that video. */
const UNIQUE_WORDS = ['quokka', 'pangolin', 'axolotl', 'narwhal', 'capybara', 'okapi'];

const sha1 = (text: string) => createHash('sha1').update(text).digest('hex');

export async function startFakeYouTube(): Promise<FakeYouTube> {
  const wl = readFixture('wl-first.json');
  const ll = readFixture('ll-first.json');
  const wlPage2 = withoutContinuation(JSON.parse(fs.readFileSync(path.join(FIXTURES, 'continuation.json'), 'utf8')) as unknown);
  // Watch Later has two pages; Liked has one, so its token is dropped from the served page.
  const llOnePage = withoutContinuation(ll.initialData);

  const log: LoggedRequest[] = [];
  let mode: ContinuationMode = 'accept';
  /** Videos saved to Watch Later since the server started, newest first. */
  const added: { videoId: string; title: string }[] = [];

  /** Watch Later's first page with the added videos on top: each is a clone of the first fixture video. */
  const wlWithAdded = (): unknown => {
    const data = JSON.parse(JSON.stringify(wl.initialData)) as unknown;
    const find = (value: unknown): unknown[] | undefined => {
      if (Array.isArray(value)) {
        if (value.some((entry) => typeof entry === 'object' && entry !== null && 'playlistVideoRenderer' in entry)) return value;
        for (const entry of value) {
          const found = find(entry);
          if (found) return found;
        }
      } else if (typeof value === 'object' && value !== null) {
        for (const entry of Object.values(value)) {
          const found = find(entry);
          if (found) return found;
        }
      }
      return undefined;
    };
    const contents = find(data);
    const template = contents?.find((entry) => typeof entry === 'object' && entry !== null && 'playlistVideoRenderer' in entry) as
      | { playlistVideoRenderer: Record<string, unknown> }
      | undefined;
    if (!contents || !template) throw new Error('fake youtube: no playlistVideoRenderer in the Watch Later fixture');
    const clones = added.map(({ videoId, title }) => ({
      playlistVideoRenderer: { ...template.playlistVideoRenderer, videoId, title: { runs: [{ text: title }] } },
    }));
    contents.unshift(...clones);
    return data;
  };

  const listPage = (list: string, asTag: boolean): string => {
    const source = list === 'LL' ? ll : wl;
    const data = JSON.stringify(list === 'LL' ? llOnePage : added.length > 0 ? wlWithAdded() : source.initialData);
    const { INNERTUBE_CONTEXT, ...rest } = source.ytcfg;
    // The site calls ytcfg.set more than once and merges the results; so does the extension.
    const config =
      `<script>ytcfg.set(${JSON.stringify(rest)});</script>` +
      `<script>window.ytcfg.set({"INNERTUBE_CONTEXT":${JSON.stringify(INNERTUBE_CONTEXT)}});</script>`;
    const initial = asTag
      ? `<script id="yt-initial-data" type="application/json">${data}</script>`
      : `<script nonce="x">var ytInitialData = ${data};</script>`;
    return `<!doctype html><html><head><title>Fake YouTube ${list}</title></head><body>fake youtube${config}${initial}</body></html>`;
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake.invalid');
    const cookies = (req.headers.cookie ?? '').split(/;\s*/);
    const cookiePresent = cookies.some((c) => c.startsWith(`${YT_COOKIE}=`));
    const sapisid = cookies.find((c) => c.startsWith('SAPISID='))?.slice('SAPISID='.length);
    const header = (name: string) => {
      const value = req.headers[name];
      return Array.isArray(value) ? value[0] : value;
    };
    const entry: LoggedRequest = { method: req.method ?? '', path: url.pathname, cookiePresent };
    log.push(entry);

    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=UTF-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };

    // Write traps: each would change the user's lists, so touching one is a test failure.
    if (WRITE_TRAPS.test(url.pathname)) {
      json(200, {});
      return;
    }

    if (req.method === 'GET' && url.pathname === '/robots.txt') {
      // The page a Diggit tab sits on. It also hands out the SAPISID cookie the page's own scripts read.
      const flags = mode === 'httponly' ? '; HttpOnly' : '';
      res.writeHead(200, {
        'content-type': 'text/plain; charset=UTF-8',
        'cache-control': 'no-store',
        'set-cookie': `SAPISID=${FAKE_SAPISID}; Path=/${flags}`,
      });
      res.end('User-agent: *\nDisallow: /fake\n');
      return;
    }

    if (req.method === 'GET' && url.pathname === '/signin') {
      res.writeHead(200, { 'content-type': 'text/html; charset=UTF-8' });
      res.end('<!doctype html><html><body>sign in</body></html>');
      return;
    }

    if (req.method === 'GET' && url.pathname === '/playlist') {
      if (!cookiePresent) {
        res.writeHead(302, { location: '/signin' });
        res.end();
        return;
      }
      const list = url.searchParams.get('list');
      if (list !== 'WL' && list !== 'LL') {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=UTF-8', 'cache-control': 'no-store' });
      // One list uses the JSON script tag, the other the assignment, so both extraction routes run.
      res.end(listPage(list, list === 'LL'));
      return;
    }

    if (req.method === 'POST' && url.pathname === BROWSE_PATH) {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        let body: Record<string, unknown>;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        } catch {
          body = {};
        }
        entry.bodyKeys = Object.keys(body);
        const auth = header('authorization') ?? '';
        entry.authScheme = auth.split(' ')[0];
        if (!cookiePresent || mode === 'reject') {
          json(401, { error: { code: 401, message: 'Request is missing required authentication credential.' } });
          return;
        }
        // Recompute the SAPISIDHASH the way the site's own client does and require it to match.
        const match = /^SAPISIDHASH (\d+)_([0-9a-f]{40})$/.exec(auth);
        const xOrigin = header('x-origin') ?? '';
        if (!match || sapisid !== FAKE_SAPISID || sha1(`${match[1]} ${sapisid} ${xOrigin}`) !== match[2]) {
          json(403, { error: { code: 403, message: 'The caller does not have permission' } });
          return;
        }
        if (body.continuation === 'WL_TOKEN_PAGE_2') {
          json(200, wlPage2);
          return;
        }
        json(400, { error: { code: 400, message: 'Request contains an invalid argument.' } });
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  return {
    origin: `http://127.0.0.1:${port}`,
    host: '127.0.0.1',
    requests: () => log.map((entry) => ({ ...entry, ...(entry.bodyKeys ? { bodyKeys: [...entry.bodyKeys] } : {}) })),
    continuation: (next) => {
      mode = next;
    },
    addNewOnTop: (count) => {
      const titles: string[] = [];
      for (let i = 0; i < count; i += 1) {
        const n = added.length + 1;
        const title = `Fresh isolation video ${UNIQUE_WORDS[(n - 1) % UNIQUE_WORDS.length]} about sourdough`;
        added.unshift({ videoId: `SynNew${String(n).padStart(5, '0')}`, title });
        titles.push(title);
      }
      return titles;
    },
    assertReadOnly() {
      for (const entry of log) {
        if (WRITE_TRAPS.test(entry.path)) throw new Error(`Write request: ${entry.method} ${entry.path}`);
        if (entry.method === 'POST') {
          if (entry.path !== BROWSE_PATH) throw new Error(`POST off the browse endpoint: ${entry.path}`);
          const keys = [...(entry.bodyKeys ?? [])].sort().join(',');
          if (keys !== 'context,continuation') throw new Error(`Browse body has keys ${keys}`);
          continue;
        }
        if (entry.method !== 'GET') throw new Error(`Non-GET request: ${entry.method} ${entry.path}`);
        if (!GET_PATHS.has(entry.path)) throw new Error(`Request off the allowed paths: ${entry.path}`);
      }
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
