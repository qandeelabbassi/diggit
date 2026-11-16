import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A local stand-in for linkedin.com's saved-posts page, used only by the e2e build. It binds 127.0.0.1
 * on a random port (the e2e manifest's `http://127.0.0.1/*` host permission matches every port). Like
 * the real page (spike S3), it fetches `/voyager/api/saved?start=N` once on load and then only when the
 * "Show more results" button under the list is clicked: scrolling loads nothing. Each element renders as
 * a saved-post card (`data-urn`); the dom reader sees only cards. At the end of the list there is no button
 * and no end-marker element. Each card carries two decoy buttons ("...see more", "Unsave") wired to write
 * traps, so a click on anything but the load-more button fails `assertReadOnly`. Logged out goes to /login,
 * checkpoint mode to /checkpoint/challenge, empty mode renders the empty-state element.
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
  /** The `start` offset of a saved-posts request. */
  start?: number;
}

export interface FakeLinkedIn {
  /** `http://127.0.0.1:<port>` */
  origin: string;
  host: string;
  /** Number of saved posts in the list (default 25). 0 renders the empty state. */
  total: number;
  requests(): LoggedRequest[];
  /** Sets how many saved posts the list holds (and forgets posts added on top). */
  setTotal(total: number): void;
  /** After this many "Show more results" loads, clicks load nothing and the button stays. */
  stallAfter(loads: number): void;
  /** How long the server takes to answer a "Show more results" load (the button is hidden meanwhile). */
  setLoadDelayMs(ms: number): void;
  /** Saves `count` newer posts: they join the top of the list and `total` grows by `count`. */
  addNewOnTop(count: number): void;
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

/** Posts saved after the original list sit above it: index 0, -1, -2 ... are newer than index 1. */
function element(index: number) {
  const label = index >= 1 ? String(index) : `n${1 - index}`;
  return {
    urn: `urn:li:activity:${activityId(index)}`,
    type: 'activity',
    author: `Fake Author ${label}`,
    text: `Saved fake LinkedIn post number ${label} about topic ${Math.abs(index) % 5}`,
  };
}

const PAGE = `<!doctype html>
<html><head><title>Saved posts | LinkedIn</title>
<style>.card{min-height:160px;border-bottom:1px solid #ccc;padding:8px;font:14px sans-serif}.card button{margin-right:8px}</style></head>
<body>
<header class="global-nav"><div class="global-nav__me"><img class="global-nav__me-photo" alt="Fake Member" width="24" height="24"><span class="t-12">Me</span></div></header>
<main id="list"></main>
<div id="more-slot"></div>
<script>
(function () {
  var loaded = 0, busy = false, button = null;
  var list = document.getElementById('list');
  var slot = document.getElementById('more-slot');
  function decoy(label, path) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', function () { fetch(path, { method: 'POST', credentials: 'include' }); });
    return b;
  }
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
    card.appendChild(decoy('…see more', '/voyager/api/react'));
    card.appendChild(decoy('Unsave', '/voyager/api/unsave'));
    list.appendChild(card);
  }
  function showButton() {
    if (button) return;
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'scaffold-finite-scroll__load-button artdeco-button';
    button.textContent = 'Show more results';
    button.addEventListener('click', onMore);
    slot.appendChild(button);
  }
  function onMore() {
    if (busy) return;
    busy = true;
    button.remove();
    button = null;
    load();
  }
  function load() {
    fetch('/voyager/api/saved?start=' + loaded, { credentials: 'include' })
      .then(function (r) { return r.json(); })
      .then(function (body) {
        var els = body.elements || [];
        var total = body.paging && typeof body.paging.total === 'number' ? body.paging.total : 0;
        els.forEach(addCard);
        loaded += els.length;
        if (loaded === 0 && total === 0) {
          var empty = document.createElement('div');
          empty.className = 'artdeco-empty-state';
          empty.textContent = 'No saved posts yet';
          list.appendChild(empty);
        } else if (loaded < total) {
          showButton();
        }
        busy = false;
      })
      .catch(function () { busy = false; });
  }
  load();
})();
</script>
</body></html>`;

export async function startFakeLinkedIn(): Promise<FakeLinkedIn> {
  const log: LoggedRequest[] = [];
  let total = DEFAULT_TOTAL;
  let added = 0;
  let blocked = false;
  let stallAfterLoads = Number.POSITIVE_INFINITY;
  let loadsServed = 0;
  let loadDelayMs = 300;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake.invalid');
    const cookiePresent = (req.headers.cookie ?? '').split(/;\s*/).some((c) => c.startsWith(`${LINKEDIN_COOKIE}=`));
    const startParam = url.pathname === '/voyager/api/saved' ? Number(url.searchParams.get('start') ?? '0') || 0 : undefined;
    log.push({ method: req.method ?? '', path: url.pathname, cookiePresent, ...(startParam !== undefined ? { start: startParam } : {}) });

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
      const start = startParam ?? 0;
      // The first load comes with the page; every later one is a "Show more results" click.
      const isMore = start > 0;
      const stalled = isMore && loadsServed >= stallAfterLoads;
      if (isMore && !stalled) loadsServed += 1;
      const elements = [];
      if (!stalled) {
        // Position p holds a post saved after the original list while p < added (index 0, -1, ...); the rest keep their numbers.
        for (let i = start; i < Math.min(total, start + CARDS_PER_PAGE); i += 1) elements.push(element(i - added + 1));
      }
      const body = JSON.stringify({ elements, paging: { start, count: CARDS_PER_PAGE, total } });
      const respond = () => {
        res.writeHead(200, { 'content-type': 'application/json; charset=UTF-8', 'cache-control': 'no-store' });
        res.end(body);
      };
      if (isMore && loadDelayMs > 0) setTimeout(respond, loadDelayMs);
      else respond();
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
      added = 0;
    },
    stallAfter: (loads) => {
      stallAfterLoads = loads;
    },
    setLoadDelayMs: (ms) => {
      loadDelayMs = ms;
    },
    addNewOnTop: (count) => {
      added += count;
      total += count;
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
