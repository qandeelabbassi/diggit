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
const DEFAULT_PAGES = 5;

const WRITE_TRAPS = /^\/i\/api\/graphql\/[^/]+\/(DeleteBookmark|CreateBookmark|DeleteTweet|CreateTweet|FavoriteTweet)$/;
const READ_BOOKMARKS = /^\/i\/api\/graphql\/[^/]+\/Bookmarks$/;
const OTHER_READ = /^\/i\/api\/graphql\/[^/]+\/BookmarkFolders$/;
const ALLOWED_PATHS = new Set(['/i/bookmarks', '/i/history/bookmarks', '/i/flow/login', '/favicon.ico']);

export interface LoggedRequest {
  method: string;
  path: string;
  cookiePresent: boolean;
  /** When the request reached the server (epoch ms), so a spec can measure the gaps between page requests. */
  at: number;
}

export interface FakeXLayout {
  /** Pages of `perPage` tweets each (default 5, the last without a bottom cursor). */
  pages: number;
  /** Tweets per page (default TWEETS_PER_PAGE). */
  perPage: number;
  /** True: every page carries a bottom cursor and one more, empty, page proves the end of the list. */
  emptyTail: boolean;
}

export interface FakeX {
  /** `http://127.0.0.1:<port>` */
  origin: string;
  host: string;
  requests(): LoggedRequest[];
  /** The page loads but issues no Bookmarks request (a renamed operation): it asks for BookmarkFolders instead. */
  noBookmarksRequest(on: boolean): void;
  /** Changes how many pages the list has and whether an empty page closes it. */
  setLayout(layout: Partial<FakeXLayout>): void;
  /** Adds this many brand-new tweets on top of the list, above everything already there (saved since the last run). */
  addNewOnTop(count: number): void;
  /** Leaves Bookmarks requests for this page index (0-based) and later unanswered until `release()`. */
  holdFrom(pageIndex: number): void;
  /** Stops holding: later Bookmarks requests are answered, and the held ones are answered now. */
  release(): void;
  /** While on, /i/bookmarks answers 302 to /i/history/bookmarks (X's History page, Bookmarks tab), which serves the same list. */
  historyRedirect(on: boolean): void;
  /** The page script stops requesting after this many pages and never shows an end of list (null: keeps paging). */
  stopPagingAfter(pages: number | null): void;
  /** Which account element the page renders (default 'profile-link', handle @diggit_fake); 'none' renders neither. */
  accountNav(mode: FakeXAccountNav): void;
  /** Bookmarks responses answer 429 with an x-rate-limit-reset header 15 minutes ahead. */
  rateLimit(on: boolean): void;
  /** Throws on any non-GET request, any write trap, or any path off the allowed set. */
  assertReadOnly(): void;
  close(): Promise<void>;
}

function tweetEntry(index: number, text?: string) {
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
            legacy: { full_text: text ?? `Saved fake tweet number ${index} about topic ${index % 9}`, created_at: 'Wed Nov 11 10:00:00 +0000 2026' },
          },
        },
      },
    },
  };
}

/** The one ordered list: tweets added on top come first (newest first), then the base tweets. */
function orderedIndexes(layout: FakeXLayout, fresh: number): number[] {
  const base = Array.from({ length: layout.pages * layout.perPage }, (_, i) => i);
  const added = Array.from({ length: fresh }, (_, k) => 1000 + fresh - 1 - k);
  return [...added, ...base];
}

function bookmarksPage(pageIndex: number, layout: FakeXLayout, fresh: number) {
  const all = orderedIndexes(layout, fresh);
  const pagesTotal = Math.ceil(all.length / layout.perPage);
  const slice = all.slice(pageIndex * layout.perPage, (pageIndex + 1) * layout.perPage);
  const entries: unknown[] = slice.map((index) =>
    index >= 1000 ? tweetEntry(index, `Brand new fake tweet ${index - 999} about freshly saved topic`) : tweetEntry(index),
  );
  const more = layout.emptyTail ? pageIndex < pagesTotal : pageIndex + 1 < pagesTotal;
  if (more) {
    entries.push({
      entryId: `cursor-bottom-${pageIndex + 1}`,
      content: { entryType: 'TimelineTimelineCursor', cursorType: 'Bottom', value: `cursor-${pageIndex + 1}` },
    });
  }
  return {
    data: { bookmark_timeline_v2: { timeline: { instructions: [{ type: 'TimelineAddEntries', entries }] } } },
  };
}

/**
 * The page script: its own XHR on load and when scrolled within two viewports of the bottom. Each tweet is a
 * 400px cellInnerDiv row wrapping an article, so one viewport step can never reach the load threshold: only
 * scrolling the last row into view does, as on the real page.
 */
