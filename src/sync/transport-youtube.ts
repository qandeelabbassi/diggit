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

/** SKELETON (RED): replaced in the next commit. */
export async function sapisidAuthorization(_input: { ts: number; sid: string; origin: string }): Promise<string> {
  return '';
}

/** SKELETON (RED): replaced in the next commit. */
export function assertAllowedRequest(_origin: string, url: string): URL {
  return new URL(url);
}

/** SKELETON (RED): replaced in the next commit. */
export async function browseInPage(_args: { continuation: string; ctx: YouTubeBrowseContext }): Promise<BrowseTabResult> {
  return { status: 0, json: null };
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

  function guard(url: string): URL {
    const target = new URL(url);
    if (target.origin !== origin || !YOUTUBE_PATHS.some((path) => path.test(target.pathname))) {
      throw new Error('Transport: blocked request');
    }
    return target;
  }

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
      const target = guard(`${origin}/playlist?list=${list}&hl=en`);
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

    // The continuation request arrives in the next step of this plan; until then no request is made.
    browse(): Promise<YouTubeBrowseResult> {
      return Promise.resolve({ status: 0, json: null, blocked: 'disabled' });
    },

    async dispose() {
      const id = tabId;
      tabId = undefined;
      if (id !== undefined) await releaseSessionTab('youtube', id);
    },
  };
}
