import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A local stand-in for Reddit's logged-in JSON endpoints, used only by the e2e build. It binds
 * 127.0.0.1 on a random port; the e2e manifest's `http://127.0.0.1/*` host permission matches
 * every port, so the port needs no manifest entry. Write endpoints exist as traps: a request to
 * one would mutate the saved list, and `assertReadOnly` fails the spec if any request got there.
 */

export const FAKE_ACCOUNT = 'diggit_tester';
export const SESSION_COOKIE = 'reddit_session';

// '/' and '/favicon.ico' are what a tab opened on the origin requests by itself (tab-fetch specs).
const ALLOWED_PATHS = new Set(['/', '/favicon.ico','/api/me.json', `/user/${FAKE_ACCOUNT}/saved.json`]);
const WRITE_TRAPS = new Set(['/api/unsave', '/api/save', '/api/vote']);
const PAGE_SIZE = 100;

export interface SavedChild {
  kind: 't3' | 't1';
  data: Record<string, unknown>;
}

export interface LoggedRequest {
  method: string;
  path: string;
  cookiePresent: boolean;
  origin: string | undefined;
  secFetchSite: string | undefined;
}

/** Small seeded PRNG so every run serves the same list. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Eight random letters: two such words are, in practice, more than one edit apart. */
function randomWord(next: () => number): string {
  let word = '';
  for (let i = 0; i < 8; i++) word += String.fromCharCode(97 + Math.floor(next() * 26));
  return word;
}

function buildSaved(count: number): { children: SavedChild[]; words: Map<string, string> } {
  const next = mulberry32(20261101);
  const children: SavedChild[] = [];
  const words = new Map<string, string>();
  const base = 1_700_000_000;
  for (let i = 0; i < count; i++) {
    const id = i.toString(36).padStart(5, '0');
    const created = base - i * 600;
    if (i % 3 === 2) {
      const word = randomWord(next);
      const name = `t1_${id}`;
      words.set(name, word);
      children.push({
        kind: 't1',
        data: {
          name,
          body: `Saved comment number ${i} mentioning ${word} as a reminder.`,
          link_title: `Thread about topic ${i % 17}`,
          subreddit: `sub${i % 7}`,
          author: `commenter${i % 11}`,
          created_utc: created,
          permalink: `/r/sub${i % 7}/comments/${id}/thread/${id}x/`,
          over_18: false,
        },
      });
    } else {
      children.push({
        kind: 't3',
        data: {
          name: `t3_${id}`,
          title: `Saved post number ${i}`,
          selftext: i % 2 === 0 ? `Body text of saved post ${i}.` : '',
          subreddit: `sub${i % 7}`,
          author: `poster${i % 13}`,
          created_utc: created,
          permalink: `/r/sub${i % 7}/comments/${id}/post/`,
          over_18: false,
        },
      });
    }
  }
  return { children, words };
}

export interface FakeReddit {
  /** `http://127.0.0.1:<port>`: the value to hand the service worker as the Reddit origin. */
  origin: string;
  host: string;
  requests(): LoggedRequest[];
  /** A deep copy of the saved list. */
  saved(): SavedChild[];
  /** Comment fullname to the unique word in its body. */
  uniqueWords(): Map<string, string>;
  /**
   * Failure switches. Each takes effect once `afterSaved` saved.json requests have been served
   * (default 0: immediately), so a spec can let exactly N pages through first.
   */
  logout(afterSaved?: number): void;
  rateLimit(seconds: number, afterSaved?: number): void;
  schemaChange(afterSaved?: number): void;
  restore(): void;
  /** Removes these fullnames from the saved list (the user unsaved them on Reddit). */
  drop(names: string[]): void;
  /** Prepends `n` new saves, newest first, each with a unique word in its body. Returns their names. */
  add(n: number): string[];
  /** Throws on any non-GET request, any path off the two allowed ones, or a changed saved list. */
  assertReadOnly(snapshot: SavedChild[]): void;
  close(): Promise<void>;
}

