import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ConnectorError } from '@/connectors/types';
import {
  createYouTubeConnector,
  type YouTubeBrowseContext,
  type YouTubeBrowseResult,
  type YouTubeFirstPageResult,
  type YouTubeListCode,
  type YouTubeTransport,
} from '@/connectors/youtube';
import { isContinuationRefused } from '@/connectors/youtube/classify';
import { YOUTUBE_WEB_ORIGIN } from '@/connectors/youtube/normalize';

function fixture<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(new URL(`./fixtures/youtube/${name}`, import.meta.url), 'utf8')) as T;
}

interface FirstFixture {
  initialData: unknown;
  ytcfg: unknown;
}

const WL_FIRST = fixture<FirstFixture>('wl-first.json');
const LL_FIRST = fixture<FirstFixture>('ll-first.json');
const WL_LOCKUP = fixture<FirstFixture>('wl-lockup.json');
const CONTINUATION = fixture<Record<string, unknown>>('continuation.json');
const EMPTY_LIST: FirstFixture = {
  initialData: { contents: { twoColumnBrowseResultsRenderer: {} } },
  ytcfg: { LOGGED_IN: true },
};
const ORIGIN = 'http://127.0.0.1:4567';
const signal = new AbortController().signal;

type FirstHandler = (list: YouTubeListCode) => Partial<YouTubeFirstPageResult> | undefined;
type BrowseHandler = (continuation: string, ctx: YouTubeBrowseContext) => Partial<YouTubeBrowseResult> | undefined;

/** Stub transport that serves the fixtures by default and records every call. */
function stubTransport(handlers: { first?: FirstHandler; browse?: BrowseHandler } = {}) {
  const calls: string[] = [];
  const browseContexts: YouTubeBrowseContext[] = [];
  const transport: YouTubeTransport = {
    async firstPage(list) {
      calls.push(`first:${list}`);
      const base = list === 'WL' ? WL_FIRST : LL_FIRST;
      return { status: 200, initialData: base.initialData, ytcfg: base.ytcfg, ...handlers.first?.(list) };
    },
    async browse(continuation, ctx) {
      calls.push(`browse:${continuation}`);
      browseContexts.push(ctx);
      return { status: 200, json: CONTINUATION, ...handlers.browse?.(continuation, ctx) };
    },
  };
  return { transport, calls, browseContexts };
}

function connect(handlers?: { first?: FirstHandler; browse?: BrowseHandler }) {
  const { transport, calls, browseContexts } = stubTransport(handlers);
  const connector = createYouTubeConnector({ origin: ORIGIN, transport, now: () => NOW, pauseMs: 0 });
  return { connector, calls, browseContexts };
}

const NOW = Date.UTC(2026, 10, 13, 12, 0, 0);

/** Liked is empty, so a test can look at Watch Later alone. */
const WL_ONLY: FirstHandler = (list) => (list === 'LL' ? EMPTY_LIST : undefined);

interface Cursor {
  wl: string | null;
  ll: string | null;
  ctx?: { INNERTUBE_CONTEXT?: { client?: Record<string, unknown> }; [key: string]: unknown };
}
const parseCursor = (next: string | null): Cursor => JSON.parse(next!) as Cursor;

async function rejection(promise: Promise<unknown>): Promise<ConnectorError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ConnectorError);
    return error as ConnectorError;
  }
  throw new Error('expected the promise to reject');
}

/** Removes every continuationItemRenderer, so the list ends on its last video. */
function stripContinuation<T>(value: T): T {
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      return node
        .filter((element) => !(typeof element === 'object' && element !== null && 'continuationItemRenderer' in element))
        .map(walk);
    }
    if (typeof node === 'object' && node !== null) {
      return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, walk(child)]));
    }
    return node;
  };
  return walk(value) as T;
}

