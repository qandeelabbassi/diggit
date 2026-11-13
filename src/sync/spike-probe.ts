import { ConnectorError, type CapturedResponse, type RawResponse, type Transport } from '@/connectors/types';
import { domExtract } from '@/connectors/linkedin/dom-extract';
import { linkedinAccountExtract } from '@/connectors/linkedin';
import { LINKEDIN_WEB_ORIGIN } from '@/connectors/linkedin/normalize';
import { X_WEB_ORIGIN } from '@/connectors/x/normalize';
import { xAccountExtract } from '@/connectors/x';
import { YOUTUBE_WEB_ORIGIN } from '@/connectors/youtube/normalize';
import { buildBrowseContext, findContinuationToken, findEntries, isBrowseEnvelope } from '@/connectors/youtube/schema';
import { acquireCaptureLock, closeSessionTab, openSessionTab, releaseCaptureLock, releaseSessionTab } from './capture-session';
import { createRedditTransport, resolveRedditOrigin, type TransportKind } from './runtime';
import { createYouTubeTabTransport } from './transport-youtube';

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

// --- Phase 4 platform probes (plan 04-10) ------------------------------------------------------------------
//
// Live-account spikes S1 (YouTube), S2 (X) and S3 (LinkedIn), run by the user in their own Chrome from the
// spike build's service worker console (`diggitTestHooks.probeYouTube()` and so on; see
// .planning/phases/04-youtube-x-and-linkedin/04-SPIKE-RUNBOOK.md). Each probe returns a report of structure
// only: booleans, counts, status codes and key names, never a cookie value or an item's text. The raw
// responses go into a recording bundle kept in extension storage (`diggitTestHooks.spikeBundle(platform)`),
// which the user saves under the gitignored spike/raw/ directory; scripts/sanitize-fixture.mjs turns it into
// fixtures in 04-11. Every request is the one the real connector makes (YouTube) or one the platform page
// makes for itself (X, LinkedIn); a probe adds no request of its own and writes nothing to a platform.

export type SpikePlatform = 'youtube' | 'x' | 'linkedin';

export interface RecordingBundle {
  platform: SpikePlatform;
  recordedAt: string;
  recordings: Record<string, unknown>;
}

const bundleKey = (platform: SpikePlatform): string => `spike.bundle.${platform}`;

async function saveBundle(platform: SpikePlatform, recordings: Record<string, unknown>): Promise<void> {
  const bundle: RecordingBundle = { platform, recordedAt: new Date().toISOString(), recordings };
  await browser.storage.local.set({ [bundleKey(platform)]: bundle });
}

/** The last recording bundle of a platform, for the user to copy into spike/raw/. Personal data: never commit. */
export async function spikeBundle(platform: SpikePlatform): Promise<RecordingBundle | null> {
  const stored = (await browser.storage.local.get(bundleKey(platform)))[bundleKey(platform)] as RecordingBundle | undefined;
  return stored ?? null;
}

const errorNote = (error: unknown): { error: string; errorKind?: string } => ({
  error: error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200),
  ...(error instanceof ConnectorError ? { errorKind: error.kind } : {}),
});

/** Every object under `root` that has `key`, counted. */
export function countKey(root: unknown, key: string): number {
  let count = 0;
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (isRecord(node)) {
      if (key in node) count += 1;
      Object.values(node).forEach(walk);
    }
  };
  walk(root);
  return count;
}

/** The distinct string values of `key` under `root`, capped. */
export function distinctValues(root: unknown, key: string, cap = 12): string[] {
  const seen = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (isRecord(node)) {
      const own = node[key];
      if (typeof own === 'string' && seen.size < cap) seen.add(own);
      Object.values(node).forEach(walk);
    }
  };
  walk(root);
  return [...seen];
}

async function waitForTabLoad(tabId: number, timeoutMs = 30_000): Promise<{ url: string; complete: boolean }> {
  const started = Date.now();
  for (;;) {
    const tab = await browser.tabs.get(tabId).catch(() => undefined);
    if (!tab) return { url: '', complete: false };
    if (tab.status === 'complete') return { url: tab.url ?? '', complete: true };
    if (Date.now() - started >= timeoutMs) return { url: tab.url ?? tab.pendingUrl ?? '', complete: false };
    await sleep(100);
  }
}

// --- S1: YouTube ---------------------------------------------------------------------------------------------

