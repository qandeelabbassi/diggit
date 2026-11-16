import {
  ConnectorError,
  type CapturedResponse,
  type CaptureSession,
  type Connector,
  type NormalizedItem,
  type Page,
} from '@/connectors/types';
import { classifyCaptured } from './classify';
import { normalizeTweetResult } from './normalize';
import { AddEntries, Entry, Envelope, ItemContent } from './schema';

/** What the row shows when the page gave no readable handle. Fixed, so the row never alternates. */
const FALLBACK_ACCOUNT = 'X account';
const HANDLE_READ = /^@?([A-Za-z0-9_]{1,15})$/;
const CURSOR = /^(\d+):(\d+):([0-9a-z-]{1,16})$/;
/** Stands in for the bottom-cursor hash when a page has none; never compared for an unchanged end. */
const NO_CURSOR_HASH = '-';
/** Entry kinds that are neither tweets nor cursors (who-to-follow modules and the like). */
const IGNORED_ENTRY_KINDS = /^Timeline(?!TimelineItem$)[A-Za-z]+$/;

/** Share of failed entries above which the whole page is `schema_changed`. */
const MAX_FAILED_SHARE = 0.2;

/** X error codes that mean the session is not logged in (carried in a 200 body). */
const AUTH_ERROR_CODES = new Set([32, 89, 215]);

export interface XConnectorOptions {
  /** Observes the Bookmarks responses the x.com page makes for itself; the connector never requests. */
  session: CaptureSession;
  /** Epoch milliseconds; injected so a 429 reset time is testable. */
  clock?: () => number;
}

/**
 * Runs inside the x.com page (ISOLATED world) as an account extractor, so it must stay
 * self-contained: no imports, no closure variables. It reads the side-nav account switcher text
 * and returns the first @handle in it. When the switcher shows none, it falls back to the first path
 * segment of the side-nav profile link (/handle), rejecting X's reserved routes and anything that is
 * not 1-15 characters of [A-Za-z0-9_]. It returns null when neither gives a handle. It creates no
 * nodes and sets no attributes.
 */