/** A browse answer whose items sit under continuationContents instead of the append action. */
function legacyContinuation(): Record<string, unknown> {
  const items = (
    (CONTINUATION.onResponseReceivedActions as { appendContinuationItemsAction: { continuationItems: unknown[] } }[])[0]!
  ).appendContinuationItemsAction.continuationItems;
  return { continuationContents: { playlistVideoListContinuation: { contents: items } } };
}

function pageWith(entries: unknown[]): FirstFixture {
  return {
    initialData: { contents: { list: { contents: entries.map((entry) => ({ playlistVideoRenderer: entry })) } } },
    ytcfg: { LOGGED_IN: true },
  };
}

describe('tracer: one Watch Later first page', () => {
  it('turns the page into youtube:<videoId> items tagged with the Watch Later list', async () => {
    const { connector } = connect({ first: WL_ONLY });
    const page = await connector.getPage(null, signal);
    expect(page.items.map((item) => item.id)).toEqual([
      'youtube:SynWL000001',
      'youtube:SynSh000003',
      'youtube:SynWL000002',
    ]);
    for (const item of page.items) {
      expect(item.platform).toBe('youtube');
      expect(item.kind).toBe('post');
      expect(item.lists).toEqual(['watch_later']);
      expect(item.nsfw).toBe(false);
      expect(item.url).toBe(`${YOUTUBE_WEB_ORIGIN}/watch?v=${item.id.slice('youtube:'.length)}`);
      expect(item.url).not.toContain('127.0.0.1');
    }
    expect(page.childCount).toBe(3);
    expect(page.skipped).toBe(0);
  });

  it('maps title, description snippet, channel, duration and thumbnail', async () => {
    const { connector } = connect({ first: WL_ONLY });
    const page = await connector.getPage(null, signal);
    const [first, second, third] = page.items;
    expect(first).toMatchObject({
      title: 'How to price agency retainers',
      text: 'A walkthrough of retainer pricing for small agencies.',
      author: 'Synthetic Studio',
      media: {
        kind: 'video',
        thumbnail: 'https://i.ytimg.com/vi/SynWL000001/hqdefault.jpg?sqp=synthetic',
        duration: '12:34',
      },
    });
    expect(second).toMatchObject({ title: 'Sourdough starter basics', text: '', author: 'Kitchen Synthetic' });
    expect(second!.media).toEqual({
      kind: 'video',
      thumbnail: 'https://i.ytimg.com/vi/SynSh000003/hqdefault.jpg',
      duration: '22:05',
    });
    expect(third!.media?.duration).toBe('1:02:05');
  });

  it('leaves context unset so the row derives its list line at render', async () => {
    const { connector } = connect({ first: WL_ONLY });
    const page = await connector.getPage(null, signal);
    for (const item of page.items) {
      expect(item.context).toBeUndefined();
      expect('context' in item).toBe(false);
    }
  });

  it('returns a cursor that carries the Watch Later continuation token', async () => {
    const { connector } = connect({ first: WL_ONLY });
    const page = await connector.getPage(null, signal);
    expect(page.next).not.toBeNull();
    expect(parseCursor(page.next).wl).toBe('WL_TOKEN_PAGE_2');
  });
});