const PAGE = `<!doctype html>
<html><head><title>Fake X bookmarks</title><style>body{margin:0}.t{min-height:400px;border-bottom:1px solid #ccc;font:14px sans-serif}</style></head>
<body><!--ACCOUNT_NAV--><div id="list"></div>
<script>
(function () {
  var opId = 'q' + Math.random().toString(36).slice(2, 10);
  var cursor = null;
  var loading = false;
  var done = false;
  var noBookmarks = location.search.indexOf('mode=nobookmarks') !== -1;
  var stopAfter = null;
  var pagesLoaded = 0;
  function nearBottom() {
    return window.innerHeight + window.scrollY >= document.body.scrollHeight - 2 * window.innerHeight;
  }
  function load() {
    if (loading || done) return;
    if (stopAfter !== null && pagesLoaded >= stopAfter) return;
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
          var cell = document.createElement('div');
          cell.className = 't';
          cell.setAttribute('data-testid', 'cellInnerDiv');
          var article = document.createElement('article');
          article.setAttribute('data-testid', 'tweet');
          article.textContent = entry.entryId;
          cell.appendChild(article);
          list.appendChild(cell);
        });
        pagesLoaded += 1;
        if (cursor === null) done = true;
        else if (nearBottom()) load();
      } catch (e) { done = true; }
    });
    xhr.send();
  }
  window.addEventListener('scroll', function () {
    if (nearBottom()) load();
  });
  load();
})();
</script></body></html>`;

/** Which account element the fake page renders: the real side nav has a switcher and a profile link. */
export type FakeXAccountNav = 'profile-link' | 'switcher' | 'none';

const ACCOUNT_NAV_HTML: Record<FakeXAccountNav, string> = {
  'profile-link': '<a data-testid="AppTabBar_Profile_Link" href="/diggit_fake">Profile</a>',
  switcher: '<div data-testid="SideNav_AccountSwitcher_Button">fake account @diggit_fake</div>',
  none: '',
};

export async function startFakeX(): Promise<FakeX> {
  const log: LoggedRequest[] = [];
  let noBookmarks = false;
  let limited = false;
  let redirectToHistory = false;
  let stopAfter: number | null = null;
  let accountNav: FakeXAccountNav = 'profile-link';
  let newOnTop = 0;
  let holdFromPage: number | null = null;
  const held: Array<() => void> = [];
  const layout: FakeXLayout = { pages: DEFAULT_PAGES, perPage: TWEETS_PER_PAGE, emptyTail: false };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake.invalid');
    const cookiePresent = (req.headers.cookie ?? '').split(/;\s*/).some((c) => c.startsWith(`${X_COOKIE}=`));
    log.push({ method: req.method ?? '', path: url.pathname, cookiePresent, at: Date.now() });

    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=UTF-8', 'cache-control': 'no-store', ...headers });
      res.end(JSON.stringify(body));
    };

    if (WRITE_TRAPS.test(url.pathname)) {
      json(200, {});
      return;
    }

    if (req.method === 'GET' && (url.pathname === '/i/bookmarks' || url.pathname === '/i/history/bookmarks')) {
      if (!cookiePresent) {
        res.writeHead(302, { location: '/i/flow/login' });
        res.end();
        return;
      }
      if (redirectToHistory && url.pathname === '/i/bookmarks') {
        res.writeHead(302, { location: '/i/history/bookmarks' });
        res.end();
        return;
      }
      let html = (noBookmarks ? PAGE.replace("location.search.indexOf('mode=nobookmarks') !== -1", 'true') : PAGE).replace(
        '<!--ACCOUNT_NAV-->',
        ACCOUNT_NAV_HTML[accountNav],
      );
      if (stopAfter !== null) html = html.replace('var stopAfter = null;', `var stopAfter = ${stopAfter};`);
      res.writeHead(200, { 'content-type': 'text/html; charset=UTF-8', 'cache-control': 'no-store' });
      res.end(html);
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
      if (limited && READ_BOOKMARKS.test(url.pathname)) {
        json(429, { errors: [{ code: 88, message: 'Rate limit exceeded' }] }, { 'x-rate-limit-reset': String(Math.floor(Date.now() / 1000) + 900) });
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
      const answer = () => {
        // The page may be gone by the time a held request is answered (its window was closed).
        if (res.destroyed || res.writableEnded) return;
        json(200, bookmarksPage(pageIndex, layout, newOnTop), { 'x-rate-limit-reset': String(Math.floor(Date.now() / 1000) + 900) });
      };
      if (holdFromPage !== null && pageIndex >= holdFromPage) {
        held.push(answer);
        return;
      }
      answer();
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
    setLayout: (next) => {
      Object.assign(layout, next);
    },
    addNewOnTop: (count) => {
      newOnTop += count;
    },
    holdFrom: (pageIndex) => {
      holdFromPage = pageIndex;
    },
    release: () => {
      holdFromPage = null;
      for (const answer of held.splice(0)) answer();
    },
    rateLimit: (on) => {
      limited = on;
    },
    historyRedirect: (on) => {
      redirectToHistory = on;
    },
    stopPagingAfter: (pages) => {
      stopAfter = pages;
    },
    accountNav: (mode) => {
      accountNav = mode;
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
