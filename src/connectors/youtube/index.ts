import {
  ConnectorError,
  type Connector,
  type NormalizedItem,
  type Page,
} from '@/connectors/types';
import { classifyBrowse, classifyFirstPage } from './classify';
import { normalizeEntry, type ListTag } from './normalize';
import {
  buildBrowseContext,
  Cursor,
  findContinuationToken,
  findEntries,
  findKeys,
  findText,
  isBrowseEnvelope,
  isFirstPageEnvelope,
  type YouTubeBrowseContext,
} from './schema';

export type { YouTubeBrowseContext } from './schema';

export type YouTubeListCode = 'WL' | 'LL';

export interface YouTubeFirstPageResult {
  status: number;
  initialData: unknown;
  ytcfg: unknown;
  redirected?: boolean;
  /** Where the request ended up, when the transport knows; used to recognise the consent page. */
  url?: string;
  retryAfterSec?: number;
}

export interface YouTubeBrowseResult {
  status: number;
  json: unknown;
  redirected?: boolean;
  /** No request was made: the page holds no session cookie, or continuation is switched off. */
  blocked?: 'no-session-cookie' | 'disabled';
  retryAfterSec?: number;
}

/**
 * Everything the connector needs from YouTube, injected. `firstPage` reads a list's page data;
 * `browse` is the one continuation request. Both are read-only and live in the transport, never here.
 */
export interface YouTubeTransport {
  firstPage(list: YouTubeListCode, signal: AbortSignal): Promise<YouTubeFirstPageResult>;
  browse(continuation: string, ctx: YouTubeBrowseContext, signal: AbortSignal): Promise<YouTubeBrowseResult>;
}

export interface YouTubeConnectorOptions {
  /** Kept for symmetry with the other connectors; the transport owns the origin. */
  origin: string;
  transport: YouTubeTransport;
  /** Injectable clock for the first-seen date; defaults to `Date.now`. */
  now?: () => number;
  /** Pause between the two lists' requests within one page, in ms; defaults to 400. */
  pauseMs?: number;
}

/** Shown when the page does not name the owner; the same string every time, so the account never alternates. */
const FALLBACK_ACCOUNT = 'YouTube account';
/** A readable account name: 1-100 characters, none of them a control or format character. */
const ACCOUNT_NAME_READ = /^[^\p{Cc}\p{Cf}]{1,100}$/u;

/** Share of failed entries above which the whole page is `schema_changed`. */
const MAX_FAILED_SHARE = 0.2;

const DEFAULT_PAUSE_MS = 400;

interface ListSpec {
  key: 'wl' | 'll';
  code: YouTubeListCode;
  tag: ListTag;
}
/** Watch Later first, so a shared video lists `watch_later` before `liked`. */
const LISTS: readonly ListSpec[] = [
  { key: 'wl', code: 'WL', tag: 'watch_later' },
  { key: 'll', code: 'LL', tag: 'liked' },
];

type ListState = string | null;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

function readCursor(cursor: string | null): { wl: ListState; ll: ListState; ctx: YouTubeBrowseContext | undefined } {
  if (cursor === null) return { wl: null, ll: null, ctx: undefined };
  try {
    const parsed = Cursor.safeParse(JSON.parse(cursor));
    if (parsed.success) return { wl: parsed.data.wl, ll: parsed.data.ll, ctx: parsed.data.ctx };
  } catch {
    // fall through: a cursor this connector did not write is no cursor
  }
  return { wl: null, ll: null, ctx: undefined };
}

interface ParsedPage {
  items: NormalizedItem[];
  childCount: number;
  skipped: number;
  token: string | null;
}

