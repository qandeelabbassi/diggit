import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createRedditConnector } from '@/connectors/reddit';
import { REDDIT_WEB_ORIGIN } from '@/connectors/reddit/normalize';
import { ConnectorError, type RawResponse, type Transport } from '@/connectors/types';

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/reddit/${name}`, import.meta.url), 'utf8');
}

const ME = fixture('me.json');
const SAVED = fixture('saved-page.json');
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

  it('turns a recorded page into reddit:t3_/t1_ items and counts the unknown child', async () => {
    const { page, byId } = await load();
    expect(page.items).toHaveLength(7);
    expect([...byId.keys()]).toEqual([
      'reddit:t3_aaa111',
      'reddit:t3_bbb222',
      'reddit:t1_ccc333',
      'reddit:t3_ddd444',
      'reddit:t1_eee555',
      'reddit:t3_fff666',
      'reddit:t3_ggg777',
    ]);
    expect(page.childCount).toBe(8);
    expect(page.skipped).toBe(1);
    expect(page.next).toBeNull();
    for (const item of page.items) {
      expect(item.platform).toBe('reddit');
      expect(item.dateKind).toBe('posted');
    }
  });

  it('maps a text post: title, markdown-lightened text, author, subreddit, posted date', async () => {
    const { byId } = await load();
    expect(byId.get('reddit:t3_aaa111')).toEqual({
      id: 'reddit:t3_aaa111',
      platform: 'reddit',
      kind: 'post',
      title: 'How we price retainers for small agencies',
      text: 'We moved to value-based pricing after reading this guide. quote line Heading Second paragraph with gaps.',
      author: 'pricing_person',
      context: 'agency',
      url: `${REDDIT_WEB_ORIGIN}/r/agency/comments/aaa111/how_we_price_retainers/`,
      dateKind: 'posted',
      sortDate: 1_700_000_000_600,
      nsfw: false,
    });
  });

  it('keeps a link post with an empty selftext as title-only', async () => {
    const { byId } = await load();
    const item = byId.get('reddit:t3_bbb222');
    expect(item?.kind).toBe('post');
    expect(item?.title).toBe('A link post with no body');
    expect(item?.text).toBe('');
  });

  it('uses the parent post title as a comment title and the body as its text', async () => {
    const { byId } = await load();
    const comment = byId.get('reddit:t1_ccc333');
    expect(comment).toMatchObject({
      kind: 'comment',
      title: 'Freelance pricing megathread',
      text: 'Use a flat retainer, then add scope clauses.',
      context: 'freelance',
      author: 'commenter_one',
    });
  });

  it('drops [removed] and [deleted] bodies to empty text without crashing', async () => {
    const { byId } = await load();
    expect(byId.get('reddit:t3_ddd444')?.text).toBe('');
    expect(byId.get('reddit:t3_ddd444')?.title).toBe('Post whose body was removed');
    const deleted = byId.get('reddit:t1_eee555');
    expect(deleted?.text).toBe('');
    expect(deleted?.title).toBe('A thread with a deleted comment');
  });

  it('keeps a [deleted] author as stored text', async () => {
    const { byId } = await load();
    expect(byId.get('reddit:t3_fff666')?.author).toBe('[deleted]');
    expect(byId.get('reddit:t3_fff666')?.text).toBe('The body survived the account deletion.');
  });

  it('carries the NSFW flag', async () => {
    const { byId } = await load();
    expect(byId.get('reddit:t3_ggg777')?.nsfw).toBe(true);
    expect(byId.get('reddit:t3_aaa111')?.nsfw).toBe(false);
  });

  it('rounds created_utc float seconds to integer milliseconds', async () => {
    const { byId } = await load();
    expect(byId.get('reddit:t3_aaa111')?.sortDate).toBe(1_700_000_000_600);
    expect(Number.isInteger(byId.get('reddit:t3_aaa111')?.sortDate)).toBe(true);
    expect(byId.get('reddit:t3_bbb222')?.sortDate).toBe(1_700_000_100_000);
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
      `${ORIGIN}/user/diggit_tester/saved.json?limit=100&raw_json=1`,
      `${ORIGIN}/user/diggit_tester/saved.json?limit=100&raw_json=1&after=t3_aaa111`,
    ]);
  });

  it('returns the listing cursor as next', async () => {
    const withAfter = SAVED.replace('"after": null', '"after": "t3_ggg777"');
    const { transport } = stubTransport((url) =>
      url.includes('saved.json') ? { body: withAfter } : undefined,
    );
    const page = await createRedditConnector({ origin: ORIGIN, transport }).getPage(null, signal);
    expect(page.next).toBe('t3_ggg777');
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
    // 1 broken child among 8 (12.5%) stays under the failure share.
    page.data.children.push({ kind: 't3', data: { name: 't3_broken' } });
    const result = await getPageWith(JSON.stringify({ ...page, data: { ...page.data, after: null } }));
    expect(result.items).toHaveLength(7);
    expect(result.skipped).toBe(2);
    expect(result.childCount).toBe(9);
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
    expect(result.items.map((item) => item.id)).not.toContain('reddit:t3_aaa111');
    expect(result.skipped).toBe(2);
  });

  it('never stores more than 10,000 characters of text', async () => {
    const page = JSON.parse(SAVED) as { data: { children: { data: { selftext: string } }[] } };
    page.data.children[0]!.data.selftext = 'word '.repeat(20_000);
    const result = await getPageWith(JSON.stringify(page));
    expect(result.items[0]!.text.length).toBeLessThanOrEqual(10_000);
  });
});
