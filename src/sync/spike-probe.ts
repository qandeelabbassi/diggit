import { ConnectorError, type RawResponse, type Transport } from '@/connectors/types';
import { createRedditTransport, resolveRedditOrigin, type TransportKind } from './runtime';

/**
 * Live-account spike probe (plan 02-05). Reports what Reddit answers, as structure only: header
 * presence as booleans, JSON key names, status codes. Values never appear in the report unless
 * `includeRaw` is set, and then only under `raw`, for the user to save into the gitignored
 * spike/raw/ directory. Every request goes through the same read-only Transport the connector uses.
 */

const FULLNAME = /^t[13]_[a-z0-9]+$/;
const FULLNAME_PREFIX = /^t[13]_/;
const SAVED_QUERY = 'limit=100&raw_json=1';
const MAX_WALK_PAGES = 15;
const REQUEST_TIMEOUT_MS = 30_000;

export interface ProbeOptions {
  transport: TransportKind;
  /** Defaults to the origin the build resolves (reddit.com in the spike build). */
  origin?: string;
  /** Page through the whole list at `paceMs` between requests. */
  walk?: boolean;
  /** Request `after=<this fullname>`, e.g. the fullname of an item just unsaved. */
  staleAfter?: string;
  /** Include the parsed response bodies under `raw`. Personal data: save locally only. */
  includeRaw?: boolean;
  /** Pause between walk requests. Defaults to 3000. */
  paceMs?: number;
  /**
   * The account name, for probing saved.json when me.json does not return one (logged out).
   * Typed into the console by the user; never stored or written to the report.
   */
  userName?: string;
}

export interface ResponseSummary {
  /** Set when the request itself failed (no tab, blocked, network); the other fields are absent. */
  error?: string;
  /** The connector error kind when the transport raised one (`network` for a missing Reddit tab). */
  errorKind?: string;
  status?: number;
  contentType?: string;
  redirected?: boolean;
  /** Final URL path, with the user name replaced by `{name}`. */
  finalPath?: string;
  headersPresent?: { retryAfter: boolean; rateLimitRemaining: boolean; rateLimitUsed: boolean; rateLimitReset: boolean };
  bodyLength?: number;
  isJson?: boolean;
  /** `<title>` text of a non-JSON body (a block or login page), capped; never JSON content. */
  htmlTitle?: string;
  topLevelKeys?: string[];
  dataKeys?: string[];
  childCount?: number;
  firstChild?: { kind: string; keys: string[] };
  /** `null` when the body has no `data.after` field to look at. */
  afterKind?: 'null' | 'fullname' | 'other';
}

export interface ProbeReport {
  transport: TransportKind;
  origin: string;
  me: ResponseSummary;
  saved?: ResponseSummary;
  walk?: {
    requests: number;
    totalChildren: number;
    endedWithNullAfter: boolean;
    hitPageLimit: boolean;
    lastAfter: string | null;
    pastEnd?: ResponseSummary;
  };
  stale?: ResponseSummary;
  raw?: { me: unknown; pages: unknown[]; pastEnd?: unknown; stale?: unknown };
}