export async function startFakeReddit({ count = 250 }: { count?: number } = {}): Promise<FakeReddit> {
  const { children, words } = buildSaved(count);
  let added = 0;
  const log: LoggedRequest[] = [];
  type Fault = { kind: 'logout' } | { kind: 'rateLimit'; seconds: number } | { kind: 'schemaChange' };
  let fault: { fault: Fault; afterSaved: number } | null = null;
  let savedServed = 0;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake.invalid');
    const cookiePresent = (req.headers.cookie ?? '').split(/;\s*/).some((c) => c.startsWith(`${SESSION_COOKIE}=`));
    const header = (name: string) => {
      const value = req.headers[name];
      return Array.isArray(value) ? value[0] : value;
    };
    log.push({
      method: req.method ?? '',
      path: url.pathname,
      cookiePresent,
      origin: header('origin'),
      secFetchSite: header('sec-fetch-site'),
    });

    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=UTF-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };

    // Write traps: each would change the saved list, so touching one is a test failure.
    if (WRITE_TRAPS.has(url.pathname)) {
      children.pop();
      json(200, {});
      return;
    }

    // Injected failures apply to the two API endpoints only, after the configured number of pages.
    const isApi = url.pathname === '/api/me.json' || url.pathname === `/user/${FAKE_ACCOUNT}/saved.json`;
    if (req.method === 'GET' && isApi && fault && savedServed >= fault.afterSaved) {
      const active = fault.fault;
      if (active.kind === 'logout') {
        res.writeHead(403, { 'content-type': 'text/html; charset=UTF-8' });
        res.end('<html><body>Forbidden</body></html>');
      } else if (active.kind === 'rateLimit') {
        res.writeHead(429, { 'content-type': 'application/json; charset=UTF-8', 'retry-after': String(active.seconds) });
        res.end(JSON.stringify({ message: 'Too Many Requests', error: 429 }));
      } else {
        json(200, { kind: 'Listing', data: { items: [], cursor: null } });
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === `/user/${FAKE_ACCOUNT}/saved.json`) savedServed += 1;

    // A plain page a tab can be opened on, so the tab-fetch transport has an origin to run in.
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=UTF-8' });
      res.end('<!doctype html><html><head><title>Fake Reddit</title></head><body>fake reddit</body></html>');
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/me.json') {
      if (!cookiePresent) {
        res.writeHead(403, { 'content-type': 'text/html; charset=UTF-8' });
        res.end('<html><body>Forbidden</body></html>');
        return;
      }
      json(200, { kind: 't2', data: { name: FAKE_ACCOUNT } });
      return;
    }

    if (req.method === 'GET' && url.pathname === `/user/${FAKE_ACCOUNT}/saved.json`) {
      if (!cookiePresent) {
        res.writeHead(403, { 'content-type': 'text/html; charset=UTF-8' });
        res.end('<html><body>Forbidden</body></html>');
        return;
      }
      const after = url.searchParams.get('after');
      const limit = Math.min(Number(url.searchParams.get('limit') ?? PAGE_SIZE) || PAGE_SIZE, PAGE_SIZE);
      const start = after ? children.findIndex((c) => c.data.name === after) + 1 : 0;
      const slice = children.slice(start, start + limit);
      const last = slice.at(-1);
      const more = start + slice.length < children.length;
      json(200, {
        kind: 'Listing',
        data: {
          after: more && last ? (last.data.name as string) : null,
          before: null,
          dist: slice.length,
          children: slice,
        },
      });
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
    requests: () => log.map((entry) => ({ ...entry })),
    saved: () => structuredClone(children),
    logout: (afterSaved = 0) => {
      fault = { fault: { kind: 'logout' }, afterSaved };
    },
    rateLimit: (seconds, afterSaved = 0) => {
      fault = { fault: { kind: 'rateLimit', seconds }, afterSaved };
    },
    schemaChange: (afterSaved = 0) => {
      fault = { fault: { kind: 'schemaChange' }, afterSaved };
    },
    restore: () => {
      fault = null;
    },
    drop: (names) => {
      const gone = new Set(names);
      for (let i = children.length - 1; i >= 0; i--) {
        if (gone.has(children[i]!.data.name as string)) children.splice(i, 1);
      }
    },
    add: (n) => {
      const names: string[] = [];
      const fresh: SavedChild[] = [];
      for (let i = 0; i < n; i++) {
        added += 1;
        const id = `n${added.toString(36).padStart(4, '0')}`;
        const name = `t1_${id}`;
        const word = `fresh${'abcdefghij'[added % 10]}${'qrstuvwxyz'[(added * 3) % 10]}${id}`;
        words.set(name, word);
        names.push(name);
        fresh.push({
          kind: 't1',
          data: {
            name,
            body: `Brand new saved comment ${added} mentioning ${word} just now.`,
            link_title: `Fresh thread ${added}`,
            subreddit: 'subnew',
            author: 'newcommenter',
            created_utc: 1_700_100_000 + added,
            permalink: `/r/subnew/comments/${id}/thread/${id}x/`,
            over_18: false,
          },
        });
      }
      // Newest first: the last one added sits at the very top.
      children.unshift(...fresh.reverse());
      return names;
    },
    uniqueWords: () => new Map(words),
    assertReadOnly(snapshot) {
      for (const entry of log) {
        if (entry.method !== 'GET') throw new Error(`Non-GET request: ${entry.method} ${entry.path}`);
        if (!ALLOWED_PATHS.has(entry.path)) throw new Error(`Request off the allowed paths: ${entry.path}`);
      }
      if (JSON.stringify(children) !== JSON.stringify(snapshot)) {
        throw new Error('The saved list changed during the spec');
      }
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