/** Runs in the page (ISOLATED world): which session cookies the page can read, by name only. */
function cookieProbeInPage(): { sapisid: boolean; secure3papisid: boolean; cookieCount: number } {
  const names = document.cookie.split(/;\s*/).map((entry) => entry.split('=')[0]);
  return {
    sapisid: names.includes('SAPISID'),
    secure3papisid: names.includes('__Secure-3PAPISID'),
    cookieCount: names.filter(Boolean).length,
  };
}

const YT_CFG_KEYS = [
  'LOGGED_IN',
  'SESSION_INDEX',
  'INNERTUBE_CONTEXT',
  'INNERTUBE_CONTEXT_CLIENT_NAME',
  'INNERTUBE_CONTEXT_CLIENT_VERSION',
  'DELEGATED_SESSION_ID',
];

export interface YouTubeProbeReport {
  origin: string;
  /** A2: the session cookie readable in the page (a yes/no per cookie name, never the value). */
  a2: {
    error?: string;
    tabStayedOnOrigin?: boolean;
    host?: string;
    consentRedirect?: boolean;
    sapisidReadable?: boolean;
    secure3papisidReadable?: boolean;
    cookieCount?: number;
  };
  lists: Record<string, unknown>;
  /** A3: whether YouTube accepted the continuation, or its status or blocked reason, per list. */
  a3: Record<string, string>;
}

export async function probeYouTube(options: { paceMs?: number } = {}): Promise<YouTubeProbeReport> {
  const origin = YOUTUBE_WEB_ORIGIN;
  const paceMs = options.paceMs ?? 3000;
  const signal = AbortSignal.timeout(10 * 60_000);
  const recordings: Record<string, unknown> = {};
  const report: YouTubeProbeReport = { origin, a2: { error: 'not run' }, lists: {}, a3: {} };

  try {
    const { tabId } = await openSessionTab('youtube', { url: `${origin}/robots.txt`, origin });
    try {
      const loaded = await waitForTabLoad(tabId);
      let host = '';
      try {
        host = new URL(loaded.url).hostname;
      } catch {
        host = '';
      }
      const stayed = loaded.url.startsWith(origin);
      report.a2 = { tabStayedOnOrigin: stayed, host, consentRedirect: host.startsWith('consent.') };
      if (stayed) {
        const injected = await browser.scripting.executeScript({ target: { tabId }, world: 'ISOLATED', func: cookieProbeInPage });
        const read = injected[0]?.result;
        if (read) {
          report.a2.sapisidReadable = read.sapisid;
          report.a2.secure3papisidReadable = read.secure3papisid;
          report.a2.cookieCount = read.cookieCount;
        }
      }
    } finally {
      await releaseSessionTab('youtube', tabId);
    }
  } catch (error) {
    report.a2 = { error: errorNote(error).error };
  }

  const transport = createYouTubeTabTransport({ origin });
  try {
    for (const list of ['WL', 'LL'] as const) {
      const key = list.toLowerCase();
      const entry: Record<string, unknown> = {};
      report.lists[key] = entry;
      try {
        const first = await transport.firstPage(list, signal);
        const cfg = isRecord(first.ytcfg) ? first.ytcfg : {};
        const token = findContinuationToken(first.initialData);
        const entries = findEntries(first.initialData);
        let finalHost: string | null = null;
        try {
          finalHost = first.url ? new URL(first.url).hostname : null;
        } catch {
          finalHost = null;
        }
        entry.first = {
          status: first.status,
          redirected: first.redirected === true,
          finalHost,
          initialDataKeys: isRecord(first.initialData) ? Object.keys(first.initialData) : [],
          entryCount: entries.length,
          entryKinds: [...new Set(entries.map((e) => e.key))],
          hasContinuation: token !== null,
          loggedIn: cfg.LOGGED_IN,
          ytcfgKeys: Object.keys(cfg).slice(0, 60),
          delegatedSession: typeof cfg.DELEGATED_SESSION_ID === 'string',
        };
        recordings[`${key}-first`] = {
          initialData: first.initialData,
          ytcfg: Object.fromEntries(YT_CFG_KEYS.filter((k) => k in cfg).map((k) => [k, cfg[k]])),
        };
        if (token === null) {
          report.a3[key] = 'no continuation token on the first page';
        } else {
          await sleep(paceMs);
          const browse = await transport.browse(token, buildBrowseContext(first.ytcfg), signal);
          const envelope = browse.json !== null && isBrowseEnvelope(browse.json);
          entry.continuation = {
            status: browse.status,
            ...(browse.blocked ? { blocked: browse.blocked } : {}),
            redirected: browse.redirected === true,
            ...(browse.retryAfterSec !== undefined ? { retryAfterSec: browse.retryAfterSec } : {}),
            isBrowseEnvelope: envelope,
            entryCount: browse.json ? findEntries(browse.json).length : 0,
            hasFurtherContinuation: browse.json ? findContinuationToken(browse.json) !== null : false,
            topLevelKeys: isRecord(browse.json) ? Object.keys(browse.json) : [],
          };
          report.a3[key] = browse.blocked
            ? `blocked: ${browse.blocked}`
            : browse.status === 200 && envelope
              ? 'accepted'
              : `status ${browse.status}${browse.redirected ? ' (redirected)' : ''}`;
          if (browse.json !== null && browse.json !== undefined) recordings[`${key}-continuation`] = browse.json;
        }
      } catch (error) {
        Object.assign(entry, errorNote(error));
      }
      await sleep(paceMs);
    }
  } finally {
    await transport.dispose();
  }
  await saveBundle('youtube', recordings);
  return report;
}