const redactPath = (url: string): string => {
  try {
    return new URL(url).pathname.replace(/^\/user\/[^/]+\//, '/user/{name}/');
  } catch {
    return '(unparseable)';
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

async function request(
  transport: Transport,
  url: string,
): Promise<{ summary: ResponseSummary; json: unknown; text: string | null }> {
  let res: RawResponse;
  try {
    res = await transport.get(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    const summary: ResponseSummary = { error: error instanceof Error ? error.message : String(error) };
    if (error instanceof ConnectorError) summary.errorKind = error.kind;
    return { summary, json: undefined, text: null };
  }
  const text = await res.text();
  const summary: ResponseSummary = {
    status: res.status,
    contentType: res.contentType,
    redirected: res.redirected,
    finalPath: redactPath(res.url),
    headersPresent: {
      retryAfter: res.header('retry-after') !== null,
      rateLimitRemaining: res.header('x-ratelimit-remaining') !== null,
      rateLimitUsed: res.header('x-ratelimit-used') !== null,
      rateLimitReset: res.header('x-ratelimit-reset') !== null,
    },
    bodyLength: text.length,
  };

  let json: unknown;
  try {
    json = JSON.parse(text);
    summary.isJson = true;
  } catch {
    summary.isJson = false;
    const title = /<title[^>]*>([^<]{0,120})/i.exec(text)?.[1];
    if (title) summary.htmlTitle = title.trim();
    return { summary, json: undefined, text };
  }

  if (isRecord(json)) {
    summary.topLevelKeys = Object.keys(json);
    const data = json.data;
    if (isRecord(data)) {
      summary.dataKeys = Object.keys(data);
      if (Array.isArray(data.children)) {
        summary.childCount = data.children.length;
        const first: unknown = data.children[0];
        if (isRecord(first)) {
          summary.firstChild = {
            kind: typeof first.kind === 'string' ? first.kind : '(none)',
            keys: isRecord(first.data) ? Object.keys(first.data) : [],
          };
        }
      }
      if ('after' in data) {
        const after = data.after;
        summary.afterKind = after === null ? 'null' : typeof after === 'string' && FULLNAME_PREFIX.test(after) ? 'fullname' : 'other';
      }
    }
  }
  return { summary, json, text: null };
}

const savedUrl = (origin: string, name: string, after: string | null): string =>
  `${origin}/user/${encodeURIComponent(name)}/saved.json?${SAVED_QUERY}${after ? `&after=${encodeURIComponent(after)}` : ''}`;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function lastChildName(json: unknown): string | null {
  if (!isRecord(json) || !isRecord(json.data) || !Array.isArray(json.data.children)) return null;
  const last: unknown = json.data.children.at(-1);
  return isRecord(last) && isRecord(last.data) && typeof last.data.name === 'string' ? last.data.name : null;
}

function afterOf(json: unknown): string | null {
  if (!isRecord(json) || !isRecord(json.data)) return null;
  return typeof json.data.after === 'string' ? json.data.after : null;
}

export async function probeReddit(options: ProbeOptions): Promise<ProbeReport> {
  const origin = options.origin ?? (await resolveRedditOrigin());
  const transport = createRedditTransport(options.transport, origin);
  const paceMs = options.paceMs ?? 3000;
  const report: ProbeReport = { transport: options.transport, origin, me: {} };
  const raw: NonNullable<ProbeReport['raw']> = { me: undefined, pages: [] };

  const me = await request(transport, `${origin}/api/me.json`);
  report.me = me.summary;
  raw.me = me.json ?? me.text;

  // Without a name there is no saved URL to try; the me.json failure is already in `me`.
  const fromMe = isRecord(me.json) && isRecord(me.json.data) && typeof me.json.data.name === 'string' ? me.json.data.name : null;
  const name = fromMe ?? options.userName ?? null;
  if (name !== null) {
    const first = await request(transport, savedUrl(origin, name, null));
    report.saved = first.summary;
    raw.pages.push(first.json ?? first.text);

    if (options.walk && first.json !== undefined) {
      let requests = 1;
      let total = report.saved.childCount ?? 0;
      let cursor = afterOf(first.json);
      let lastName = lastChildName(first.json);
      while (cursor !== null && requests < MAX_WALK_PAGES) {
        await sleep(paceMs);
        const page = await request(transport, savedUrl(origin, name, cursor));
        requests += 1;
        raw.pages.push(page.json ?? page.text);
        if (page.json === undefined) break;
        total += page.summary.childCount ?? 0;
        lastName = lastChildName(page.json) ?? lastName;
        cursor = afterOf(page.json);
      }
      report.walk = {
        requests,
        totalChildren: total,
        endedWithNullAfter: cursor === null,
        hitPageLimit: cursor !== null,
        lastAfter: cursor,
      };
      // One request past the end: `after` = the last child of the final page.
      if (lastName !== null && FULLNAME.test(lastName)) {
        await sleep(paceMs);
        const past = await request(transport, savedUrl(origin, name, lastName));
        report.walk.pastEnd = past.summary;
        raw.pastEnd = past.json ?? past.text;
      }
    }

    if (options.staleAfter !== undefined) {
      if (!FULLNAME.test(options.staleAfter)) {
        report.stale = { error: 'staleAfter must look like t3_abc123 or t1_abc123' };
      } else {
        const stale = await request(transport, savedUrl(origin, name, options.staleAfter));
        report.stale = stale.summary;
        raw.stale = stale.json ?? stale.text;
      }
    }
  }

  if (options.includeRaw) report.raw = raw;
  return report;
}
