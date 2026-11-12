import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A local stand-in for linkedin.com's saved-posts page, used only by the e2e build. It binds 127.0.0.1
 * on a random port (the e2e manifest's `http://127.0.0.1/*` host permission matches every port). Like
 * the real page, it fetches `/voyager/api/saved?start=N` on load and again when scrolled near the
 * bottom, and renders each element as a saved-post card (`data-urn`); the dom reader sees only cards.
 * Logged out goes to /login, checkpoint mode to /checkpoint/challenge, empty mode renders the
 * empty-state element. Write endpoints exist as traps.
 */

export const LINKEDIN_COOKIE = 'diggit_fake_li';
export const CARDS_PER_PAGE = 10;
const DEFAULT_TOTAL = 25;

const WRITE_TRAPS = /^\/voyager\/api\/(unsave|react|reshare|messaging)/;
const ALLOWED_PATHS = new Set([
  '/my-items/saved-posts/',
  '/my-items/saved-posts',
  '/voyager/api/saved',
  '/login',
  '/checkpoint/challenge',
  '/favicon.ico',
]);

export interface LoggedRequest {
  method: string;
  path: string;
  cookiePresent: boolean;
}

export interface FakeLinkedIn {
  /** `http://127.0.0.1:<port>` */
  origin: string;
  host: string;
  /** Number of saved posts in the list (default 25). 0 renders the empty state. */
  total: number;
  requests(): LoggedRequest[];
  /** Sets how many saved posts the list holds. */
  setTotal(total: number): void;
  /** The saved-posts page redirects to a checkpoint challenge. */
  checkpoint(on: boolean): void;
  /** Throws on any non-GET request, any write trap, or any path off the allowed set. */
  assertReadOnly(): void;
  close(): Promise<void>;
}

/** Activity ids are snowflakes: the post time sits in the bits above 22. */
function activityId(index: number): string {
  const ms = BigInt(Date.UTC(2026, 5, 1) - index * 3_600_000);
  return String(ms << 22n);
}

function element(index: number) {
  return {
    urn: `urn:li:activity:${activityId(index)}`,
    type: 'activity',
    author: `Fake Author ${index}`,
    text: `Saved fake LinkedIn post number ${index} about topic ${index % 5}`,
  };
}

const PAGE = `<!doctype html>
<html><head><title>Saved posts | LinkedIn</title>
<style>.card{min-height:160px;border-bottom:1px solid #ccc;padding:8px;font:14px sans-serif}</style></head>
<body>
<header class="global-nav"><div class="global-nav__me"><img class="global-nav__me-photo" alt="Fake Member" width="24" height="24"><span class="t-12">Me</span></div></header>
<main id="list"></main>
<script>
(function () {
  var start = 0, busy = false, done = false;
  var list = document.getElementById('list');
  function addCard(el) {
    var card = document.createElement('div');
    card.className = 'card entity-result';
    card.setAttribute('data-urn', el.urn);
    var title = document.createElement('div');
    title.className = 'entity-result__title-text';
    var name = document.createElement('span');
    name.setAttribute('aria-hidden', 'true');
    name.textContent = el.author;
    title.appendChild(name);
    var summary = document.createElement('p');
    summary.className = 'entity-result__content-summary';
    summary.textContent = el.text;
    card.appendChild(title);
    card.appendChild(summary);
    list.appendChild(card);
  }
  function loadMore() {
    if (busy || done) return;
    busy = true;
    fetch('/voyager/api/saved?start=' + start, { credentials: 'include' })
      .then(function (r) { return r.json(); })
      .then(function (body) {
        var els = body.elements || [];
        els.forEach(addCard);
        start += els.length;
        if (els.length === 0 && start === 0) {
          var empty = document.createElement('div');
          empty.className = 'artdeco-empty-state';
          empty.textContent = 'No saved posts yet';
          list.appendChild(empty);
          done = true;
        } else if (els.length < ${CARDS_PER_PAGE}) {
          var end = document.createElement('div');
          end.className = 'scaffold-finite-scroll__end';
          end.textContent = 'End of saved posts';
          list.appendChild(end);
          done = true;
        }
        busy = false;
        fill();
      })
      .catch(function () { busy = false; });
  }
  function fill() {
    if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1000) loadMore();
  }
  window.addEventListener('scroll', fill);
  loadMore();
})();
</script>
</body></html>`;

export async function startFakeLinkedIn(): Promise<FakeLinkedIn> {
  const log: LoggedRequest[] = [];
  let total = DEFAULT_TOTAL;
  let blocked = false;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake.invalid');
    const cookiePresent = (req.headers.cookie ?? '').split(/;\s*/).some((c) => c.startsWith(`${LINKEDIN_COOKIE}=`));
    log.push({ method: req.method ?? '', path: url.pathname, cookiePresent });

    if (WRITE_TRAPS.test(url.pathname)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
      return;
    }

    if (req.method === 'GET' && (url.pathname === '/my-items/saved-posts/' || url.pathname === '/my-items/saved-posts')) {
      if (!cookiePresent) {
        res.writeHead(302, { location: '/login' });
        res.end();
        return;
      }
      if (blocked) {
        res.writeHead(302, { location: '/checkpoint/challenge' });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=UTF-8', 'cache-control': 'no-store' });
      res.end(PAGE);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/login') {
      res.writeHead(200, { 'content-type': 'text/html; charset=UTF-8' });
      res.end('<!doctype html><html><head><title>Log in | LinkedIn</title></head><body>Sign in</body></html>');
      return;
    }

    if (req.method === 'GET' && url.pathname === '/checkpoint/challenge') {
      res.writeHead(200, { 'content-type': 'text/html; charset=UTF-8' });
      res.end('<!doctype html><html><head><title>Security Verification | LinkedIn</title></head><body>Verify</body></html>');
      return;
    }

    if (req.method === 'GET' && url.pathname === '/voyager/api/saved') {
      if (!cookiePresent) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end('{}');
        return;
      }
      const start = Number(url.searchParams.get('start') ?? '0') || 0;
      const elements = [];
      for (let i = start; i < Math.min(total, start + CARDS_PER_PAGE); i += 1) elements.push(element(i + 1));
      res.writeHead(200, { 'content-type': 'application/json; charset=UTF-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ elements, paging: { start, count: CARDS_PER_PAGE, total } }));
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
    get total() {
      return total;
    },
    requests: () => log.map((entry) => ({ ...entry })),
    setTotal: (next) => {
      total = next;
    },
    checkpoint: (on) => {
      blocked = on;
    },
    assertReadOnly: () => {
      for (const entry of log) {
        if (entry.method !== 'GET' && entry.method !== 'HEAD') throw new Error(`Non-GET request: ${entry.method} ${entry.path}`);
        if (WRITE_TRAPS.test(entry.path)) throw new Error(`Write endpoint requested: ${entry.path}`);
        if (!ALLOWED_PATHS.has(entry.path)) throw new Error(`Request off the allowed set: ${entry.path}`);
      }
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