describe('account', () => {
  it('uses the playlist owner text when the page has it', async () => {
    const { connector } = connect();
    expect(await connector.account(signal)).toEqual({ name: 'Synthetic Viewer' });
  });

  it('falls back to the fixed label when the page has no owner text, every time', async () => {
    const { connector } = connect({
      first: () => ({ initialData: { contents: { twoColumnBrowseResultsRenderer: {} } } }),
    });
    expect(await connector.account(signal)).toEqual({ name: 'YouTube account' });
    expect(await connector.account(signal)).toEqual({ name: 'YouTube account' });
  });

  /** A first page with no header owner and a synthetic playlist sidebar naming `title` as the video owner. */
  function sidebarPage(title: string | null) {
    const owner = title === null ? {} : { videoOwnerRenderer: { title: { runs: [{ text: title }] } } };
    return {
      contents: { twoColumnBrowseResultsRenderer: {} },
      sidebar: {
        playlistSidebarRenderer: {
          items: [{ playlistSidebarPrimaryInfoRenderer: {} }, { playlistSidebarSecondaryInfoRenderer: { videoOwner: owner } }],
        },
      },
    };
  }

  it('falls back to the sidebar video owner when the header has no owner text', async () => {
    const { connector } = connect({ first: () => ({ initialData: sidebarPage('Sample Owner') }) });
    expect(await connector.account(signal)).toEqual({ name: 'Sample Owner' });
  });

  it('lets the header owner text win over the sidebar owner', async () => {
    const initialData = {
      ...(WL_FIRST.initialData as Record<string, unknown>),
      ...sidebarPage('Sample Owner'),
      header: (WL_FIRST.initialData as { header: unknown }).header,
    };
    const { connector } = connect({ first: () => ({ initialData }) });
    expect(await connector.account(signal)).toEqual({ name: 'Synthetic Viewer' });
  });

  it('trims the sidebar owner name and accepts exactly 100 characters', async () => {
    const hundred = 'a'.repeat(100);
    const { connector } = connect({ first: () => ({ initialData: sidebarPage(`  ${hundred}  `) }) });
    expect(await connector.account(signal)).toEqual({ name: hundred });
  });

  it('keeps the fixed label when the name is empty, 101 characters or holds a control or format character', async () => {
    const unreadable = ['', '   ', 'a'.repeat(101), 'bad\u0000name', 'bad\u0007name', 'bad​name', 'bad‮name'];
    for (const title of unreadable) {
      const { connector } = connect({ first: () => ({ initialData: sidebarPage(title) }) });
      expect(await connector.account(signal)).toEqual({ name: 'YouTube account' });
    }
  });

  it('keeps the fixed label when the header owner text is unreadable', async () => {
    const header = { playlistHeaderRenderer: { ownerText: { runs: [{ text: 'bad\u0000name' }] } } };
    const { connector } = connect({ first: () => ({ initialData: { ...sidebarPage('Sample Owner'), header } }) });
    expect(await connector.account(signal)).toEqual({ name: 'YouTube account' });
  });

  it('keeps the fixed label when the sidebar has no video owner', async () => {
    const { connector } = connect({ first: () => ({ initialData: sidebarPage(null) }) });
    expect(await connector.account(signal)).toEqual({ name: 'YouTube account' });
  });

  it('reuses the first page it read for the next getPage instead of fetching it again', async () => {
    const { connector, calls } = connect();
    await connector.account(signal);
    await connector.getPage(null, signal);
    expect(calls.filter((call) => call === 'first:WL')).toHaveLength(1);
  });
});