// --- S2 / S3: X and LinkedIn capture -------------------------------------------------------------------------

export type CaptureProbeMode = 'hidden-first' | 'hidden-scroll' | 'hidden-scroll-synthetic' | 'visible-scroll';

export interface CaptureProbeRow {
  mode: string;
  error?: string;
  errorKind?: string;
  loggedOut?: boolean;
  /** Visibility the page saw at the start, so the table says what "hidden" really was. */
  pageState?: { visibility: string; hasFocus: boolean };
  firstResponseSeen?: boolean;
  firstResponseMs?: number | null;
  /** Did any scroll step produce a new response (or new cards)? Null for a mode that does not scroll. */
  paginates?: boolean | null;
  steps?: { step: number; grew: boolean; waitedMs: number; total: number; cards?: number; endMarker?: boolean; emptyState?: boolean }[];
  account?: { readable: boolean };
  responses?: Record<string, unknown>[];
}

interface CaptureProbeSpec {
  platform: 'x' | 'linkedin';
  listUrl: string;
  scriptId: string;
  hookFile: string;
  matches: string[];
  loginPattern: RegExp;
  visible: boolean;
  scroll: 'none' | 'plain' | 'synthetic';
  steps: number;
  firstWaitMs: number;
  stepWaitMs: number;
  accountExtractor: () => string | null;
  domExtractor?: () => unknown;
  summarize: (response: CapturedResponse) => Record<string, unknown>;
}

const BUFFER_KEY = 'diggit.capture';

/** Runs in the page (MAIN world): the hook's buffer, plain JSON. */
function drainForProbe(key: string): { total: number; entries: unknown[] } | null {
  const buffer = (window as unknown as Record<symbol, unknown>)[Symbol.for(key)];
  return Array.isArray(buffer) ? { total: buffer.length, entries: buffer.slice() } : null;
}

/** Runs in the page (ISOLATED world): one polite scroll step; the synthetic form also fires a scroll event. */
function scrollForProbe(synthetic: boolean): boolean {
  window.scrollBy(0, window.innerHeight);
  if (synthetic) window.dispatchEvent(new Event('scroll'));
  return true;
}

/** Runs in the page (ISOLATED world). */
function pageStateForProbe(): { visibility: string; hasFocus: boolean } {
  return { visibility: document.visibilityState, hasFocus: document.hasFocus() };
}

