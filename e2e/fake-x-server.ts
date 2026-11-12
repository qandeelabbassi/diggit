import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A local stand-in for x.com's bookmarks page, used only by the e2e build. It binds 127.0.0.1 on a
 * random port (the e2e manifest's `http://127.0.0.1/*` host permission matches every port). The page
 * makes its OWN XHR to `/i/api/graphql/<id>/Bookmarks` on load and again when scrolled near the
 * bottom, like the real page; the capture hook observes those. Write endpoints exist as traps.
 */

export const X_COOKIE = 'diggit_fake_x';
export const TWEETS_PER_PAGE = 20;
const TOTAL_PAGES = 5;

const WRITE_TRAPS = /^\/i\/api\/graphql\/[^/]+\/(DeleteBookmark|CreateBookmark|DeleteTweet|CreateTweet|FavoriteTweet)$/;
const READ_BOOKMARKS = /^\/i\/api\/graphql\/[^/]+\/Bookmarks$/;
const OTHER_READ = /^\/i\/api\/graphql\/[^/]+\/BookmarkFolders$/;
const ALLOWED_PATHS = new Set(['/i/bookmarks', '/i/flow/login', '/favicon.ico']);

export interface LoggedRequest {
  method: string;
  path: string;
  cookiePresent: boolean;
}

export interface FakeX {
  /** `http://127.0.0.1:<port>` */
  origin: string;
  host: string;
  requests(): LoggedRequest[];
  /** The page loads but issues no Bookmarks request (a renamed operation): it asks for BookmarkFolders instead. */
  noBookmarksRequest(on: boolean): void;
  /** Throws on any non-GET request, any write trap, or any path off the allowed set. */
  assertReadOnly(): void;
  close(): Promise<void>;
}

function tweetEntry(index: number) {
  const id = `170000000000000${String(index).padStart(4, '0')}`;
  return {
    entryId: `tweet-${id}`,
    sortIndex: String(1_000_000 - index),
    content: {
      entryType: 'TimelineTimelineItem',
      itemContent: {
        itemType: 'TimelineTweet',
        tweet_results: {
          result: {
            __typename: 'Tweet',
            rest_id: id,
            core: { user_results: { result: { core: { screen_name: `author${index % 7}` } } } },
            legacy: { full_text: `Saved fake tweet number ${index} about topic ${index % 9}`, created_at: 'Wed Nov 11 10:00:00 +0000 2026' },
          },
        },
      },
    },
  };
}

function bookmarksPage(pageIndex: number) {
  const start = pageIndex * TWEETS_PER_PAGE;
  const entries: unknown[] = Array.from({ length: TWEETS_PER_PAGE }, (_, i) => tweetEntry(start + i));
  if (pageIndex + 1 < TOTAL_PAGES) {
    entries.push({
      entryId: `cursor-bottom-${pageIndex + 1}`,
      content: { entryType: 'TimelineTimelineCursor', cursorType: 'Bottom', value: `cursor-${pageIndex + 1}` },
    });
  }
  return {
    data: { bookmark_timeline_v2: { timeline: { instructions: [{ type: 'TimelineAddEntries', entries }] } } },
  };
}

/** The page script: its own XHR on load and when scrolled within two viewports of the bottom. */
const PAGE = `<!doctype html>
<html><head><title>Fake X bookmarks</title><style>body{margin:0}.t{height:40px;border-bottom:1px solid #ccc;font:14px sans-serif}</style></head>
<body><div id="list"></div>
<script>
(function () {
  var opId = 'q' + Math.random().toString(36).slice(2, 10);
  var cursor = null;
  var loading = false;
  var done = false;
  var noBookmarks = location.search.indexOf('mode=nobookmarks') !== -1;
  function load() {
    if (loading || done) return;
    loading = true;
    var xhr = new XMLHttpRequest();
    var variables = encodeURIComponent(JSON.stringify({ count: 20, cursor: cursor }));
    var op = noBookmarks ? 'BookmarkFolders' : 'Bookmarks';
    xhr.open('GET', '/i/api/graphql/' + opId + '/' + op + '?variables=' + variables);
    xhr.addEventListener('load', function () {
      loading = false;
      if (noBookmarks) { done = true; return; }
      try {
        var body = JSON.parse(xhr.responseText);
        var entries = body.data.bookmark_timeline_v2.timeline.instructions[0].entries;
        var list = document.getElementById('list');
        cursor = null;
        entries.forEach(function (entry) {
          if (entry.content.entryType === 'TimelineTimelineCursor') { cursor = entry.content.value; return; }
          var row = document.createElement('div');
          row.className = 't';
          row.textContent = entry.entryId;
          list.appendChild(row);
        });
        if (cursor === null) done = true;
      } catch (e) { done = true; }
    });
    xhr.send();
  }
  window.addEventListener('scroll', function () {
    if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 2 * window.innerHeight) load();
  });
  load();
})();
</script></body></html>`;

export async function startFakeX(): Promise<FakeX> {
  const log: LoggedRequest[] = [];
  let noBookmarks = false;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake.invalid');
    const cookiePresent = (req.headers.cookie ?? '').split(/;\s*/).some((c) => c.startsWith(`${X_COOKIE}=`));
    log.push({ method: req.method ?? '', path: url.pathname, cookiePresent });

    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=UTF-8', 'cache-control': 'no-store', ...headers });
      res.end(JSON.stringify(body));
    };

    if (WRITE_TRAPS.test(url.pathname)) {
      json(200, {});
      return;
    }

    if (req.method === 'GET' && url.pathname === '/i/bookmarks') {
      if (!cookiePresent) {
        res.writeHead(302, { location: '/i/flow/login' });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=UTF-8', 'cache-control': 'no-store' });
      res.end(noBookmarks ? PAGE.replace("location.search.indexOf('mode=nobookmarks') !== -1", 'true') : PAGE);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/i/flow/login') {
      res.writeHead(200, { 'content-type': 'text/html; charset=UTF-8' });
      res.end('<!doctype html><html><head><title>Log in to X</title></head><body>Sign in</body></html>');
      return;
    }

    if (req.method === 'GET' && (READ_BOOKMARKS.test(url.pathname) || OTHER_READ.test(url.pathname))) {
      if (!cookiePresent) {
        json(401, { errors: [{ code: 32, message: 'Could not authenticate you' }] });
        return;
      }
      if (OTHER_READ.test(url.pathname)) {
        json(200, { data: { bookmark_collections_slice: { items: [] } } });
        return;
      }
      const cursor = (() => {
        try {
          return (JSON.parse(url.searchParams.get('variables') ?? '{}') as { cursor?: string | null }).cursor ?? null;
        } catch {
          return null;
        }
      })();
      const match = cursor === null ? null : /^cursor-(\d+)$/.exec(cursor);
      const pageIndex = match ? Number(match[1]) : 0;
      json(200, bookmarksPage(pageIndex), { 'x-rate-limit-reset': String(Math.floor(Date.now() / 1000) + 900) });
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
    noBookmarksRequest: (on) => {
      noBookmarks = on;
    },
    assertReadOnly: () => {
      for (const entry of log) {
        if (entry.method !== 'GET') throw new Error(`Non-GET request reached the fake X server: ${entry.method} ${entry.path}`);
        if (WRITE_TRAPS.test(entry.path)) throw new Error(`Write endpoint reached the fake X server: ${entry.path}`);
        const known = ALLOWED_PATHS.has(entry.path) || READ_BOOKMARKS.test(entry.path) || OTHER_READ.test(entry.path);
        if (!known) throw new Error(`Unexpected path reached the fake X server: ${entry.path}`);
      }
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