describe('both lists', () => {
  it('reads the top of Watch Later and Liked on every first page', async () => {
    const { connector, calls } = connect();
    await connector.getPage(null, signal);
    expect(calls).toEqual(['first:WL', 'first:LL']);
  });

  it('merges a video found in both lists into one item tagged with each list', async () => {
    const { connector } = connect();
    const page = await connector.getPage(null, signal);
    expect(page.items.map((item) => item.id)).toEqual([
      'youtube:SynWL000001',
      'youtube:SynSh000003',
      'youtube:SynWL000002',
      'youtube:SynLL000001',
    ]);
    const byId = new Map(page.items.map((item) => [item.id, item]));
    expect(byId.get('youtube:SynSh000003')!.lists).toEqual(['watch_later', 'liked']);
    expect(byId.get('youtube:SynWL000001')!.lists).toEqual(['watch_later']);
    expect(byId.get('youtube:SynLL000001')!.lists).toEqual(['liked']);
  });

  it('carries each list continuation token, and the minimal browse context, in the cursor', async () => {
    const { connector } = connect();
    const page = await connector.getPage(null, signal);
    const cursor = parseCursor(page.next);
    expect(cursor.wl).toBe('WL_TOKEN_PAGE_2');
    expect(cursor.ll).toBe('LL_TOKEN_PAGE_2');
    expect(cursor.ctx?.INNERTUBE_CONTEXT?.client).toEqual({
      hl: 'en',
      gl: 'US',
      clientName: 'WEB',
      clientVersion: '2.20260101.00.00',
      visitorData: 'SYNTHETIC_VISITOR_DATA',
    });
    expect(cursor.ctx?.SESSION_INDEX).toBe(0);
    expect(cursor.ctx?.INNERTUBE_CONTEXT_CLIENT_NAME).toBe(1);
    expect(JSON.stringify(cursor)).not.toContain('userAgent');
    expect(page.next!.length).toBeLessThan(8 * 1024);
  });

  it('marks a list without a token done, and ends the walk when both are done', async () => {
    const { connector } = connect({
      first: (list) => stripContinuation(list === 'WL' ? WL_FIRST : LL_FIRST),
    });
    const page = await connector.getPage(null, signal);
    expect(page.items).toHaveLength(4);
    expect(page.next).toBeNull();
    expect(page.partial).toBeUndefined();
  });

  it('keeps walking the list that still has a token when the other one is done', async () => {
    const { connector } = connect({ first: (list) => (list === 'WL' ? stripContinuation(WL_FIRST) : undefined) });
    const cursor = parseCursor((await connector.getPage(null, signal)).next);
    expect(cursor.wl).toBe('done');
    expect(cursor.ll).toBe('LL_TOKEN_PAGE_2');
  });
});

describe('lockupViewModel shape', () => {
  it('parses a lockup page to the same items as the legacy shape', async () => {
    const legacy = await connect({ first: WL_ONLY }).connector.getPage(null, signal);
    const lockup = await connect({ first: (list) => (list === 'WL' ? WL_LOCKUP : EMPTY_LIST) }).connector.getPage(null, signal);
    expect(lockup.items).toHaveLength(3);
    for (const [index, item] of lockup.items.entries()) {
      const twin = legacy.items[index]!;
      expect({ ...item, text: '' }).toEqual({ ...twin, text: '' });
    }
  });

  it('skips a lockup that is not a video and counts it', async () => {
    const page = await connect({ first: (list) => (list === 'WL' ? WL_LOCKUP : EMPTY_LIST) }).connector.getPage(null, signal);
    expect(page.childCount).toBe(4);
    expect(page.skipped).toBe(1);
    expect(parseCursor(page.next).wl).toBe('WL_TOKEN_LOCKUP');
  });

  it('derives the thumbnail from the video id when the lockup gives none', async () => {
    const lockup = JSON.parse(JSON.stringify(WL_LOCKUP)) as typeof WL_LOCKUP;
    const text = JSON.stringify(lockup).replace(/"sources":\[[^\]]*\]/g, '"sources":[]');
    const page = await connect({
      first: (list) => (list === 'WL' ? { initialData: (JSON.parse(text) as FirstFixture).initialData } : EMPTY_LIST),
    }).connector.getPage(null, signal);
    expect(page.items[0]!.media?.thumbnail).toBe('https://i.ytimg.com/vi/SynWL000001/hqdefault.jpg');
  });
});

