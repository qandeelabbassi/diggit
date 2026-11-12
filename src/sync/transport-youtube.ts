import { ConnectorError } from '@/connectors/types';
import type {
  YouTubeBrowseContext,
  YouTubeBrowseResult,
  YouTubeFirstPageResult,
  YouTubeListCode,
  YouTubeTransport,
} from '@/connectors/youtube';
import { openSessionTab, releaseSessionTab } from './capture-session';
import { YOUTUBE_PATHS } from './registry';

export { YOUTUBE_PATHS };

/** Shape the injected first-page function hands back (structured-cloneable, parsed objects only). */
interface FirstPageTabResult {
  status: number;
  url: string;
  redirected: boolean;
  retryAfterSec?: number;
  initialData: unknown;
  ytcfg: unknown;
}

/**
 * Runs inside the youtube.com tab (ISOLATED world), so it must be self-contained: no imports, no
 * closure variables. One GET of a list page with the page's own cookies, `redirect: 'manual'` so a bounce
 * to a sign-in or consent page shows up as an opaque redirect (status 0) instead of being followed.
 * Only the two parsed objects leave the page, never the HTML.
 */
async function firstPageInPage(url: string): Promise<FirstPageTabResult> {
  const res = await fetch(url, { method: 'GET', credentials: 'include', cache: 'no-store', redirect: 'manual' });
  if (res.type === 'opaqueredirect' || res.redirected) {
    return { status: 0, url: res.url, redirected: true, initialData: null, ytcfg: null };
  }
  const retry = Number(res.headers.get('retry-after'));
  const out: FirstPageTabResult = {
    status: res.status,
    url: res.url,
    redirected: false,
    initialData: null,
    ytcfg: null,
    ...(res.headers.has('retry-after') && Number.isFinite(retry) ? { retryAfterSec: retry } : {}),
  };
  if (res.status !== 200) return out;
  const html = await res.text();

  /** The balanced `{...}` object that starts at or after `from`, parsed; null when it does not parse. */
  const objectAt = (from: number): unknown => {
    const start = html.indexOf('{', from);
    if (start < 0) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < html.length; i++) {
      const c = html[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') inString = false;
        continue;
      }
      if (c === '"') inString = true;
      else if (c === '{') depth += 1;
      else if (c === '}') {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(html.slice(start, i + 1));
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  };

  const tag = new DOMParser().parseFromString(html, 'text/html').querySelector('script#yt-initial-data');
  let initialData: unknown = null;
  if (tag?.textContent) {
    try {
      initialData = JSON.parse(tag.textContent);
    } catch {
      initialData = null;
    }
  }
  if (initialData === null) {
    const marker = html.search(/ytInitialData["']?\]?\s*=\s*\{/);
    if (marker >= 0) initialData = objectAt(marker);
  }

  // `ytcfg.set({...})` is called more than once; the site merges them, so do the same.
  const config: Record<string, unknown> = {};
  let found = false;
  for (const match of html.matchAll(/ytcfg\.set\(\s*\{/g)) {
    const parsed = objectAt(match.index);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      Object.assign(config, parsed);
      found = true;
    }
  }
  out.initialData = initialData;
  out.ytcfg = found ? config : null;
  return out;
}

/** What the injected browse function hands back (structured-cloneable; never a cookie or a header). */
export interface BrowseTabResult {
  status: number;
  json: unknown;
  redirected?: boolean;
  blocked?: 'no-session-cookie';
  retryAfterSec?: number;
}

/**
 * Whether the continuation request is made. 'off' is the observe-only fallback: if live spike S1 shows YouTube
 * refuses a continuation from the page, 04-11 sets this one constant to 'off' and no POST is ever made.
 */
export const YOUTUBE_CONTINUATION: 'post' | 'off' = 'post';

/** Hex SHA-1 of a string. */
async function sha1Hex(text: string): Promise<string> {
  const hashed = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return [...new Uint8Array(hashed)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The `Authorization` header YouTube's own web client sends with its requests: the scheme, the timestamp and
 * the SHA-1 of "timestamp SAPISID origin". The injected function below carries its own copy of this recipe
 * (it cannot import); a test pins both to the same answer for a fixed timestamp.
 */
export async function sapisidAuthorization(input: { ts: number; sid: string; origin: string }): Promise<string> {
  return `SAPISIDHASH ${input.ts}_${await sha1Hex(`${input.ts} ${input.sid} ${input.origin}`)}`;
}

/**
 * The allow-list: a request is built only for the transport's own origin and one of YOUTUBE_PATHS. Checked
 * before any tab work, so a path that is not on the list never reaches a page.
 */
export function assertAllowedRequest(origin: string, url: string): URL {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    throw new Error('Transport: blocked request');
  }
  if (target.origin !== origin || !YOUTUBE_PATHS.some((path) => path.test(target.pathname))) {
    throw new Error('Transport: blocked request');
  }
  return target;
}

/**
 * Runs inside the youtube.com tab (ISOLATED world), so it must be self-contained: no imports, no closure
 * variables. This is the one POST the extension makes, and it is read-only in effect: YouTube's own
 * continuation endpoint, which returns the next page of a list. The body holds only `context` and
 * `continuation`. The session cookie is read here, hashed here and never leaves the page: the function returns
 * the status and the parsed JSON, nothing else. With no readable session cookie it makes no request at all.
 */
export async function browseInPage(args: { continuation: string; ctx: YouTubeBrowseContext }): Promise<BrowseTabResult> {
  const { continuation, ctx } = args;
  const cookies = document.cookie.split(/;\s*/);
  const read = (name: string) => cookies.find((entry) => entry.startsWith(`${name}=`))?.slice(name.length + 1);
  const sid = read('SAPISID') ?? read('__Secure-3PAPISID');
  if (!sid) return { status: 0, json: null, blocked: 'no-session-cookie' };

  const origin = location.origin;
  const ts = Math.floor(Date.now() / 1000);
  const hashed = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(`${ts} ${sid} ${origin}`));
  const hash = [...new Uint8Array(hashed)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

  const context = ctx.INNERTUBE_CONTEXT ?? { client: { hl: 'en', clientName: 'WEB' } };
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    Authorization: `SAPISIDHASH ${ts}_${hash}`,
    'X-Origin': origin,
    'X-Goog-AuthUser': String(ctx.SESSION_INDEX ?? 0),
    'X-Youtube-Client-Name': String(ctx.INNERTUBE_CONTEXT_CLIENT_NAME ?? 1),
  };
  if (ctx.INNERTUBE_CONTEXT_CLIENT_VERSION) headers['X-Youtube-Client-Version'] = String(ctx.INNERTUBE_CONTEXT_CLIENT_VERSION);
  if (ctx.DELEGATED_SESSION_ID) headers['X-Goog-PageId'] = String(ctx.DELEGATED_SESSION_ID);

  const res = await fetch(`${origin}/youtubei/v1/browse?prettyPrint=false`, {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    redirect: 'manual',
    headers,
    body: JSON.stringify({ context, continuation }),
  });
  if (res.type === 'opaqueredirect' || res.redirected) return { status: 0, json: null, redirected: true };
  const json: unknown = await res.json().catch(() => null);
  const retry = Number(res.headers.get('retry-after'));
  return {
    status: res.status,
    json,
    ...(res.headers.get('retry-after') !== null && Number.isFinite(retry) ? { retryAfterSec: retry } : {}),
  };
}

export interface YouTubeTabTransportOptions {
  /** The origin the tab lives on (`https://www.youtube.com`, or the fake server in e2e builds). */
  origin: string;
  /** 'post' makes the continuation request; 'off' makes none. Defaults to YOUTUBE_CONTINUATION. */
  continuation?: 'post' | 'off';
  /** Called when the tab goes away mid-slice, so the runtime can end the slice quietly. */
  abortSlice?: () => void;
}

export interface YouTubeTabTransport extends YouTubeTransport {
  /** Closes the tab this transport opened. Safe to call twice and when nothing was opened. */
  dispose(): Promise<void>;
}

/** Continuation tokens are a few hundred characters; anything far past that is not a token. */
const MAX_TOKEN_CHARS = 16_000;
const LOAD_TIMEOUT_MS = 30_000;
const LOAD_POLL_MS = 100;

/** The lightest page on the origin: a plain text file, so the tab costs YouTube no app load. */
const TAB_PATH = '/robots.txt';

const abortError = () => new DOMException('The YouTube tab was closed', 'AbortError');

/**
 * The YouTube transport: every request is made by a page the user's own YouTube login lives in. A
 * Diggit-opened inactive tab on the origin runs self-contained functions through `scripting.executeScript`
 * (ISOLATED world), so the cookies and the page origin are YouTube's own. It is the third and last module in
 * the extension that calls the network.
 *
 * Read-only by construction: the list page is a GET, and the path allow-list is checked before any tab work.
 */
export function createYouTubeTabTransport(options: YouTubeTabTransportOptions): YouTubeTabTransport {
  const { origin } = options;
  let tabId: number | undefined;

  const continuation = options.continuation ?? YOUTUBE_CONTINUATION;

  async function tabAlive(id: number) {
    return browser.tabs.get(id).then(
      (tab) => tab,
      () => undefined,
    );
  }

  /** The tab is gone: the user closed it. The slice ends quietly through the runtime's own abort path. */
  function lost(): never {
    tabId = undefined;
    options.abortSlice?.();
    throw abortError();
  }

  /** The open, loaded tab on the origin. A tab that was sent elsewhere (a sign-in or consent page) is a login wall. */
  async function ensureTab(signal: AbortSignal): Promise<number> {
    signal.throwIfAborted();
    if (tabId !== undefined && !(await tabAlive(tabId))) lost();
    if (tabId === undefined) {
      try {
        tabId = (await openSessionTab('youtube', { url: `${origin}${TAB_PATH}`, origin })).tabId;
      } catch (error) {
        if (error instanceof ConnectorError) throw error;
        throw new ConnectorError('network', `tab-open-failed: ${String(error)}`);
      }
    }
    const started = Date.now();
    for (;;) {
      signal.throwIfAborted();
      const tab = await tabAlive(tabId);
      if (!tab) lost();
      const url = tab.url ?? tab.pendingUrl ?? '';
      if (tab.status === 'complete') {
        if (!url.startsWith(origin)) {
          const host = (() => {
            try {
              return new URL(url).hostname;
            } catch {
              return '';
            }
          })();
          throw new ConnectorError('auth_required', host.startsWith('consent.') ? 'youtube-consent' : 'youtube-redirect');
        }
        return tabId;
      }
      if (Date.now() - started >= LOAD_TIMEOUT_MS) throw new ConnectorError('network', 'tab-load-timeout');
      await new Promise((resolve) => setTimeout(resolve, LOAD_POLL_MS));
    }
  }

  async function inPage<A extends unknown[], R>(id: number, func: (...args: A) => Promise<R>, args: A): Promise<R> {
    try {
      const injected = await browser.scripting.executeScript({ target: { tabId: id }, world: 'ISOLATED', func, args });
      const result = injected[0]?.result;
      if (result === undefined || result === null) throw new Error('no-result');
      return result as R;
    } catch (error) {
      if (!(await tabAlive(id))) lost();
      throw new ConnectorError('network', `tab-script-failed: ${String(error)}`);
    }
  }

  return {
    async firstPage(list: YouTubeListCode, signal: AbortSignal): Promise<YouTubeFirstPageResult> {
      const target = assertAllowedRequest(origin, `${origin}/playlist?list=${list}&hl=en`);
      const id = await ensureTab(signal);
      const result = await inPage(id, firstPageInPage, [target.href]);
      signal.throwIfAborted();
      return {
        status: result.status,
        initialData: result.initialData,
        ytcfg: result.ytcfg,
        redirected: result.redirected,
        url: result.url,
        ...(result.retryAfterSec !== undefined ? { retryAfterSec: result.retryAfterSec } : {}),
      };
    },

    async browse(token: string, ctx: YouTubeBrowseContext, signal: AbortSignal): Promise<YouTubeBrowseResult> {
      // Observe-only fallback: no tab work and no request at all.
      if (continuation === 'off') return { status: 0, json: null, blocked: 'disabled' };
      assertAllowedRequest(origin, `${origin}/youtubei/v1/browse`);
      if (typeof token !== 'string' || token === '' || token.length > MAX_TOKEN_CHARS) {
        throw new ConnectorError('schema_changed', 'YouTube continuation token is not usable');
      }
      const id = await ensureTab(signal);
      const result = await inPage(id, browseInPage, [{ continuation: token, ctx }]);
      signal.throwIfAborted();
      return {
        status: result.status,
        json: result.json,
        ...(result.redirected ? { redirected: true } : {}),
        ...(result.blocked ? { blocked: result.blocked } : {}),
        ...(result.retryAfterSec !== undefined ? { retryAfterSec: result.retryAfterSec } : {}),
      };
    },

    async dispose() {
      const id = tabId;
      tabId = undefined;
      if (id !== undefined) await releaseSessionTab('youtube', id);
    },
  };
}