export function xAccountExtract(): string | null {
  const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
  const match = /@([A-Za-z0-9_]{1,15})/.exec(switcher?.textContent ?? '');
  if (match) return `@${match[1]}`;
  const link = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
  const href = link?.getAttribute('href') ?? '';
  const segment = /^(?:https?:\/\/[^/]+)?\/([^/?#]+)/.exec(href.trim())?.[1] ?? '';
  const reserved = ['home', 'explore', 'notifications', 'messages', 'i', 'settings', 'search', 'compose', 'bookmarks', 'history'];
  if (!/^[A-Za-z0-9_]{1,15}$/.test(segment) || reserved.includes(segment.toLowerCase())) return null;
  return `@${segment}`;
}

/**
 * Runs inside the x.com page (ISOLATED world) as the capture session's advance step, so it must stay
 * self-contained: no imports, no closure variables. It scrolls the last loaded post into view so X's own
 * page asks for its next page; Diggit only observes that response through the capture hook. It only
 * scrolls: it makes no request, creates no node and sets no attribute.
 */
export function xScrollLastIntoView(): void {
  const cells = document.querySelectorAll('[data-testid="cellInnerDiv"]');
  const tweets = document.querySelectorAll('article[data-testid="tweet"]');
  const last = cells.length > 0 ? cells[cells.length - 1] : tweets.length > 0 ? tweets[tweets.length - 1] : null;
  if (last) {
    last.scrollIntoView({ block: 'end' });
    return;
  }
  const root = document.scrollingElement;
  if (root) root.scrollTop = root.scrollHeight;
}

/** FNV-1a, base 36: a short stable fingerprint of the bottom cursor value. */
function hashCursor(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

interface ParsedPage {
  items: NormalizedItem[];
  childCount: number;
  skipped: number;
  invalid: number;
  bottomHash: string;
}

/** A 200 body that is an auth error instead of data: `{errors: [{code: 32, ...}]}`. */
function isAuthErrorBody(json: unknown): boolean {
  if (typeof json !== 'object' || json === null) return false;
  const body = json as { data?: unknown; errors?: unknown };
  if (body.data !== undefined && body.data !== null) return false;
  if (!Array.isArray(body.errors)) return false;
  return body.errors.some(
    (error: unknown) =>
      typeof error === 'object' &&
      error !== null &&
      typeof (error as { code?: unknown }).code === 'number' &&
      AUTH_ERROR_CODES.has((error as { code: number }).code),
  );
}

function parsePage(json: unknown): ParsedPage {
  const envelope = Envelope.safeParse(json);
  if (!envelope.success) {
    throw new ConnectorError('schema_changed', 'X Bookmarks envelope has an unexpected shape');
  }
  const items: NormalizedItem[] = [];
  const seen = new Set<string>();
  let childCount = 0;
  let skipped = 0;
  let invalid = 0;
  let bottomHash = NO_CURSOR_HASH;

  const fail = (): void => {
    childCount += 1;
    skipped += 1;
    invalid += 1;
  };

  for (const instruction of envelope.data.data.bookmark_timeline_v2.timeline.instructions) {
    const add = AddEntries.safeParse(instruction);
    if (!add.success) continue;
    for (const raw of add.data.entries) {
      const entry = Entry.safeParse(raw);
      // An entry with no readable kind could be a tweet: never let it pass as "nothing here",
      // or a renamed field would look like an empty list.
      if (!entry.success) {
        fail();
        continue;
      }
      const { content } = entry.data;
      const kind = content.entryType ?? content.__typename;
      if (kind === 'TimelineTimelineCursor') {
        if (content.cursorType === 'Bottom' && content.value) bottomHash = hashCursor(content.value);
        continue;
      }
      if (kind === undefined) {
        fail();
        continue;
      }
      if (kind !== 'TimelineTimelineItem') {
        if (IGNORED_ENTRY_KINDS.test(kind)) continue;
        fail();
        continue;
      }
      const slot = ItemContent.safeParse(content.itemContent);
      if (!slot.success) {
        fail();
        continue;
      }
      if (slot.data.tweet_results === undefined) {
        // A non-tweet item (a prompt or a topic) is not a bookmark; one with no type is suspect.
        if (slot.data.itemType !== undefined && slot.data.itemType !== 'TimelineTweet') continue;
        fail();
        continue;
      }
      childCount += 1;
      const result = normalizeTweetResult(slot.data.tweet_results.result);
      if (!result.ok) {
        skipped += 1;
        if (result.reason === 'invalid') invalid += 1;
        continue;
      }
      if (seen.has(result.item.id)) {
        skipped += 1;
        continue;
      }
      seen.add(result.item.id);
      items.push(result.item);
    }
  }
  return { items, childCount, skipped, invalid, bottomHash };
}

export function createXConnector(options: XConnectorOptions): Connector {
  const { session } = options;
  const clock = options.clock ?? (() => Date.now());
  let opened: Promise<{ epoch: number; account?: string | null }> | null = null;

  /** One open per connector; a failed open is forgotten so the next call can try again. */
  function ensureOpen(signal: AbortSignal): Promise<{ epoch: number; account?: string | null }> {
    if (opened === null) {
      opened = session.open(signal).catch((error: unknown) => {
        opened = null;
        throw error;
      });
    }
    return opened;
  }

  async function account(signal: AbortSignal): Promise<{ name: string }> {
    const { account: read } = await ensureOpen(signal);
    const match = typeof read === 'string' ? HANDLE_READ.exec(read.trim()) : null;
    return { name: match ? `@${match[1]}` : FALLBACK_ACCOUNT };
  }

  async function getPage(cursor: string | null, signal: AbortSignal): Promise<Page> {
    const { epoch } = await ensureOpen(signal);
    const decoded = cursor === null ? null : CURSOR.exec(cursor);
    // A cursor from another epoch means the capture tab is gone: start again from the top.
    const sameEpoch = decoded !== null && Number(decoded[1]) === epoch;
    const afterSeq = sameEpoch ? Number(decoded[2]) : 0;
    const previousHash = sameEpoch ? decoded[3] : undefined;

    const result = await session.next(afterSeq, signal);
    // The first-response tier has nothing more this run. Never an end of list.
    if ('drained' in result) return { items: [], next: null, childCount: 0, skipped: 0, drained: true };
    if ('stalled' in result) {
      // Nothing matched at all is a renamed or missing Bookmarks request: a format change, so it
      // counts toward the 3-strike pause.
      if (result.captured === 0) {
        throw new ConnectorError('schema_changed', 'X capture-no-response: no Bookmarks response was captured');
      }
      // X stopped loading more after at least one batch: not an error and never the end of the list. A
      // partial page keeps what was read, records why, and the engine counts no failure.
      return { items: [], next: null, childCount: 0, skipped: 0, partial: { lists: [], reason: 'stalled' } };
    }

    const response: CapturedResponse = result.response;
    const verdict = classifyCaptured({ status: response.status, rateReset: response.rateReset }, clock());
    if (verdict.kind !== 'ok') {
      throw new ConnectorError(verdict.kind, `X responded with status ${response.status}`, {
        status: response.status,
        retryAfterSec: verdict.retryAfterSec,
      });
    }

    let json: unknown;
    try {
      json = JSON.parse(response.text) as unknown;
    } catch {
      throw new ConnectorError('schema_changed', 'X returned a Bookmarks body that is not valid JSON', {
        status: response.status,
      });
    }
    if (isAuthErrorBody(json)) {
      throw new ConnectorError('auth_required', 'X reports no logged-in account', { status: response.status });
    }

    const parsed = parsePage(json);
    // One odd entry must not brick sync, but a page where entries mostly fail to parse is a
    // format change, not noise (SYNC-05). A page where nothing at all parsed is never "0 new items".
    if (parsed.invalid > 0 && parsed.invalid / parsed.childCount > MAX_FAILED_SHARE) {
      throw new ConnectorError('schema_changed', 'Too many X entries failed to parse');
    }
    if (parsed.childCount > 0 && parsed.items.length === 0 && parsed.invalid > 0) {
      throw new ConnectorError('schema_changed', 'No X entry on the page could be read');
    }

    // The end of the list is proven by content only: a page with no tweet entries (this is also
    // the zero-bookmarks user), or a bottom cursor that did not move.
    const unchanged = parsed.bottomHash !== NO_CURSOR_HASH && parsed.bottomHash === previousHash;
    const exhausted = parsed.childCount === 0 || unchanged;
    return {
      items: parsed.items,
      next: exhausted ? null : `${epoch}:${response.seq}:${parsed.bottomHash}`,
      childCount: parsed.childCount,
      skipped: parsed.skipped,
      ...(exhausted ? { exhausted: true } : {}),
    };
  }

  return { platform: 'x', account, getPage };
}