describe('continuation', () => {
  const ctx = { INNERTUBE_CONTEXT: { client: { clientName: 'WEB', clientVersion: '9' } }, SESSION_INDEX: 0 };
  const cursorFor = (wl: string | null, ll: string | null) => JSON.stringify({ wl, ll, ctx });

  it('reads a browse page from the token and the carried context, and only for that list', async () => {
    const { connector, calls, browseContexts } = connect();
    const page = await connector.getPage(cursorFor('WL_TOKEN_PAGE_2', 'done'), signal);
    expect(calls).toEqual(['browse:WL_TOKEN_PAGE_2']);
    expect(browseContexts[0]).toEqual(ctx);
    expect(page.items.map((item) => item.id)).toEqual(['youtube:SynWL000004', 'youtube:SynWL000005']);
    for (const item of page.items) expect(item.lists).toEqual(['watch_later']);
    expect(page.childCount).toBe(2);
    expect(parseCursor(page.next)).toMatchObject({ wl: 'WL_TOKEN_PAGE_3', ll: 'done' });
  });

  it('walks both lists in one page when both still hold a token', async () => {
    const { connector, calls } = connect();
    const page = await connector.getPage(cursorFor('WL_TOKEN_PAGE_2', 'LL_TOKEN_PAGE_2'), signal);
    expect(calls).toEqual(['browse:WL_TOKEN_PAGE_2', 'browse:LL_TOKEN_PAGE_2']);
    // The stub answers both lists with the same two videos, so they merge into two items.
    expect(page.items.map((item) => item.lists)).toEqual([
      ['watch_later', 'liked'],
      ['watch_later', 'liked'],
    ]);
    expect(parseCursor(page.next)).toMatchObject({ wl: 'WL_TOKEN_PAGE_3', ll: 'WL_TOKEN_PAGE_3' });
  });

  it('falls back to continuationContents when the append action is absent', async () => {
    const { connector } = connect({ browse: () => ({ json: legacyContinuation() }) });
    const page = await connector.getPage(cursorFor('WL_TOKEN_PAGE_2', 'done'), signal);
    expect(page.items.map((item) => item.id)).toEqual(['youtube:SynWL000004', 'youtube:SynWL000005']);
    expect(parseCursor(page.next).wl).toBe('WL_TOKEN_PAGE_3');
  });

  it('ends the list when the page carries no further token', async () => {
    const { connector } = connect({ browse: () => ({ json: stripContinuation(CONTINUATION) }) });
    const page = await connector.getPage(cursorFor('WL_TOKEN_PAGE_2', 'done'), signal);
    expect(page.items).toHaveLength(2);
    expect(page.next).toBeNull();
  });

  it('ends the list when the page repeats the token it was asked for', async () => {
    const { connector } = connect({
      browse: () => ({ json: JSON.parse(JSON.stringify(CONTINUATION).replace('WL_TOKEN_PAGE_3', 'WL_TOKEN_PAGE_2')) }),
    });
    const page = await connector.getPage(cursorFor('WL_TOKEN_PAGE_2', 'done'), signal);
    expect(page.next).toBeNull();
  });

  it('starts over from the top when the cursor is not one this connector wrote', async () => {
    const { connector, calls } = connect();
    await connector.getPage('not json', signal);
    expect(calls).toEqual(['first:WL', 'first:LL']);
  });
});

describe('placeholders and unusable entries', () => {
  it('drops [Private video], [Deleted video] and an entry with no video id, counting them as skipped', async () => {
    const { connector } = connect({ first: (list) => (list === 'WL' ? EMPTY_LIST : undefined) });
    const page = await connector.getPage(null, signal);
    expect(page.items.map((item) => item.id)).toEqual(['youtube:SynSh000003', 'youtube:SynLL000001']);
    expect(page.childCount).toBe(5);
    expect(page.skipped).toBe(3);
  });

  it('does not treat a page made only of placeholders as a format change', async () => {
    const privatePage = pageWith([
      { videoId: 'SynPr000001', title: { simpleText: '[Private video]' } },
      { videoId: 'SynDe000001', title: { simpleText: '[Deleted video]' } },
    ]);
    const { connector } = connect({ first: (list) => (list === 'WL' ? privatePage : EMPTY_LIST) });
    const page = await connector.getPage(null, signal);
    expect(page.items).toEqual([]);
    expect(page.skipped).toBe(2);
  });
});

