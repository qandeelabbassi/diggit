import {
  ConnectorError,
  type Connector,
  type NormalizedItem,
  type Page,
  type RawResponse,
  type Transport,
} from '@/connectors/types';
import { classify } from './classify';
import { normalizeChild } from './normalize';
import { Listing, Me } from './schema';

/** Reddit's username rule; also what makes the name safe to put in a path. */
const USERNAME = /^[A-Za-z0-9_-]{3,20}$/;

/** Share of failed known-kind children above which the whole page is `schema_changed`. */
const MAX_FAILED_SHARE = 0.2;

export interface RedditConnectorOptions {
  /** API origin, `https://www.reddit.com` in production, a local fake server in tests. */
  origin: string;
  transport: Transport;
}

async function readJson(res: RawResponse): Promise<unknown> {
  const body = await res.text();
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new ConnectorError('schema_changed', 'Reddit returned a body that is not valid JSON', {
      status: res.status,
    });
  }
}

/** Both headers are optional and untrusted: only finite, non-negative numbers make a hint. */
function readRateHint(res: RawResponse): { remaining: number; resetSec: number } | undefined {
  const parse = (name: string): number | undefined => {
    const raw = res.header(name);
    if (raw === null || raw.trim() === '') return undefined;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : undefined;
  };
  const remaining = parse('x-ratelimit-remaining');
  const resetSec = parse('x-ratelimit-reset');
  return remaining === undefined || resetSec === undefined ? undefined : { remaining, resetSec };
}

export function createRedditConnector(options: RedditConnectorOptions): Connector {
  const { origin, transport } = options;
  let accountName: string | null = null;

  async function fetchJson(url: string, signal: AbortSignal): Promise<{ json: unknown; res: RawResponse }> {
    const res = await transport.get(url, { signal });
    const verdict = classify(res);
    if (verdict.kind !== 'ok') {
      throw new ConnectorError(verdict.kind, `Reddit responded with status ${res.status}`, {
        status: res.status,
        retryAfterSec: verdict.retryAfterSec,
      });
    }
    return { json: await readJson(res), res };
  }

  async function account(signal: AbortSignal): Promise<{ name: string }> {
    const { json } = await fetchJson(`${origin}/api/me.json`, signal);
    // Logged-out `me.json` has historically been an empty object with HTTP 200.
    if (typeof json === 'object' && json !== null && Object.keys(json).length === 0) {
      throw new ConnectorError('auth_required', 'Reddit reports no logged-in account', { status: 200 });
    }
    const parsed = Me.safeParse(json);
    if (!parsed.success) {
      throw new ConnectorError('schema_changed', 'Reddit account response has an unexpected shape');
    }
    const { name } = parsed.data.data;
    if (!USERNAME.test(name)) {
      throw new ConnectorError('unknown', 'Reddit returned an account name that is not a valid username');
    }
    accountName = name;
    return { name };
  }

  async function getPage(cursor: string | null, signal: AbortSignal): Promise<Page> {
    const name = accountName ?? (await account(signal)).name;
    let url = `${origin}/user/${encodeURIComponent(name)}/saved.json?limit=100&raw_json=1`;
    if (cursor) url += `&after=${encodeURIComponent(cursor)}`;

    const { json, res } = await fetchJson(url, signal);
    const envelope = Listing.safeParse(json);
    if (!envelope.success) {
      throw new ConnectorError('schema_changed', 'Reddit listing envelope has an unexpected shape');
    }

    const { children, after } = envelope.data.data;
    const items: NormalizedItem[] = [];
    let skipped = 0;
    let invalid = 0;
    for (const child of children) {
      const result = normalizeChild(child);
      if (result.ok) {
        items.push(result.item);
        continue;
      }
      skipped += 1;
      if (result.reason === 'invalid') invalid += 1;
    }

    // One odd child must not brick sync, but a page where known kinds mostly fail to parse
    // is a format change, not noise (SYNC-05).
    if (invalid > 0 && invalid / children.length > MAX_FAILED_SHARE) {
      throw new ConnectorError('schema_changed', 'Too many Reddit items failed to parse');
    }
    // A non-empty page where nothing at all was usable is a format change, never "0 new items".
    if (children.length > 0 && items.length === 0) {
      throw new ConnectorError('schema_changed', 'No Reddit item on the page could be read');
    }

    const rateHint = readRateHint(res);
    return { items, next: after, childCount: children.length, skipped, ...(rateHint ? { rateHint } : {}) };
  }

  return { platform: 'reddit', account, getPage };
}
