import {
  ConnectorError,
  type CapturedResponse,
  type CaptureSession,
  type Connector,
  type NormalizedItem,
  type Page,
} from '@/connectors/types';
import { classifyCaptured } from './classify';
import { normalizeCandidate, type Candidate } from './normalize';
import { DomCard, JsonElement, LinkedInPage, type JsonPageType, type LinkedInPageType } from './schema';

/**
 * Where saved posts are read from: 'dom' reads the rendered saved-post cards (no patching of the
 * page, so nothing for LinkedIn to fingerprint), 'json' reads the responses the page loads for
 * itself through the MAIN-world hook. LinkedIn publishes no data contract, so spike S3 decides;
 * flipping this one constant is the whole switch, both readers are built and tested.
 */
export const LINKEDIN_SOURCE: 'json' | 'dom' = 'dom';

/**
 * The most saved posts one walk reads. Reaching it ends the walk as a cap, not an error: the import counts
 * as complete, so later Sync now runs stop at the first known post instead of repeating a 5,000-post walk.
 * The registry's `capHint.items` and the "Diggit reads your 5,000 most recent saved posts" row note say the
 * same number; a unit test pins them together.
 */
export const LINKEDIN_MAX_POSTS = 5_000;

/** What the row shows when the page gave no readable member name. Fixed, so the row never alternates. */
const FALLBACK_ACCOUNT = 'LinkedIn account';
const NAME_READ = /^[^\p{Cc}\p{Cf}]{1,100}$/u;
/** epoch:seq:read. The older epoch:seq form decodes as read 0. */
const CURSOR = /^(\d+):(\d+)(?::(\d+))?$/;

/** Share of failed entries above which the whole page is `schema_changed`. */
const MAX_FAILED_SHARE = 0.2;

export interface LinkedInConnectorOptions {
  /** Observes what the saved-posts page shows or loads; the connector never requests anything. */
  session: CaptureSession;
  /** Epoch milliseconds; injected so first-seen dates are testable. */
  clock?: () => number;
  /** Posts after which a walk stops (tests only; defaults to LINKEDIN_MAX_POSTS). */
  maxPosts?: number;
}

/**
 * Runs inside the linkedin.com page (ISOLATED world) as an account extractor, so it must stay
 * self-contained: no imports, no closure variables. It reads the member name from the global nav
 * "Me" menu and returns it, or null: the nav photo's alt first, then the small label under it, then
 * the alt of any image inside the Me menu. It only reads. An unmatched page just keeps the fixed row
 * label, and the connector's NAME_READ check is the final gate on whatever this returns.
 */
export function linkedinAccountExtract(): string | null {
  const photo = document.querySelector('img.global-nav__me-photo');
  const alt = photo?.getAttribute('alt');
  if (typeof alt === 'string' && alt.trim() !== '') return alt.trim();
  const label = document.querySelector('.global-nav__me .t-12');
  const text = label?.textContent?.replace(/\s+/g, ' ').trim();
  if (text !== undefined && text !== '') return text;
  for (const image of Array.from(document.querySelectorAll('.global-nav__me img'))) {
    const imageAlt = image.getAttribute('alt');
    if (typeof imageAlt === 'string' && imageAlt.trim() !== '') return imageAlt.trim();
  }
  return null;
}

interface ParsedPage {
  items: NormalizedItem[];
  childCount: number;
  skipped: number;
  invalid: number;
  /** An end the page content itself proves. */
  exhausted: boolean;
}

/** One reduced entry: a candidate, or null when the entry could not be read at all. */
interface Reduced {
  entries: (Candidate | null)[];
  exhausted: boolean;
}

function reduceJson(page: JsonPageType): Reduced {
  const entries = page.elements.map((raw): Candidate | null => {
    const element = JsonElement.safeParse(raw);
    if (!element.success) return null;
    const { author } = element.data;
    return {
      urn: element.data.urn ?? element.data.entityUrn,
      kind: element.data.type ?? element.data.kind,
      author: typeof author === 'string' ? author : author?.name,
      text: element.data.text,
    };
  });
  const { paging } = page;
  const reachedTotal =
    paging?.total !== undefined && (paging.start ?? 0) + (paging.count ?? entries.length) >= paging.total;
  // A response with no elements is the end of what the page has to give (and, for a user with
  // nothing saved, a successful empty sync); a missing marker never turns it into a failure.
  return { entries, exhausted: page.endMarker === true || entries.length === 0 || reachedTotal };
}