describe('first-page errors', () => {
  async function firstError(init: Partial<YouTubeFirstPageResult>): Promise<ConnectorError> {
    const { connector } = connect({ first: () => init });
    return rejection(connector.getPage(null, signal));
  }

  it.each([
    ['a redirect', { status: 200, redirected: true, url: 'https://accounts.google.com/ServiceLogin' }],
    ['an opaque redirect (status 0)', { status: 0, initialData: null, ytcfg: null }],
    ['LOGGED_IN false', { ytcfg: { LOGGED_IN: false } }],
    ['a 401', { status: 401 }],
    ['a 403', { status: 403 }],
  ])('maps %s on a first page to auth_required', async (_name, init) => {
    const error = await firstError(init);
    expect(error.kind).toBe('auth_required');
    expect(error.message).not.toBe('youtube-consent');
  });

  it('maps the consent page redirect to auth_required with the consent message', async () => {
    const error = await firstError({
      status: 0,
      redirected: true,
      url: 'https://consent.youtube.com/m?continue=https%3A%2F%2Fwww.youtube.com%2Fplaylist%3Flist%3DWL',
      initialData: null,
      ytcfg: null,
    });
    expect(error.kind).toBe('auth_required');
    expect(error.message).toBe('youtube-consent');
  });

  it('maps 429 to rate_limited and keeps retryAfterSec', async () => {
    const error = await firstError({ status: 429, retryAfterSec: 90 });
    expect(error.kind).toBe('rate_limited');
    expect(error.retryAfterSec).toBe(90);
  });

  it.each([500, 502, 503])('maps %i to network', async (status) => {
    expect((await firstError({ status })).kind).toBe('network');
  });

  it('maps an unexpected status to unknown', async () => {
    expect((await firstError({ status: 404 })).kind).toBe('unknown');
  });

  it('throws schema_changed when the page data envelope is missing', async () => {
    expect((await firstError({ initialData: null })).kind).toBe('schema_changed');
    expect((await firstError({ initialData: {} })).kind).toBe('schema_changed');
  });

  it('throws schema_changed when most entries fail to parse', async () => {
    const broken = pageWith([
      { videoId: 'SynBr000001', title: 5 },
      { videoId: 'SynBr000002', title: 5 },
      { videoId: 'SynBr000003', title: 5 },
      { videoId: 'SynOk000001', title: { simpleText: 'One good one' } },
    ]);
    expect((await firstError(broken)).kind).toBe('schema_changed');
  });

  it('keeps going when a single entry in a larger page fails to parse', async () => {
    const entries = Array.from({ length: 9 }, (_v, n) => ({
      videoId: `SynOk00000${n}`,
      title: { simpleText: `Video ${n}` },
    }));
    const page = pageWith([...entries, { videoId: 'SynBr000001', title: 5 }]);
    const { connector } = connect({ first: (list) => (list === 'WL' ? page : EMPTY_LIST) });
    const result = await connector.getPage(null, signal);
    expect(result.items).toHaveLength(9);
    expect(result.skipped).toBe(1);
  });

  it('throws schema_changed for a non-empty page with no usable entry', async () => {
    const unusable = pageWith([{ title: { simpleText: 'No id' } }, { title: { simpleText: 'Still no id' } }]);
    expect((await firstError(unusable)).kind).toBe('schema_changed');
  });

  it('throws schema_changed for a malformed video id instead of building a url from it', async () => {
    const bad = pageWith([{ videoId: '../../evil', title: { simpleText: 'Not a video id' } }]);
    expect((await firstError(bad)).kind).toBe('schema_changed');
  });
});