export function createYouTubeConnector(options: YouTubeConnectorOptions): Connector {
  const { transport } = options;
  const now = options.now ?? Date.now;
  const pauseMs = options.pauseMs ?? DEFAULT_PAUSE_MS;
  let accountName: string | null = null;
  /** The Watch Later first page `account()` read, handed to the next `getPage` instead of fetching it twice. */
  let heldFirst: { list: YouTubeListCode; result: YouTubeFirstPageResult } | null = null;

  async function loadFirst(list: YouTubeListCode, signal: AbortSignal): Promise<YouTubeFirstPageResult> {
    if (heldFirst?.list === list) {
      const { result } = heldFirst;
      heldFirst = null;
      return result;
    }
    return readFirst(list, signal);
  }

  async function readFirst(list: YouTubeListCode, signal: AbortSignal): Promise<YouTubeFirstPageResult> {
    const result = await transport.firstPage(list, signal);
    const verdict = classifyFirstPage(result);
    if (verdict.kind !== 'ok') {
      throw new ConnectorError(verdict.kind, verdict.message ?? `YouTube responded with status ${result.status}`, {
        status: result.status,
        retryAfterSec: verdict.retryAfterSec,
      });
    }
    if (!isFirstPageEnvelope(result.initialData)) {
      throw new ConnectorError('schema_changed', `YouTube ${list} page data has an unexpected shape`);
    }
    return result;
  }

  async function account(signal: AbortSignal): Promise<{ name: string }> {
    if (accountName === null) {
      const result = await readFirst('WL', signal);
      heldFirst = { list: 'WL', result };
      const { header, sidebar } = result.initialData as { header?: unknown; sidebar?: unknown };
      // The header's owner text wins. Without it, the playlist sidebar names the owner, the signed-in user.
      let name = findText(header, 'ownerText');
      if (name === '') {
        for (const { value } of findKeys(sidebar, ['videoOwnerRenderer'])) {
          name = findText(value, 'title');
          if (name !== '') break;
        }
      }
      accountName = ACCOUNT_NAME_READ.test(name) ? name : FALLBACK_ACCOUNT;
    }
    return { name: accountName };
  }

  /** Normalise every entry on a page, enforcing the SYNC-05 thresholds for this one list page. */
  function parsePage(root: unknown, tag: ListTag): ParsedPage {
    const entries = findEntries(root);
    const items: NormalizedItem[] = [];
    let skipped = 0;
    let invalid = 0;
    let placeholders = 0;
    for (const entry of entries) {
      const result = normalizeEntry(entry.key, entry.value, tag, now());
      if (result.ok) {
        items.push(result.item);
        continue;
      }
      skipped += 1;
      if (result.reason === 'invalid') invalid += 1;
      if (result.reason === 'placeholder') placeholders += 1;
    }
    // One odd entry must not brick sync, but a page where known renderers mostly fail to parse is a
    // format change, not noise.
    if (invalid > 0 && invalid / entries.length > MAX_FAILED_SHARE) {
      throw new ConnectorError('schema_changed', 'Too many YouTube entries failed to parse');
    }
    // A non-empty page with nothing usable is a format change, never "0 new items". A page of only
    // private or deleted videos is a legitimate placeholder page and does not count.
    if (entries.length > 0 && items.length === 0 && placeholders < entries.length) {
      throw new ConnectorError('schema_changed', 'No YouTube entry on the page could be read');
    }
    return { items, childCount: entries.length, skipped, token: findContinuationToken(root) };
  }

  async function getPage(cursor: string | null, signal: AbortSignal): Promise<Page> {
    const state = readCursor(cursor);
    const next: Record<'wl' | 'll', ListState> = { wl: state.wl, ll: state.ll };
    let ctx = state.ctx;
    const merged = new Map<string, NormalizedItem>();
    let childCount = 0;
    let skipped = 0;
    let requested = false;

    for (const list of LISTS) {
      const current = next[list.key];
      if (current === 'done' || current === 'blocked') continue;
      if (requested) await pause(pauseMs, signal);
      requested = true;

      let parsed: ParsedPage;
      if (current === null) {
        const first = await loadFirst(list.code, signal);
        ctx ??= buildBrowseContext(first.ytcfg);
        parsed = parsePage(first.initialData, list.tag);
        next[list.key] = parsed.token ?? 'done';
      } else {
        const res = await transport.browse(current, ctx ?? {}, signal);
        const verdict = classifyBrowse(res);
        if (verdict.kind === 'refused') {
          // Neither an end nor an error: keep what was already read, stop this list for this run.
          next[list.key] = 'blocked';
          continue;
        }
        if (verdict.kind !== 'ok') {
          throw new ConnectorError(verdict.kind, `YouTube responded with status ${res.status}`, {
            status: res.status,
            retryAfterSec: verdict.retryAfterSec,
          });
        }
        if (!isBrowseEnvelope(res.json)) {
          throw new ConnectorError('schema_changed', 'YouTube continuation response has an unexpected shape');
        }
        parsed = parsePage(res.json, list.tag);
        // A missing or repeated token ends the list.
        next[list.key] = parsed.token !== null && parsed.token !== current ? parsed.token : 'done';
      }

      childCount += parsed.childCount;
      skipped += parsed.skipped;
      for (const item of parsed.items) {
        const known = merged.get(item.id);
        if (known === undefined) {
          merged.set(item.id, item);
          continue;
        }
        known.lists = [...new Set([...(known.lists ?? []), ...(item.lists ?? [])])];
        // The same video can be dated in one list and not the other: keep the posted date.
        if (known.dateKind === 'saved' && item.dateKind === 'posted') {
          known.dateKind = 'posted';
          known.sortDate = item.sortDate;
        }
      }
    }

    const items = [...merged.values()];
    const hasToken = LISTS.some((list) => {
      const value = next[list.key];
      return value !== null && value !== 'done' && value !== 'blocked';
    });
    if (hasToken) {
      return { items, next: JSON.stringify({ wl: next.wl, ll: next.ll, ctx }), childCount, skipped };
    }
    const blocked = LISTS.filter((list) => next[list.key] === 'blocked').map((list) => list.tag);
    return {
      items,
      next: null,
      childCount,
      skipped,
      ...(blocked.length > 0 ? { partial: { lists: blocked } } : {}),
    };
  }

  return { platform: 'youtube', account, getPage };
}