function reduce(page: LinkedInPageType): Reduced {
  if (page.source === 'json') return reduceJson(page);
  const entries = page.cards.map((raw): Candidate | null => {
    const card = DomCard.safeParse(raw);
    return card.success ? card.data : null;
  });
  // The page's own end marker, the empty state, or the capture session's settled end: the "Show more
  // results" button stayed gone with no click waiting for its cards.
  const settledEnd = page.endSettled === true && page.moreButton !== true;
  const marked = page.endMarker === true || settledEnd || (page.emptyState === true && entries.length === 0);
  // Nothing on the page and no marker saying the list is over: LinkedIn changed its markup (or the
  // page never rendered), which must not read as a user with nothing saved.
  if (entries.length === 0 && !marked) {
    throw new ConnectorError('schema_changed', 'LinkedIn saved posts page shows no cards and no end marker');
  }
  return { entries, exhausted: marked };
}

function parsePage(json: unknown, now: number): ParsedPage {
  const envelope = LinkedInPage.safeParse(json);
  if (!envelope.success) {
    throw new ConnectorError('schema_changed', 'LinkedIn saved posts page has an unexpected shape');
  }
  const { entries, exhausted } = reduce(envelope.data);
  const items: NormalizedItem[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  let invalid = 0;
  for (const candidate of entries) {
    if (candidate === null) {
      skipped += 1;
      invalid += 1;
      continue;
    }
    const result = normalizeCandidate(candidate, now);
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
  return { items, childCount: entries.length, skipped, invalid, exhausted };
}

export function createLinkedInConnector(options: LinkedInConnectorOptions): Connector {
  const { session } = options;
  const clock = options.clock ?? (() => Date.now());
  const maxPosts = options.maxPosts ?? LINKEDIN_MAX_POSTS;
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
    const name = typeof read === 'string' ? read.trim() : '';
    return { name: NAME_READ.test(name) ? name : FALLBACK_ACCOUNT };
  }

  async function getPage(cursor: string | null, signal: AbortSignal): Promise<Page> {
    const { epoch } = await ensureOpen(signal);
    const decoded = cursor === null ? null : CURSOR.exec(cursor);
    // A cursor from another epoch means the capture tab is gone: start again from the top.
    const sameEpoch = decoded !== null && Number(decoded[1]) === epoch;
    const afterSeq = sameEpoch ? Number(decoded[2]) : 0;
    // Posts returned so far this walk; a walk that starts again from the top starts counting again.
    const readBefore = sameEpoch ? Number(decoded[3] ?? 0) : 0;

    const result = await session.next(afterSeq, signal);
    // The first-response tier has nothing more this run. Never an end of list.
    if ('drained' in result) return { items: [], next: null, childCount: 0, skipped: 0, drained: true };
    if ('stalled' in result) {
      // Nothing seen at all is a changed or missing saved-posts page: a format change, so it counts
      // toward the 3-strike pause.
      if (result.captured === 0) {
        throw new ConnectorError('schema_changed', 'LinkedIn capture-no-response: no saved posts were read');
      }
      // LinkedIn stopped loading more after at least one batch: not an error and never the end of the
      // list. A partial page keeps what was read, records why, and the engine counts no failure.
      return { items: [], next: null, childCount: 0, skipped: 0, partial: { lists: [], reason: 'stalled' } };
    }

    const response: CapturedResponse = result.response;
    const verdict = classifyCaptured({ status: response.status, url: response.url });
    if (verdict.kind !== 'ok') {
      throw new ConnectorError(verdict.kind, `LinkedIn responded with status ${response.status}`, {
        status: response.status,
      });
    }

    let json: unknown;
    try {
      json = JSON.parse(response.text) as unknown;
    } catch {
      throw new ConnectorError('schema_changed', 'LinkedIn returned a saved posts body that is not valid JSON', {
        status: response.status,
      });
    }

    const parsed = parsePage(json, clock());
    // One odd entry must not brick sync, but a page where entries mostly fail to parse is a
    // format change, not noise (SYNC-05). A page where nothing at all parsed is never "0 new items".
    if (parsed.invalid > 0 && parsed.invalid / parsed.childCount > MAX_FAILED_SHARE) {
      throw new ConnectorError('schema_changed', 'Too many LinkedIn entries failed to parse');
    }
    if (parsed.childCount > 0 && parsed.items.length === 0 && parsed.invalid > 0) {
      throw new ConnectorError('schema_changed', 'No LinkedIn entry on the page could be read');
    }

    // The cap: this batch would take the walk past maxPosts, so it is cut to what fits and the walk ends. That
    // is a cap, not the end of the list: the engine records outcome hitCap (a complete import), never exhausted.
    const room = Math.max(0, maxPosts - readBefore);
    const atCap = !parsed.exhausted && parsed.items.length >= room;
    const items = atCap ? parsed.items.slice(0, room) : parsed.items;
    const read = readBefore + items.length;

    return {
      items,
      next: parsed.exhausted || atCap ? null : `${epoch}:${response.seq}:${read}`,
      childCount: parsed.childCount,
      skipped: parsed.skipped,
      ...(parsed.exhausted ? { exhausted: true } : {}),
    };
  }

  return { platform: 'linkedin', account, getPage };
}