describe('continuation refused', () => {
  const ctx = { INNERTUBE_CONTEXT: { client: { clientName: 'WEB' } } };
  const cursorFor = (wl: string | null, ll: string | null) => JSON.stringify({ wl, ll, ctx });

  it.each([
    ['403', { status: 403, json: null }],
    ['400', { status: 400, json: null }],
    ['401', { status: 401, json: null }],
    ['status 0', { status: 0, json: null }],
    ['a redirect', { status: 200, json: null, redirected: true }],
    ['no session cookie', { status: 0, json: null, blocked: 'no-session-cookie' as const }],
    ['continuation off', { status: 0, json: null, blocked: 'disabled' as const }],
  ])('returns a partial page, not an error, when the browse answer is %s', async (_name, answer) => {
    const { connector } = connect({ browse: () => answer });
    const page = await connector.getPage(cursorFor('WL_TOKEN_PAGE_2', 'done'), signal);
    expect(page.items).toEqual([]);
    expect(page.next).toBeNull();
    expect(page.partial).toEqual({ lists: ['watch_later'] });
  });

  it('keeps the other list going when only one is refused, and reports the partial at the end', async () => {
    const { connector, calls } = connect({
      browse: (token) => (token === 'WL_TOKEN_PAGE_2' ? { status: 403, json: null } : undefined),
    });
    const first = await connector.getPage(cursorFor('WL_TOKEN_PAGE_2', 'LL_TOKEN_PAGE_2'), signal);
    expect(first.items.map((item) => item.lists)).toEqual([['liked'], ['liked']]);
    expect(first.partial).toBeUndefined();
    expect(parseCursor(first.next)).toMatchObject({ wl: 'blocked', ll: 'WL_TOKEN_PAGE_3' });

    // The refused list is not asked again in this run; the answer repeats its token, so Liked ends too.
    const second = await connector.getPage(first.next, signal);
    expect(calls.filter((call) => call === 'browse:WL_TOKEN_PAGE_2')).toHaveLength(1);
    expect(second.next).toBeNull();
    expect(second.partial).toEqual({ lists: ['watch_later'] });

    const { connector: last } = connect({ browse: () => ({ json: stripContinuation(CONTINUATION) }) });
    const end = await last.getPage(cursorFor('blocked', 'LL_TOKEN_PAGE_3'), signal);
    expect(end.items).toHaveLength(2);
    expect(end.next).toBeNull();
    expect(end.partial).toEqual({ lists: ['watch_later'] });
  });

  it('names every refused list, in list order', async () => {
    const { connector } = connect({ browse: () => ({ status: 403, json: null }) });
    const page = await connector.getPage(cursorFor('WL_TOKEN_PAGE_2', 'LL_TOKEN_PAGE_2'), signal);
    expect(page.partial).toEqual({ lists: ['watch_later', 'liked'] });
    expect(page.next).toBeNull();
  });

  it('never reports auth_required for a refused continuation, but still maps 429 and 5xx', async () => {
    const limited = connect({ browse: () => ({ status: 429, json: null, retryAfterSec: 30 }) }).connector;
    const rate = await rejection(limited.getPage(cursorFor('WL_TOKEN_PAGE_2', 'done'), signal));
    expect(rate.kind).toBe('rate_limited');
    expect(rate.retryAfterSec).toBe(30);
    const down = connect({ browse: () => ({ status: 503, json: null }) }).connector;
    expect((await rejection(down.getPage(cursorFor('WL_TOKEN_PAGE_2', 'done'), signal))).kind).toBe('network');
  });

  it('throws schema_changed for a 200 browse answer with a broken envelope', async () => {
    const { connector } = connect({ browse: () => ({ json: { error: 'nope' } }) });
    const error = await rejection(connector.getPage(cursorFor('WL_TOKEN_PAGE_2', 'done'), signal));
    expect(error.kind).toBe('schema_changed');
  });

  it('still reports a real logout through the first page of the next run', async () => {
    const { connector } = connect({ first: () => ({ status: 0, redirected: true, initialData: null, ytcfg: null }) });
    expect((await rejection(connector.getPage(null, signal))).kind).toBe('auth_required');
  });

  it('isContinuationRefused is true for exactly the refused answers', () => {
    expect(isContinuationRefused({ status: 403 })).toBe(true);
    expect(isContinuationRefused({ status: 400 })).toBe(true);
    expect(isContinuationRefused({ status: 401 })).toBe(true);
    expect(isContinuationRefused({ status: 0 })).toBe(true);
    expect(isContinuationRefused({ status: 200, redirected: true })).toBe(true);
    expect(isContinuationRefused({ status: 0, blocked: 'no-session-cookie' })).toBe(true);
    expect(isContinuationRefused({ status: 200, blocked: 'disabled' })).toBe(true);
    expect(isContinuationRefused({ status: 200 })).toBe(false);
    expect(isContinuationRefused({ status: 429 })).toBe(false);
    expect(isContinuationRefused({ status: 500 })).toBe(false);
    expect(isContinuationRefused({ status: 404 })).toBe(false);
  });
});

