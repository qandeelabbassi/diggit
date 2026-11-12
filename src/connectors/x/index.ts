import {
  ConnectorError,
  type CaptureSession,
  type Connector,
  type NormalizedItem,
  type Page,
} from '@/connectors/types';
import { normalizeTweetResult } from './normalize';
import { AddEntries, Entry, Envelope, ItemContent } from './schema';

/** What the row shows when the page gave no readable handle. Fixed, so the row never alternates. */
const FALLBACK_ACCOUNT = 'X account';
const HANDLE_READ = /^@?([A-Za-z0-9_]{1,15})$/;
const CURSOR = /^(\d+):(\d+):([0-9a-z-]{1,16})$/;
/** Stands in for the bottom-cursor hash when a page has none; never compared for an unchanged end. */
const NO_CURSOR_HASH = '-';

export interface XConnectorOptions {
  /** Observes the Bookmarks responses the x.com page makes for itself; the connector never requests. */
  session: CaptureSession;
  clock?: () => number;
}

/**
 * Runs inside the x.com page (ISOLATED world) as an account extractor, so it must stay
 * self-contained: no imports, no closure variables. It reads the side-nav account switcher text
 * and returns the first @handle in it, or null. It creates no nodes and sets no attributes.
 */
export function xAccountExtract(): string | null {
  const node = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
  const match = /@([A-Za-z0-9_]{1,15})/.exec(node?.textContent ?? '');
  return match ? `@${match[1]}` : null;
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

function parsePage(json: unknown): ParsedPage {
  const envelope = Envelope.safeParse(json);
  if (!envelope.success) {
    throw new ConnectorError('schema_changed', 'X Bookmarks envelope has an unexpected shape');
  }
  const items: NormalizedItem[] = [];
  let childCount = 0;
  let skipped = 0;
  let invalid = 0;
  let bottomHash = NO_CURSOR_HASH;

  for (const instruction of envelope.data.data.bookmark_timeline_v2.timeline.instructions) {
    const add = AddEntries.safeParse(instruction);
    if (!add.success) continue;
    for (const raw of add.data.entries) {
      const entry = Entry.safeParse(raw);
      if (!entry.success) continue;
      const { content } = entry.data;
      const kind = content.entryType ?? content.__typename;
      if (kind === 'TimelineTimelineCursor') {
        if (content.cursorType === 'Bottom' && content.value) bottomHash = hashCursor(content.value);
        continue;
      }
      if (kind !== 'TimelineTimelineItem') continue;
      childCount += 1;
      const slot = ItemContent.safeParse(content.itemContent);
      if (!slot.success || slot.data.tweet_results === undefined) {
        skipped += 1;
        invalid += 1;
        continue;
      }
      const result = normalizeTweetResult(slot.data.tweet_results.result);
      if (result.ok) {
        items.push(result.item);
        continue;
      }
      skipped += 1;
      if (result.reason === 'invalid') invalid += 1;
    }
  }
  return { items, childCount, skipped, invalid, bottomHash };
}

export function createXConnector(options: XConnectorOptions): Connector {
  const { session } = options;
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
    const afterSeq = decoded !== null && Number(decoded[1]) === epoch ? Number(decoded[2]) : 0;

    const result = await session.next(afterSeq, signal);
    if (!('response' in result)) {
      throw new ConnectorError('unknown', 'X capture returned no response');
    }
    const { response } = result;
    let json: unknown;
    try {
      json = JSON.parse(response.text) as unknown;
    } catch {
      throw new ConnectorError('schema_changed', 'X returned a Bookmarks body that is not valid JSON');
    }
    const parsed = parsePage(json);
    return {
      items: parsed.items,
      next: `${epoch}:${response.seq}:${parsed.bottomHash}`,
      childCount: parsed.childCount,
      skipped: parsed.skipped,
    };
  }

  return { platform: 'x', account, getPage };
}