async function runCaptureProbe(spec: CaptureProbeSpec, label: string, recordings: Record<string, unknown>): Promise<CaptureProbeRow> {
  const row: CaptureProbeRow = { mode: label };
  if (!acquireCaptureLock(spec.platform)) return { ...row, error: 'capture-lock-busy: a sync of this platform is running; wait for it to end' };
  let tabId: number | undefined;
  let windowId: number | undefined;
  try {
    await browser.scripting.unregisterContentScripts({ ids: [spec.scriptId] }).catch(() => undefined);
    await browser.scripting.registerContentScripts([
      { id: spec.scriptId, js: [spec.hookFile], matches: spec.matches, world: 'MAIN', runAt: 'document_start', persistAcrossSessions: false },
    ]);
    if (spec.visible) {
      const win = await browser.windows.create({ url: spec.listUrl, type: 'normal', focused: false, state: 'normal', width: 480, height: 720 });
      windowId = win?.id;
      tabId = win?.tabs?.[0]?.id;
    } else {
      tabId = (await browser.tabs.create({ url: spec.listUrl, active: false })).id;
    }
    if (tabId === undefined) return { ...row, error: 'could not open the page' };
    const target = tabId;
    const loadedAt = Date.now();
    const loaded = await waitForTabLoad(target);
    if (!loaded.complete) return { ...row, error: 'page-load-timeout' };
    row.loggedOut = spec.loginPattern.test(loaded.url);
    if (row.loggedOut) return row;

    const pageState = await browser.scripting.executeScript({ target: { tabId: target }, world: 'ISOLATED', func: pageStateForProbe });
    row.pageState = pageState[0]?.result ?? undefined;
    const account = await browser.scripting
      .executeScript({ target: { tabId: target }, world: 'ISOLATED', func: spec.accountExtractor })
      .catch(() => []);
    const accountValue = account[0]?.result;
    row.account = { readable: typeof accountValue === 'string' && accountValue.trim() !== '' };

    const read = async (): Promise<{ total: number; entries: CapturedResponse[] }> => {
      const injected = await browser.scripting
        .executeScript({ target: { tabId: target }, world: 'MAIN', func: drainForProbe, args: [BUFFER_KEY] })
        .catch(() => []);
      const result = injected[0]?.result;
      const entries = (result?.entries ?? []).filter(
        (e): e is CapturedResponse =>
          isRecord(e) && typeof e.seq === 'number' && typeof e.text === 'string' && typeof e.url === 'string' && typeof e.status === 'number',
      );
      return { total: result?.total ?? 0, entries };
    };
    const readDom = async (): Promise<{ cards: number; endMarker: boolean; emptyState: boolean; value: unknown } | null> => {
      if (!spec.domExtractor) return null;
      const injected = await browser.scripting.executeScript({ target: { tabId: target }, world: 'ISOLATED', func: spec.domExtractor }).catch(() => []);
      const value = injected[0]?.result;
      if (!isRecord(value)) return null;
      return {
        cards: Array.isArray(value.cards) ? value.cards.length : 0,
        endMarker: value.endMarker === true,
        emptyState: value.emptyState === true,
        value,
      };
    };

    // First response: what the page loads for itself, without any scrolling.
    row.firstResponseMs = null;
    while (Date.now() - loadedAt < spec.firstWaitMs) {
      const drained = await read();
      const dom = await readDom();
      if (drained.total > 0 || (dom?.cards ?? 0) > 0) {
        row.firstResponseMs = Date.now() - loadedAt;
        break;
      }
      await sleep(500);
    }
    row.firstResponseSeen = row.firstResponseMs !== null;

    const steps: NonNullable<CaptureProbeRow['steps']> = [];
    let lastTotal = (await read()).total;
    let lastCards = (await readDom())?.cards ?? 0;
    let paginates = false;
    if (spec.scroll !== 'none') {
      for (let step = 1; step <= spec.steps; step += 1) {
        await browser.scripting
          .executeScript({ target: { tabId: target }, world: 'ISOLATED', func: scrollForProbe, args: [spec.scroll === 'synthetic'] })
          .catch(() => undefined);
        const started = Date.now();
        let grew = false;
        let dom: Awaited<ReturnType<typeof readDom>> = null;
        let total = lastTotal;
        while (Date.now() - started < spec.stepWaitMs) {
          await sleep(500);
          total = (await read()).total;
          dom = await readDom();
          if (total > lastTotal || (dom?.cards ?? 0) > lastCards) {
            grew = true;
            break;
          }
        }
        steps.push({
          step,
          grew,
          waitedMs: Date.now() - started,
          total,
          ...(dom ? { cards: dom.cards, endMarker: dom.endMarker, emptyState: dom.emptyState } : {}),
        });
        if (grew) paginates = true;
        lastTotal = total;
        lastCards = dom?.cards ?? lastCards;
        await sleep(2000);
      }
    }
    row.paginates = spec.scroll === 'none' ? null : paginates;
    row.steps = steps;

    const final = await read();
    row.responses = final.entries.map((entry) => ({ seq: entry.seq, status: entry.status, bytes: entry.text.length, ...spec.summarize(entry) }));
    final.entries.forEach((entry, index) => {
      const json = parseJson(entry.text);
      if (json !== undefined) recordings[`${label}-response-${index + 1}`] = json;
    });
    const dom = await readDom();
    if (dom) recordings[`${label}-cards`] = dom.value;
    return row;
  } catch (error) {
    return { ...row, ...errorNote(error) };
  } finally {
    await browser.scripting.unregisterContentScripts({ ids: [spec.scriptId] }).catch(() => undefined);
    if (tabId !== undefined) await closeSessionTab({ tabId, ...(windowId !== undefined ? { windowId } : {}) });
    releaseCaptureLock(spec.platform);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** What an X Bookmarks response holds, as counts and key names. */
export function summarizeXResponse(response: CapturedResponse): Record<string, unknown> {
  const json = parseJson(response.text);
  if (json === undefined) return { isJson: false };
  return {
    isJson: true,
    topLevelKeys: isRecord(json) ? Object.keys(json) : [],
    tweetResults: countKey(json, 'tweet_results'),
    cursorTypes: distinctValues(json, 'cursorType'),
    errorCount: isRecord(json) && Array.isArray(json.errors) ? json.errors.length : 0,
    path: response.url.replace(/\?.*$/, '').replace(/^https?:\/\/[^/]+/, ''),
  };
}

export interface XProbeOptions {
  modes?: CaptureProbeMode[];
  scrollSteps?: number;
  /** How long to wait for the page's own first response. Defaults to 20 s. */
  firstWaitMs?: number;
  /** How long to wait after each scroll step. Defaults to 10 s. */
  stepWaitMs?: number;
}

const MODES: Record<CaptureProbeMode, { visible: boolean; scroll: CaptureProbeSpec['scroll'] }> = {
  'hidden-first': { visible: false, scroll: 'none' },
  'hidden-scroll': { visible: false, scroll: 'plain' },
  'hidden-scroll-synthetic': { visible: false, scroll: 'synthetic' },
  'visible-scroll': { visible: true, scroll: 'plain' },
};

/** S2: the X capture mode table. One row per mode; each mode opens, reads and closes its own tab or window. */
export async function probeX(options: XProbeOptions = {}): Promise<{ table: CaptureProbeRow[] }> {
  const recordings: Record<string, unknown> = {};
  const table: CaptureProbeRow[] = [];
  for (const mode of options.modes ?? (Object.keys(MODES) as CaptureProbeMode[])) {
    const { visible, scroll } = MODES[mode];
    table.push(
      await runCaptureProbe(
        {
          platform: 'x',
          listUrl: `${X_WEB_ORIGIN}/i/bookmarks`,
          scriptId: 'diggit-spike-x',
          hookFile: 'capture/x-hook.js',
          matches: [`${X_WEB_ORIGIN}/i/bookmarks*`],
          loginPattern: /\/i\/flow\/login|\/login(?:[/?#]|$)/,
          visible,
          scroll,
          steps: options.scrollSteps ?? 5,
          firstWaitMs: options.firstWaitMs ?? 20_000,
          stepWaitMs: options.stepWaitMs ?? 10_000,
          accountExtractor: xAccountExtract,
          summarize: summarizeXResponse,
        },
        mode,
        recordings,
      ),
    );
    await sleep(3000);
  }
  await saveBundle('x', recordings);
  return { table };
}

/** What a LinkedIn voyager response holds, as counts and key names; urn values in the path are blanked. */
export function summarizeLinkedInResponse(response: CapturedResponse): Record<string, unknown> {
  const json = parseJson(response.text);
  const path = response.url
    .replace(/\?.*$/, '')
    .replace(/^https?:\/\/[^/]+/, '')
    .replace(/urn:li:[^/&?]+/g, 'urn');
  if (json === undefined) return { isJson: false, path };
  const elements = isRecord(json) ? (isRecord(json.data) ? json.data.elements : json.elements) : undefined;
  return {
    isJson: true,
    path,
    topLevelKeys: isRecord(json) ? Object.keys(json) : [],
    elementCount: Array.isArray(elements) ? elements.length : 0,
    includedCount: isRecord(json) && Array.isArray(json.included) ? json.included.length : 0,
    types: distinctValues(json, '$type', 8),
  };
}

/** Runs in the page (ISOLATED world): selector counts and the first card's attribute and class names. No text, no values. */
function linkedinDiagInPage(): Record<string, unknown> {
  const selectors = [
    '[data-urn]',
    '[data-chameleon-result-urn]',
    '.entity-result',
    '[role="list"] > li',
    'main li',
    'main',
    '.scaffold-finite-scroll',
    '.scaffold-finite-scroll__end',
    '.artdeco-pagination__page-state',
    '.artdeco-empty-state',
    '.scaffold-finite-scroll__empty',
    'img.global-nav__me-photo',
    '.global-nav__me .t-12',
    '#global-nav',
  ];
  const first = document.querySelector('[data-urn], [data-chameleon-result-urn], .entity-result, main li');
  return {
    counts: Object.fromEntries(selectors.map((selector) => [selector, document.querySelectorAll(selector).length])),
    firstCard: first
      ? { tag: first.tagName.toLowerCase(), attributeNames: first.getAttributeNames().slice(0, 30), classNames: [...first.classList].slice(0, 30) }
      : null,
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
  };
}

export interface LinkedInProbeOptions {
  /** 'plain' scrolls; 'synthetic' also fires a scroll event. Default plain. */
  scroll?: 'plain' | 'synthetic';
  scrollSteps?: number;
  firstWaitMs?: number;
  stepWaitMs?: number;
}

/**
 * S3: one visible-window pass over the saved posts. Records the voyager JSON (the hook), the card reader's output
 * and, for the first card, the date its URN decodes to, to compare with the date the page shows for that post.
 */
export async function probeLinkedIn(
  options: LinkedInProbeOptions = {},
): Promise<{ row: CaptureProbeRow; firstCardUrnDate: string | null }> {
  const recordings: Record<string, unknown> = {};
  const row = await runCaptureProbe(
    {
      platform: 'linkedin',
      listUrl: `${LINKEDIN_WEB_ORIGIN}/my-items/saved-posts/`,
      scriptId: 'diggit-spike-linkedin',
      hookFile: 'capture/linkedin-hook.js',
      matches: [`${LINKEDIN_WEB_ORIGIN}/my-items/saved-posts*`],
      loginPattern: /\/login(?:[/?#]|$)|\/uas\/login|\/authwall|\/signup/,
      visible: true,
      scroll: options.scroll ?? 'plain',
      steps: options.scrollSteps ?? 5,
      firstWaitMs: options.firstWaitMs ?? 20_000,
      stepWaitMs: options.stepWaitMs ?? 10_000,
      accountExtractor: linkedinAccountExtract,
      domExtractor: domExtract,
      summarize: summarizeLinkedInResponse,
    },
    'saved-posts',
    recordings,
  );
  const cards = recordings['saved-posts-cards'];
  const first = isRecord(cards) && Array.isArray(cards.cards) ? (cards.cards[0] as { urn?: string } | undefined) : undefined;
  const digits = first?.urn ? /(\d{10,25})$/.exec(first.urn)?.[1] : undefined;
  const firstCardUrnDate = digits ? new Date(Number(BigInt(digits) >> 22n)).toISOString() : null;
  await saveBundle('linkedin', recordings);
  return { row, firstCardUrnDate };
}

/** Selector counts on the LinkedIn saved-posts page, for when the card reader finds nothing (spike S3). */
export async function probeLinkedInDiagnostics(): Promise<Record<string, unknown>> {
  if (!acquireCaptureLock('linkedin')) return { error: 'capture-lock-busy' };
  let tabId: number | undefined;
  let windowId: number | undefined;
  try {
    const win = await browser.windows.create({
      url: `${LINKEDIN_WEB_ORIGIN}/my-items/saved-posts/`,
      type: 'normal',
      focused: false,
      state: 'normal',
      width: 480,
      height: 720,
    });
    windowId = win?.id;
    tabId = win?.tabs?.[0]?.id;
    if (tabId === undefined) return { error: 'could not open the page' };
    const loaded = await waitForTabLoad(tabId);
    if (!loaded.complete) return { error: 'page-load-timeout' };
    await sleep(4000);
    const injected = await browser.scripting.executeScript({ target: { tabId }, world: 'ISOLATED', func: linkedinDiagInPage });
    return injected[0]?.result ?? { error: 'no result' };
  } catch (error) {
    return errorNote(error);
  } finally {
    if (tabId !== undefined) await closeSessionTab({ tabId, ...(windowId !== undefined ? { windowId } : {}) });
    releaseCaptureLock('linkedin');
  }
}
