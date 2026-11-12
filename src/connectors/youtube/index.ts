import type { Connector, NormalizedItem, Page } from '@/connectors/types';
import { normalizeEntry, type ListTag } from './normalize';
import { findContinuationToken, findEntries, findText } from './schema';

export type YouTubeListCode = 'WL' | 'LL';

/**
 * The minimal slice of ytcfg a continuation request needs. It rides inside the cursor, so it is a
 * whitelist: nothing else from ytcfg is ever stored.
 */
export interface YouTubeBrowseContext {
  INNERTUBE_CONTEXT?: unknown;
  INNERTUBE_CONTEXT_CLIENT_NAME?: string | number;
  INNERTUBE_CONTEXT_CLIENT_VERSION?: string;
  SESSION_INDEX?: string | number;
  DELEGATED_SESSION_ID?: string;
}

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

export interface YouTubeTransport {
  firstPage(list: YouTubeListCode, signal: AbortSignal): Promise<YouTubeFirstPageResult>;
  browse(continuation: string, ctx: YouTubeBrowseContext, signal: AbortSignal): Promise<YouTubeBrowseResult>;
}

export interface YouTubeConnectorOptions {
  /** Page origin, `https://www.youtube.com` in production; the transport owns it, the connector only keeps it for symmetry with Reddit. */
  origin: string;
  transport: YouTubeTransport;
  /** Injectable clock for the first-seen date; defaults to `Date.now`. */
  now?: () => number;
}

/** Shown when the page does not name the owner; never alternates with a real name. */
const FALLBACK_ACCOUNT = 'YouTube account';

interface ListSpec {
  key: 'wl';
  code: YouTubeListCode;
  tag: ListTag;
}
const LISTS: ListSpec[] = [{ key: 'wl', code: 'WL', tag: 'watch_later' }];

export function createYouTubeConnector(options: YouTubeConnectorOptions): Connector {
  const { transport } = options;
  const now = options.now ?? Date.now;
  let accountName: string | null = null;
  let firstWl: Awaited<ReturnType<YouTubeTransport['firstPage']>> | null = null;

  async function account(signal: AbortSignal): Promise<{ name: string }> {
    if (accountName === null) {
      firstWl = await transport.firstPage('WL', signal);
      accountName = findText((firstWl.initialData as { header?: unknown } | null)?.header, 'ownerText') || FALLBACK_ACCOUNT;
    }
    return { name: accountName };
  }

  async function getPage(_cursor: string | null, signal: AbortSignal): Promise<Page> {
    const items: NormalizedItem[] = [];
    let childCount = 0;
    let skipped = 0;
    const next: Record<string, string> = {};
    for (const list of LISTS) {
      const result = firstWl ?? (await transport.firstPage(list.code, signal));
      firstWl = null;
      const entries = findEntries(result.initialData);
      childCount += entries.length;
      for (const entry of entries) {
        const normalized = normalizeEntry(entry.key, entry.value, list.tag, now());
        if (normalized.ok) items.push(normalized.item);
        else skipped += 1;
      }
      next[list.key] = findContinuationToken(result.initialData) ?? 'done';
    }
    return { items, next: JSON.stringify(next), childCount, skipped };
  }

  return { platform: 'youtube', account, getPage };
}
