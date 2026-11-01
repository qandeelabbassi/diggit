import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createRedditConnector } from '@/connectors/reddit';
import { lightenMarkdown, REDDIT_WEB_ORIGIN } from '@/connectors/reddit/normalize';
import { ConnectorError, type RawResponse, type Transport } from '@/connectors/types';

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/reddit/${name}`, import.meta.url), 'utf8');
}

const ME = fixture('me.json');
const SAVED = fixture('saved-page.json');
const MORE = fixture('saved-page-more.json');
const PAST_END = fixture('past-end.json');
const LOGGED_OUT = fixture('logged-out.html');
const USER = (JSON.parse(ME) as { data: { name: string } }).data.name;

interface RecordedChild {
  kind: string;
  data: {
    name: string;
    title: string;
    selftext: string;
    body: string;
    link_title: string;
    author: string;
    subreddit: string;
    permalink: string;
    created_utc: number;
  };
}
const SAVED_CHILDREN = (JSON.parse(SAVED) as { data: { children: RecordedChild[] } }).data.children;
const ITEM_COUNT = SAVED_CHILDREN.filter((child) => child.kind !== 't5').length;
const ORIGIN = 'http://127.0.0.1:4567';

interface ResponseInit {
  status?: number;
  body?: string;
  contentType?: string;
  redirected?: boolean;
  url?: string;
  headers?: Record<string, string>;
}

function response(url: string, init: ResponseInit = {}): RawResponse {
  const headers = Object.fromEntries(
    Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    status: init.status ?? 200,
    url: init.url ?? url,
    redirected: init.redirected ?? false,
    contentType: init.contentType ?? 'application/json; charset=UTF-8',
    header: (name) => headers[name.toLowerCase()] ?? null,
    text: async () => init.body ?? '',
  };
}

type Handler = (url: string) => ResponseInit | undefined;

/** Stub Transport that records every requested URL and serves the fixtures by default. */
function stubTransport(handler: Handler = () => undefined): { transport: Transport; requests: string[] } {
  const requests: string[] = [];
  const transport: Transport = {
    async get(url) {
      requests.push(url);
      const custom = handler(url);
      if (custom) return response(url, custom);
      if (url.includes('/api/me.json')) return response(url, { body: ME });
      return response(url, { body: SAVED });
    },
  };
  return { transport, requests };
}

const signal = new AbortController().signal;

async function rejection(promise: Promise<unknown>): Promise<ConnectorError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ConnectorError);
    return error as ConnectorError;
  }
  throw new Error('expected the promise to reject');
}

describe('createRedditConnector getPage', () => {
  async function load() {
    const { transport, requests } = stubTransport();
    const connector = createRedditConnector({ origin: ORIGIN, transport });
    const page = await connector.getPage(null, signal);
    const byId = new Map(page.items.map((item) => [item.id, item]));
    return { page, byId, requests };
  }

  // The fixtures are sanitised live recordings (02-05/02-06): real field shapes, no real values.
  // Four children are synthetic because the live account had none: an NSFW post, a [removed]
  // post body, a [removed] comment body and an unknown-kind (t5) child.
  it('turns a recorded page into reddit:t3_/t1_ items and counts the unknown child', async () => {
    const { page, byId } = await load();
    expect(page.items).toHaveLength(ITEM_COUNT);
    expect([...byId.keys()]).toEqual(
      SAVED_CHILDREN.filter((child) => child.kind !== 't5').map((child) => `reddit:${child.data.name}`),
    );
    expect(page.childCount).toBe(SAVED_CHILDREN.length);
    expect(page.skipped).toBe(1);
    expect(page.next).toBeNull();
    for (const item of page.items) {
      expect(item.platform).toBe('reddit');
      expect(item.dateKind).toBe('posted');
    }
  });

  it('maps a text post: title, markdown-lightened text, author, subreddit, posted date', async () => {
    const { byId } = await load();
    const raw = SAVED_CHILDREN[0]!.data;
    const item = byId.get(`reddit:${raw.name}`)!;
    expect(item).toEqual({
      id: `reddit:${raw.name}`,
      platform: 'reddit',
      kind: 'post',
      title: raw.title,
      text: raw.selftext.replace(/\s+/g, ' ').trim(),
      author: raw.author,
      context: raw.subreddit,
      url: `${REDDIT_WEB_ORIGIN}${raw.permalink}`,
      dateKind: 'posted',
      sortDate: Math.round(raw.created_utc * 1000),
      nsfw: false,
    });
    expect(item.text.length).toBeGreaterThan(0);
  });

  it('keeps link, crosspost, gallery and video posts with an empty selftext as title-only', async () => {
    const { byId } = await load();
    for (const raw of SAVED_CHILDREN.slice(1, 6)) {
      const item = byId.get(`reddit:${raw.data.name}`);
      expect(item?.kind).toBe('post');
      expect(item?.title).toBe(raw.data.title);
      expect(item?.text).toBe('');
    }
  });

  it('keeps the longest recorded title whole', async () => {
    const { byId } = await load();
    const longest = SAVED_CHILDREN.slice(1, 6).reduce((a, b) => (b.data.title.length > a.data.title.length ? b : a));
    expect(longest.data.title.length).toBeGreaterThan(250);
    expect(byId.get(`reddit:${longest.data.name}`)?.title).toBe(longest.data.title);
  });

  it('uses the parent post title as a comment title and the body as its text', async () => {
    const { byId } = await load();
    const raw = SAVED_CHILDREN.find((child) => child.kind === 't1')!.data;
    const comment = byId.get(`reddit:${raw.name}`)!;
    expect(comment.kind).toBe('comment');
    expect(comment.title).toBe(raw.link_title);
    expect(comment.context).toBe(raw.subreddit);
    expect(comment.text).toBe(raw.body.replace(/\s+/g, ' ').trim().slice(0, 10_000));
  });

  it('drops [removed] bodies to empty text without crashing', async () => {
    const { byId } = await load();
    expect(byId.get('reddit:t3_synrem01')?.text).toBe('');
    expect(byId.get('reddit:t3_synrem01')?.title).toBeTruthy();
    expect(byId.get('reddit:t1_synrem02')?.text).toBe('');
    expect(byId.get('reddit:t1_synrem02')?.title).toBeTruthy();
  });

  it('keeps a [deleted] author as stored text, for a post and for a comment', async () => {
    const { byId } = await load();
    const deleted = SAVED_CHILDREN.filter((child) => child.data.author === '[deleted]');
    expect(deleted.map((child) => child.kind).sort()).toEqual(['t1', 't3']);
    for (const raw of deleted) expect(byId.get(`reddit:${raw.data.name}`)?.author).toBe('[deleted]');
  });

  it('carries the NSFW flag', async () => {
    const { byId } = await load();
    expect(byId.get('reddit:t3_synnsfw1')?.nsfw).toBe(true);
    expect(byId.get(`reddit:${SAVED_CHILDREN[0]!.data.name}`)?.nsfw).toBe(false);
  });

  it('rounds created_utc float seconds to integer milliseconds', async () => {
    const withFloat = SAVED.replace(/"created_utc": (\d+)(,)/, '"created_utc": $1.6$2');
    const { transport } = stubTransport((url) => (url.includes('saved.json') ? { body: withFloat } : undefined));
    const page = await createRedditConnector({ origin: ORIGIN, transport }).getPage(null, signal);
    const first = page.items[0]!;
    expect(Number.isInteger(first.sortDate)).toBe(true);
    expect(first.sortDate % 1000).toBe(600);
  });

  it('builds item urls from the fixed web origin, never the injected origin', async () => {
    const { page } = await load();
    for (const item of page.items) {
      expect(item.url.startsWith(`${REDDIT_WEB_ORIGIN}/`)).toBe(true);
      expect(item.url).not.toContain('127.0.0.1');
    }
  });

  it('produces no thumbnail, preview or media field', async () => {
    const { page } = await load();
    const allowed = new Set([
      'id', 'platform', 'kind', 'title', 'text', 'author', 'context', 'url', 'dateKind', 'sortDate', 'nsfw',
    ]);
    for (const item of page.items) {
      for (const key of Object.keys(item)) expect(allowed.has(key)).toBe(true);
    }
  });

  it('requests me.json then the saved listing with limit, raw_json and the cursor', async () => {
    const { transport, requests } = stubTransport();
    const connector = createRedditConnector({ origin: ORIGIN, transport });
    await connector.getPage(null, signal);
    await connector.getPage('t3_aaa111', signal);
    expect(requests).toEqual([
      `${ORIGIN}/api/me.json`,
      `${ORIGIN}/user/${USER}/saved.json?limit=100&raw_json=1`,
      `${ORIGIN}/user/${USER}/saved.json?limit=100&raw_json=1&after=t3_aaa111`,
    ]);
  });

  it('returns the listing cursor as next', async () => {
    const withAfter = SAVED.replace('"after": null', '"after": "t3_0006rg"');
    const { transport } = stubTransport((url) =>
      url.includes('saved.json') ? { body: withAfter } : undefined,
    );
    const page = await createRedditConnector({ origin: ORIGIN, transport }).getPage(null, signal);
    expect(page.next).toBe('t3_0006rg');
  });
});

describe('every recorded fixture', () => {
  it('parses a page that carries a next cursor', async () => {
    const { transport } = stubTransport((url) => (url.includes('saved.json') ? { body: MORE } : undefined));
    const page = await createRedditConnector({ origin: ORIGIN, transport }).getPage(null, signal);
    expect(page.items).toHaveLength(3);
    expect(page.skipped).toBe(0);
    expect(page.next).toMatch(/^t3_[a-z0-9]+$/);
  });

  it('parses the end-of-list page as empty with no cursor', async () => {
    const { transport } = stubTransport((url) => (url.includes('saved.json') ? { body: PAST_END } : undefined));
    const page = await createRedditConnector({ origin: ORIGIN, transport }).getPage(null, signal);
    expect(page.items).toEqual([]);
    expect(page.next).toBeNull();
  });

  it('parses me.json into a valid account name', async () => {
    const { transport } = stubTransport();
    expect(await createRedditConnector({ origin: ORIGIN, transport }).account(signal)).toEqual({ name: USER });
  });

  it('classifies the recorded logged-out 403 HTML as auth_required for me.json and saved.json', async () => {
    const loggedOut = { status: 403, contentType: 'text/html', body: LOGGED_OUT, headers: { 'Retry-After': '0' } };
    const meError = await rejection(
      createRedditConnector({ origin: ORIGIN, transport: stubTransport(() => loggedOut).transport }).account(signal),
    );
    expect(meError.kind).toBe('auth_required');
    expect(meError.status).toBe(403);
    const savedTransport = stubTransport((url) => (url.includes('saved.json') ? loggedOut : undefined)).transport;
    const savedError = await rejection(
      createRedditConnector({ origin: ORIGIN, transport: savedTransport }).getPage(null, signal),
    );
    expect(savedError.kind).toBe('auth_required');
  });
});

describe('schema_changed (SYNC-05)', () => {
  async function getPageWith(body: string) {
    const { transport } = stubTransport((url) => (url.includes('saved.json') ? { body } : undefined));
    return createRedditConnector({ origin: ORIGIN, transport }).getPage(null, signal);
  }

  it('throws schema_changed when the envelope fails zod', async () => {
    const error = await rejection(getPageWith(JSON.stringify({ kind: 'Listing', data: { children: 'nope' } })));
    expect(error.kind).toBe('schema_changed');
  });

  it('throws schema_changed for a JSON body that is not a Listing', async () => {
    const error = await rejection(getPageWith(JSON.stringify({ error: 404 })));
    expect(error.kind).toBe('schema_changed');
  });

  it('throws schema_changed for a 200 JSON content-type with an unparseable body', async () => {
    const error = await rejection(getPageWith('{not json'));
    expect(error.kind).toBe('schema_changed');
  });

  it('skips one malformed child and counts it, without failing the page', async () => {
    const page = JSON.parse(SAVED) as { data: { children: unknown[] } };
    // 1 broken child among the recorded page stays under the failure share.
    page.data.children.push({ kind: 't3', data: { name: 't3_broken' } });
    const result = await getPageWith(JSON.stringify({ ...page, data: { ...page.data, after: null } }));
    expect(result.items).toHaveLength(ITEM_COUNT);
    expect(result.skipped).toBe(2);
    expect(result.childCount).toBe(SAVED_CHILDREN.length + 1);
  });

  it('throws schema_changed when most known-kind children fail to parse', async () => {
    const broken = [1, 2, 3].map((n) => ({ kind: 't3', data: { name: `t3_x${n}`, title: 5 } }));
    const error = await rejection(
      getPageWith(JSON.stringify({ kind: 'Listing', data: { after: null, children: broken } })),
    );
    expect(error.kind).toBe('schema_changed');
  });

  it('treats a permalink that does not start with / as a child parse failure', async () => {
    const page = JSON.parse(SAVED) as { data: { children: { data: { permalink: string } }[] } };
    page.data.children[0]!.data.permalink = 'https://evil.invalid/x';
    const result = await getPageWith(JSON.stringify(page));
    expect(result.items.map((item) => item.id)).not.toContain(`reddit:${SAVED_CHILDREN[0]!.data.name}`);
    expect(result.skipped).toBe(2);
  });

  it('never stores more than 10,000 characters of text', async () => {
    const page = JSON.parse(SAVED) as { data: { children: { data: { selftext: string } }[] } };
    page.data.children[0]!.data.selftext = 'word '.repeat(20_000);
    const result = await getPageWith(JSON.stringify(page));
    expect(result.items[0]!.text.length).toBeLessThanOrEqual(10_000);
  });
});

describe('error classification', () => {
  async function savedError(init: ResponseInit): Promise<ConnectorError> {
    const { transport } = stubTransport((url) => (url.includes('saved.json') ? init : undefined));
    const connector = createRedditConnector({ origin: ORIGIN, transport });
    return rejection(connector.getPage(null, signal));
  }

  it('treats a 200 JSON response as ok', async () => {
    const { transport } = stubTransport();
    const page = await createRedditConnector({ origin: ORIGIN, transport }).getPage(null, signal);
    expect(page.items.length).toBeGreaterThan(0);
  });

  it('maps a redirect to /login to auth_required', async () => {
    const error = await savedError({
      status: 200,
      redirected: true,
      url: 'https://www.reddit.com/login/?dest=x',
      contentType: 'text/html; charset=utf-8',
      body: '<html></html>',
    });
    expect(error.kind).toBe('auth_required');
  });

  it('maps a redirect to /login to auth_required even when the content type says JSON', async () => {
    const error = await savedError({ redirected: true, url: 'https://www.reddit.com/login', body: '{}' });
    expect(error.kind).toBe('auth_required');
  });

  it('maps a 200 text/html response to auth_required, not schema_changed', async () => {
    const error = await savedError({ status: 200, contentType: 'text/html; charset=utf-8', body: '<html>' });
    expect(error.kind).toBe('auth_required');
  });

  it.each([401, 403])('maps %i to auth_required and keeps the status', async (status) => {
    const error = await savedError({ status, contentType: 'text/html', headers: { 'Retry-After': '0' } });
    expect(error.kind).toBe('auth_required');
    expect(error.status).toBe(status);
  });

  it('maps 429 to rate_limited with retryAfterSec from Retry-After', async () => {
    const error = await savedError({ status: 429, headers: { 'Retry-After': '120' } });
    expect(error.kind).toBe('rate_limited');
    expect(error.status).toBe(429);
    expect(error.retryAfterSec).toBe(120);
  });

  it('maps 429 without a usable Retry-After to rate_limited with no retryAfterSec', async () => {
    const missing = await savedError({ status: 429 });
    expect(missing.kind).toBe('rate_limited');
    expect(missing.retryAfterSec).toBeUndefined();
    const dated = await savedError({ status: 429, headers: { 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' } });
    expect(dated.retryAfterSec).toBeUndefined();
  });

  it('keeps a Retry-After of 0 as 0 (the engine treats it as absent)', async () => {
    const error = await savedError({ status: 429, headers: { 'Retry-After': '0' } });
    expect(error.retryAfterSec).toBe(0);
  });

  it.each([500, 502, 503])('maps %i to network', async (status) => {
    const error = await savedError({ status, contentType: 'text/html' });
    expect(error.kind).toBe('network');
    expect(error.status).toBe(status);
  });

  it.each([404, 410])('maps %i to unknown', async (status) => {
    const error = await savedError({ status });
    expect(error.kind).toBe('unknown');
    expect(error.status).toBe(status);
  });

  it('classifies a failing me.json the same way and makes no saved.json request', async () => {
    const { transport, requests } = stubTransport((url) =>
      url.includes('/api/me.json') ? { status: 403, contentType: 'text/html' } : undefined,
    );
    const error = await rejection(createRedditConnector({ origin: ORIGIN, transport }).account(signal));
    expect(error.kind).toBe('auth_required');
    expect(requests).toEqual([`${ORIGIN}/api/me.json`]);
  });

  it('treats a logged-out empty-object me.json as auth_required', async () => {
    const { transport } = stubTransport((url) => (url.includes('/api/me.json') ? { body: '{}' } : undefined));
    const error = await rejection(createRedditConnector({ origin: ORIGIN, transport }).account(signal));
    expect(error.kind).toBe('auth_required');
  });
});

describe('account name safety', () => {
  function meWith(name: string): Handler {
    return (url) =>
      url.includes('/api/me.json') ? { body: JSON.stringify({ kind: 't2', data: { name } }) } : undefined;
  }

  it('returns a valid name', async () => {
    const { transport } = stubTransport();
    expect(await createRedditConnector({ origin: ORIGIN, transport }).account(signal)).toEqual({
      name: USER,
    });
  });

  it.each(['a', 'bad name!', 'x'.repeat(21), '../admin', 'name/../x', ''])(
    'rejects %j before any saved.json request',
    async (name) => {
      const { transport, requests } = stubTransport(meWith(name));
      const connector = createRedditConnector({ origin: ORIGIN, transport });
      const error = await rejection(connector.getPage(null, signal));
      expect(error.kind).toBe('unknown');
      expect(requests.every((url) => !url.includes('saved.json'))).toBe(true);
    },
  );

  it('rejects an invalid name from account() directly', async () => {
    const { transport } = stubTransport(meWith('bad name!'));
    const error = await rejection(createRedditConnector({ origin: ORIGIN, transport }).account(signal));
    expect(error.kind).toBe('unknown');
  });

  it('never lets a cursor reach the URL unencoded', async () => {
    const { transport, requests } = stubTransport();
    await createRedditConnector({ origin: ORIGIN, transport }).getPage('t3_a&limit=1000#x', signal);
    expect(requests.at(-1)).toBe(
      `${ORIGIN}/user/${USER}/saved.json?limit=100&raw_json=1&after=t3_a%26limit%3D1000%23x`,
    );
  });

  it('builds the saved URL from exactly the validated name', async () => {
    // The username regex admits only [A-Za-z0-9_-], so encodeURIComponent is a no-op for a
    // valid name; this pins the URL shape for a mixed-case name with - and _.
    const { transport, requests } = stubTransport(meWith('Some-User_1'));
    await createRedditConnector({ origin: ORIGIN, transport }).getPage(null, signal);
    expect(requests.at(-1)).toBe(`${ORIGIN}/user/Some-User_1/saved.json?limit=100&raw_json=1`);
  });
});

describe('per-child failure share and rate hints (SYNC-05)', () => {
  const GOOD = SAVED_CHILDREN.find((child) => child.kind === 't3')!;
  const good = (n: number) => ({ ...GOOD, data: { ...GOOD.data, name: `t3_good${n}` } });
  const bad = (n: number) => ({ kind: 't3', data: { name: `t3_bad${n}`, title: 5 } });

  async function pageOf(children: unknown[], headers?: Record<string, string>) {
    const body = JSON.stringify({ kind: 'Listing', data: { after: null, children } });
    const { transport } = stubTransport((url) =>
      url.includes('saved.json') ? { body, ...(headers ? { headers } : {}) } : undefined,
    );
    return createRedditConnector({ origin: ORIGIN, transport }).getPage(null, signal);
  }

  it('exactly 20% failing skips those children and writes the rest', async () => {
    const page = await pageOf([good(1), good(2), good(3), good(4), bad(1)]);
    expect(page.items).toHaveLength(4);
    expect(page.skipped).toBe(1);
    expect(page.childCount).toBe(5);
  });

  it('more than 20% failing is schema_changed', async () => {
    const error = await rejection(pageOf([good(1), good(2), good(3), bad(1), bad(2)]));
    expect(error.kind).toBe('schema_changed');
  });

  it('every child of a non-empty page failing is schema_changed', async () => {
    const error = await rejection(pageOf([bad(1)]));
    expect(error.kind).toBe('schema_changed');
    const unknownOnly = await rejection(pageOf([{ kind: 't5', data: {} }]));
    expect(unknownOnly.kind).toBe('schema_changed');
  });

  it('an empty page is not a failure', async () => {
    const page = await pageOf([]);
    expect(page.items).toEqual([]);
    expect(page.skipped).toBe(0);
  });

  it('fills rateHint from x-ratelimit-remaining and x-ratelimit-reset when both parse', async () => {
    const page = await pageOf([good(1)], { 'x-ratelimit-remaining': '1.0', 'x-ratelimit-reset': '30' });
    expect(page.rateHint).toEqual({ remaining: 1, resetSec: 30 });
  });

  it('leaves rateHint unset when a header is missing or junk', async () => {
    expect((await pageOf([good(1)])).rateHint).toBeUndefined();
    expect((await pageOf([good(1)], { 'x-ratelimit-remaining': '1' })).rateHint).toBeUndefined();
    expect(
      (await pageOf([good(1)], { 'x-ratelimit-remaining': 'abc', 'x-ratelimit-reset': '30' })).rateHint,
    ).toBeUndefined();
    expect(
      (await pageOf([good(1)], { 'x-ratelimit-remaining': '1', 'x-ratelimit-reset': '-5' })).rateHint,
    ).toBeUndefined();
  });
});

describe('lightenMarkdown on hostile input (WR-01)', () => {
  it('finishes quickly on tens of thousands of unclosed link openers', () => {
    for (const hostile of ['['.repeat(40_000), '[x]('.repeat(10_000)]) {
      const started = performance.now();
      lightenMarkdown(hostile);
      expect(performance.now() - started).toBeLessThan(1000);
    }
  });

  it('still strips ordinary links and images down to their label', () => {
    expect(lightenMarkdown('see [the docs](https://example.invalid/a) and ![pic](https://x.invalid/p.png)')).toBe(
      'see the docs and pic',
    );
  });
});