describe('approximate posted dates', () => {
  const DAY = 86_400_000;
  const byId = (items: { id: string }[]) => new Map(items.map((item) => [item.id, item]));

  it('turns the list age text into a posted date, for the legacy and the lockup shape', async () => {
    const legacy = byId((await connect({ first: WL_ONLY }).connector.getPage(null, signal)).items);
    expect(legacy.get('youtube:SynWL000001')).toMatchObject({ dateKind: 'posted', sortDate: NOW - 21 * DAY });
    expect(legacy.get('youtube:SynSh000003')).toMatchObject({ dateKind: 'posted', sortDate: NOW - 150 * DAY });
    expect(legacy.get('youtube:SynWL000002')).toMatchObject({ dateKind: 'posted', sortDate: NOW - 365 * DAY });
    const lockup = byId(
      (await connect({ first: (list) => (list === 'WL' ? WL_LOCKUP : EMPTY_LIST) }).connector.getPage(null, signal)).items,
    );
    expect(lockup.get('youtube:SynWL000001')).toMatchObject({ dateKind: 'posted', sortDate: NOW - 21 * DAY });
  });

  it('reads a streamed age on a continuation page', async () => {
    const { connector } = connect();
    const page = await connector.getPage(JSON.stringify({ wl: 'WL_TOKEN_PAGE_2', ll: 'done' }), signal);
    const items = byId(page.items);
    expect(items.get('youtube:SynWL000004')).toMatchObject({ dateKind: 'posted', sortDate: NOW - 4 * DAY });
    expect(items.get('youtube:SynWL000005')).toMatchObject({ dateKind: 'posted', sortDate: NOW - 60 * DAY });
  });

  it('falls back to the first-seen time with dateKind saved when the text does not parse', async () => {
    const page = pageWith([
      { videoId: 'SynNo000001', title: { simpleText: 'No age text' } },
      { videoId: 'SynDe000002', title: { simpleText: 'German age' }, videoInfo: { simpleText: '12 Aufrufe • vor 3 Wochen' } },
      { videoId: 'SynPm000003', title: { simpleText: 'A premiere' }, videoInfo: { runs: [{ text: 'Premieres in 2 days' }] } },
    ]);
    const { connector } = connect({ first: (list) => (list === 'WL' ? page : EMPTY_LIST) });
    const result = await connector.getPage(null, signal);
    expect(result.items).toHaveLength(3);
    for (const item of result.items) expect(item).toMatchObject({ dateKind: 'saved', sortDate: NOW });
  });

  it('reads the age out of a single simpleText that joins views and age', async () => {
    const page = pageWith([
      { videoId: 'SynJn000001', title: { simpleText: 'Joined text' }, videoInfo: { simpleText: '12K views • 2 days ago' } },
    ]);
    const { connector } = connect({ first: (list) => (list === 'WL' ? page : EMPTY_LIST) });
    const [item] = (await connector.getPage(null, signal)).items;
    expect(item).toMatchObject({ dateKind: 'posted', sortDate: NOW - 2 * DAY });
  });

  it('uses the posted date of a video that has one in either list', async () => {
    const undated = pageWith([{ videoId: 'SynSh000003', title: { simpleText: 'Shared' } }]);
    const { connector } = connect({ first: (list) => (list === 'WL' ? undated : undefined) });
    const page = await connector.getPage(null, signal);
    expect(byId(page.items).get('youtube:SynSh000003')).toMatchObject({
      dateKind: 'posted',
      sortDate: NOW - 150 * DAY,
      lists: ['watch_later', 'liked'],
    });
  });
});
