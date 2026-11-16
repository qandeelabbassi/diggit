import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createXConnector, xAccountExtract, xScrollLastIntoView } from '@/connectors/x';
import { X_WEB_ORIGIN } from '@/connectors/x/normalize';
import { ConnectorError, type CapturedResponse, type CaptureSession } from '@/connectors/types';

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/x/${name}`, import.meta.url), 'utf8');
}

const PAGE = fixture('bookmarks-page.json');
const BOOKMARKS_URL = 'https://x.com/i/api/graphql/synthetic-id/Bookmarks?variables=%7B%7D';
const SIGNAL = new AbortController().signal;

type NextResult = Awaited<ReturnType<CaptureSession['next']>>;

interface FakeSession extends CaptureSession {
  opens: number;
  nextCalls: number[];
}

/** A scripted capture session: `next` answers from a handler of the requested `afterSeq`. */
function fakeSession(
  handler: (afterSeq: number) => NextResult,
  options: { epoch?: number; account?: string | null } = {},
): FakeSession {
  const session: FakeSession = {
    opens: 0,
    nextCalls: [],
    open: async () => {
      session.opens += 1;
      return { epoch: options.epoch ?? 1, account: options.account ?? null };
    },
    next: async (afterSeq) => {
      session.nextCalls.push(afterSeq);
      return handler(afterSeq);
    },
  };
  return session;
}

function captured(text: string, seq = 1, status = 200): { response: CapturedResponse } {
  return { response: { seq, url: BOOKMARKS_URL, status, text } };
}

interface ParsedTweet {
  rest_id: string;
  core: { user_results: { result: { core: { screen_name: string } } } };
}
const PAGE_TWEETS = (
  JSON.parse(PAGE) as {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: {
            entries: { content: { entryType: string; itemContent?: { tweet_results: { result: ParsedTweet } } } }[];
          }[];
        };
      };
    };
  }
).data.bookmark_timeline_v2.timeline.instructions[0]!.entries
  .filter((entry) => entry.content.entryType === 'TimelineTimelineItem')
  .map((entry) => entry.content.itemContent!.tweet_results.result);

describe('createXConnector: one captured Bookmarks response', () => {
  it('turns a captured page into x:<tweetId> items with a cursor that carries the epoch and seq', async () => {
    const session = fakeSession(() => captured(PAGE));
    const connector = createXConnector({ session });

    const page = await connector.getPage(null, SIGNAL);

    expect(session.nextCalls).toEqual([0]);
    expect(page.items).toHaveLength(20);
    expect(PAGE_TWEETS).toHaveLength(20);
    const first = page.items[0]!;
    const source = PAGE_TWEETS[0]!;
    const handle = source.core.user_results.result.core.screen_name;
    expect(first.id).toBe(`x:${source.rest_id}`);
    expect(first.platform).toBe('x');
    expect(first.url).toBe(`${X_WEB_ORIGIN}/${handle}/status/${source.rest_id}`);
    expect(first.dateKind).toBe('posted');
    expect(first.sortDate).toBe(Date.parse('Wed Oct 10 20:19:24 +0000 2018'));
    expect(page.childCount).toBe(20);
    expect(page.skipped).toBe(0);
    expect(page.next).toMatch(/^1:1:[0-9a-z]+$/);
    expect(page.exhausted).not.toBe(true);
  });

  it('opens the session once for account() and getPage together', async () => {
    const session = fakeSession(() => captured(PAGE), { account: '@someone' });
    const connector = createXConnector({ session });

    expect(await connector.account(SIGNAL)).toEqual({ name: '@someone' });
    await connector.getPage(null, SIGNAL);
    await connector.account(SIGNAL);

    expect(session.opens).toBe(1);
  });

  it('shows a bare handle as @handle and falls back to the fixed label otherwise', async () => {
    const cases: [string | null, string][] = [
      ['@alice_1', '@alice_1'],
      ['alice_1', '@alice_1'],
      [null, 'X account'],
      ['Alice Example', 'X account'],
      ['@waytoolonghandlename', 'X account'],
    ];
    for (const [read, expected] of cases) {
      const connector = createXConnector({ session: fakeSession(() => captured(PAGE), { account: read }) });
      expect(await connector.account(SIGNAL)).toEqual({ name: expected });
      // Asking again never alternates.
      expect(await connector.account(SIGNAL)).toEqual({ name: expected });
    }
  });

  it('starts from seq 0 when the cursor carries another session epoch', async () => {
    const session = fakeSession(() => captured(PAGE), { epoch: 2 });
    const connector = createXConnector({ session });

    await connector.getPage('1:7:abc123', SIGNAL);

    expect(session.nextCalls).toEqual([0]);
  });

  it('continues after the cursor seq when the epoch matches', async () => {
    const session = fakeSession(() => captured(PAGE, 8), { epoch: 1 });
    const connector = createXConnector({ session });

    const page = await connector.getPage('1:7:abc123', SIGNAL);

    expect(session.nextCalls).toEqual([7]);
    expect(page.next).toMatch(/^1:8:/);
  });
});

describe('xAccountExtract', () => {
  it('is self-contained: no free variables beyond the document it reads', () => {
    const source = xAccountExtract.toString();
    expect(source).not.toMatch(/\bimport\b|\brequire\b/);
  });

  it('returns the first @handle in the side-nav account switcher text, or null', () => {
    const doc = globalThis as unknown as { document?: unknown };
    const original = doc.document;
    const fakeDocument = (text: string | null): unknown => ({
      querySelector: (selector: string) =>
        text !== null && selector.includes('SideNav_AccountSwitcher_Button') ? { textContent: text } : null,
    });
    try {
      doc.document = fakeDocument('Alice Example\n@alice_1···');
      expect(xAccountExtract()).toBe('@alice_1');
      doc.document = fakeDocument('Alice Example');
      expect(xAccountExtract()).toBeNull();
      doc.document = fakeDocument(null);
      expect(xAccountExtract()).toBeNull();
    } finally {
      doc.document = original;
    }
  });

  describe('with a profile link fallback', () => {
    /** A page with an optional switcher text and an optional profile-link href. */
    function withPage<T>(page: { switcher?: string; href?: string }, run: () => T): T {
      const doc = globalThis as unknown as { document?: unknown };
      const original = doc.document;
      doc.document = {
        querySelector: (selector: string) => {
          if (selector.includes('SideNav_AccountSwitcher_Button')) {
            return page.switcher === undefined ? null : { textContent: page.switcher };
          }
          if (selector.includes('AppTabBar_Profile_Link')) {
            return page.href === undefined ? null : { textContent: 'Profile', getAttribute: (name: string) => (name === 'href' ? page.href : null) };
          }
          return null;
        },
      };
      try {
        return run();
      } finally {
        doc.document = original;
      }
    }

    it('lets the switcher win over the profile link', () => {
      expect(withPage({ switcher: 'Alice\n@alice_1', href: '/someone_else' }, xAccountExtract)).toBe('@alice_1');
    });

    it('reads the handle from the profile link when the switcher shows none', () => {
      expect(withPage({ href: '/alice_1' }, xAccountExtract)).toBe('@alice_1');
      expect(withPage({ switcher: 'Alice Example', href: '/alice_1' }, xAccountExtract)).toBe('@alice_1');
    });

    it('rejects reserved routes such as /home and /i', () => {
      expect(withPage({ href: '/home' }, xAccountExtract)).toBeNull();
      expect(withPage({ href: '/i' }, xAccountExtract)).toBeNull();
      expect(withPage({ href: '/i/bookmarks' }, xAccountExtract)).toBeNull();
      expect(withPage({ href: '/Settings' }, xAccountExtract)).toBeNull();
    });

    it('rejects a 16-character handle and characters outside [A-Za-z0-9_]', () => {
      expect(withPage({ href: '/abcdefghijklmnop' }, xAccountExtract)).toBeNull();
      expect(withPage({ href: '/abcdefghijklmno' }, xAccountExtract)).toBe('@abcdefghijklmno');
      expect(withPage({ href: '/bad-handle' }, xAccountExtract)).toBeNull();
    });

    it('returns null for a missing or empty href', () => {
      expect(withPage({}, xAccountExtract)).toBeNull();
      expect(withPage({ href: '' }, xAccountExtract)).toBeNull();
      expect(withPage({ href: '/' }, xAccountExtract)).toBeNull();
    });
  });
});

describe('xScrollLastIntoView', () => {
  const doc = globalThis as unknown as { document?: unknown };

  /** A stub document: the nodes each selector returns, and a record of what was scrolled. */
  function stubDocument(nodes: { cells?: string[]; articles?: string[]; root?: { scrollTop: number; scrollHeight: number } | null }) {
    const scrolled: Array<{ node: string; options: unknown }> = [];
    const asNodes = (names: string[] | undefined) =>
      (names ?? []).map((node) => ({ scrollIntoView: (options: unknown) => scrolled.push({ node, options }) }));
    const document = {
      querySelectorAll: (selector: string) => {
        if (selector === '[data-testid="cellInnerDiv"]') return asNodes(nodes.cells);
        if (selector === 'article[data-testid="tweet"]') return asNodes(nodes.articles);
        return [];
      },
      scrollingElement: nodes.root ?? null,
    };
    return { document, scrolled };
  }

  function withDocument(document: unknown, run: () => void): void {
    const original = doc.document;
    try {
      doc.document = document;
      run();
    } finally {
      doc.document = original;
    }
  }

  it('scrolls the last cellInnerDiv into view, at its end', () => {
    const { document, scrolled } = stubDocument({ cells: ['cell-1', 'cell-2', 'cell-3'], articles: ['article-1'] });
    withDocument(document, () => xScrollLastIntoView());
    expect(scrolled).toEqual([{ node: 'cell-3', options: { block: 'end' } }]);
  });

  it('falls back to the last tweet article when there is no cellInnerDiv', () => {
    const { document, scrolled } = stubDocument({ articles: ['article-1', 'article-2'] });
    withDocument(document, () => xScrollLastIntoView());
    expect(scrolled).toEqual([{ node: 'article-2', options: { block: 'end' } }]);
  });

  it('falls back to the bottom of the page when neither exists', () => {
    const root = { scrollTop: 0, scrollHeight: 5000 };
    const { document, scrolled } = stubDocument({ root });
    withDocument(document, () => xScrollLastIntoView());
    expect(scrolled).toEqual([]);
    expect(root.scrollTop).toBe(5000);
  });

  it('does nothing when the page has no posts and no scrolling element', () => {
    const { document, scrolled } = stubDocument({});
    expect(() => withDocument(document, () => xScrollLastIntoView())).not.toThrow();
    expect(scrolled).toEqual([]);
  });

  it('only scrolls: its source has no request, click or event dispatch, and no free variables', () => {
    const source = xScrollLastIntoView.toString();
    for (const forbidden of ['fetch', 'XMLHttpRequest', 'sendBeacon', 'click', 'dispatchEvent']) {
      expect(source).not.toContain(forbidden);
    }
    expect(source).not.toMatch(/\bimport\b|\brequire\b/);
  });
});

// ---------------------------------------------------------------------------------------------
// Task 2: variants, error mapping, authoritative end, drained and stalled
// ---------------------------------------------------------------------------------------------

const VARIANTS = fixture('bookmarks-variants.json');
const END = fixture('bookmarks-end.json');
const NOW_MS = Date.parse('2026-11-13T00:00:00Z');

function tweetResult(id: string, handle: string, text: string, extra: Record<string, unknown> = {}): unknown {
  return {
    __typename: 'Tweet',
    rest_id: id,
    core: { user_results: { result: { core: { screen_name: handle, name: 'Some One' } } } },
    legacy: { full_text: text, created_at: 'Wed Oct 10 20:19:24 +0000 2018' },
    ...extra,
  };
}

function itemEntry(result: unknown): unknown {
  return {
    content: {
      entryType: 'TimelineTimelineItem',
      itemContent: { itemType: 'TimelineTweet', tweet_results: { result } },
    },
  };
}

function bottomCursor(value: string): unknown {
  return { content: { entryType: 'TimelineTimelineCursor', cursorType: 'Bottom', value } };
}

function envelope(entries: unknown[]): string {
  return JSON.stringify({
    data: {
      bookmark_timeline_v2: { timeline: { instructions: [{ type: 'TimelineAddEntries', entries }] } },
    },
  });
}

async function pageOf(text: string) {
  const connector = createXConnector({ session: fakeSession(() => captured(text)), clock: () => NOW_MS });
  return connector.getPage(null, SIGNAL);
}

async function errorOf(promise: Promise<unknown>): Promise<ConnectorError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ConnectorError);
    return error as ConnectorError;
  }
  throw new Error('expected a ConnectorError');
}

describe('X Bookmarks variants', () => {
  it('keeps tweets, unwraps visibility results, and skips tombstones and unavailable tweets', async () => {
    const page = await pageOf(VARIANTS);

    expect(page.childCount).toBe(10);
    expect(page.skipped).toBe(3);
    expect(page.items.map((item) => item.id)).toEqual([
      'x:1810000000000000001',
      'x:1810000000000000002',
      'x:1810000000000000003',
      'x:1810000000000000007',
      'x:1810000000000000088',
      'x:1810000000000000009',
      'x:1810000000000000010',
    ]);
  });

  it('uses the full long-tweet text and appends the quoted tweet text after a blank line', async () => {
    const page = await pageOf(VARIANTS);
    const long = page.items.find((item) => item.id === 'x:1810000000000000002')!;
    const quoter = page.items.find((item) => item.id === 'x:1810000000000000007')!;

    expect(long.text).toContain('Packaging fixed-scope retainers beats hourly rates.');
    expect(long.text).not.toContain('Truncated preview');
    expect(quoter.text).toBe('My take on this:\n\nThe quoted synthetic thread about pricing.');
  });

  it('reads a retweet through its original text and author', async () => {
    const page = await pageOf(VARIANTS);
    const retweet = page.items.find((item) => item.id === 'x:1810000000000000088')!;

    expect(retweet.text).toBe('The full original retweeted text.');
    expect(retweet.author).toBe('Original User (@original_user)');
    expect(retweet.url).toBe('https://x.com/original_user/status/1810000000000000088');
  });

  it('falls back to the user legacy handle and shows the author as Name (@handle)', async () => {
    const page = await pageOf(VARIANTS);
    const legacy = page.items.find((item) => item.id === 'x:1810000000000000009')!;
    const plain = page.items.find((item) => item.id === 'x:1810000000000000001')!;

    expect(legacy.author).toBe('Legacy User (@legacy_user)');
    expect(legacy.url).toBe('https://x.com/legacy_user/status/1810000000000000009');
    expect(legacy.sortDate).toBe(Date.parse('Thu Nov 01 08:00:00 +0000 2018'));
    expect(plain.author).toBe('Plain User (@plain_user)');
  });

  it('keeps an image or link only tweet with empty text', async () => {
    const page = await pageOf(VARIANTS);
    const imageOnly = page.items.find((item) => item.id === 'x:1810000000000000010')!;

    expect(imageOnly.text).toBe('');
    expect(imageOnly.url).toBe('https://x.com/image_user/status/1810000000000000010');
  });

  it('decodes the HTML entities X puts in tweet text', async () => {
    const page = await pageOf(PAGE);

    expect(page.items[0]!.text).toContain('& more');
    expect(page.items[0]!.text).not.toContain('&amp;');
  });

  it('never builds a url from an unvalidated id or handle', async () => {
    const result = await pageOf(
      envelope([
        itemEntry(tweetResult('18000000000000000a', 'fine_user', 'bad id')),
        itemEntry(tweetResult('1800000000000000002', 'bad/handle', 'bad handle')),
        itemEntry(tweetResult('1800000000000000003', 'fine_user', 'good tweet')),
        bottomCursor('c1'),
      ]),
    ).catch((error: unknown) => error);

    // Two of three entries are invalid, which is over the failed-share limit: a format change.
    expect(result).toBeInstanceOf(ConnectorError);
  });

  it('caps stored text at the limit', async () => {
    const page = await pageOf(
      envelope([itemEntry(tweetResult('1800000000000000004', 'fine_user', 'x'.repeat(30_000))), bottomCursor('c1')]),
    );

    expect(page.items[0]!.text.length).toBe(10_000);
  });

  it('counts a tweet listed twice on one page once', async () => {
    const same = tweetResult('1800000000000000005', 'fine_user', 'same tweet');
    const page = await pageOf(envelope([itemEntry(same), itemEntry(same), bottomCursor('c1')]));

    expect(page.items).toHaveLength(1);
    expect(page.childCount).toBe(2);
    expect(page.skipped).toBe(1);
  });
});

describe('X Bookmarks end of list', () => {
  it('zero bookmarks is a successful empty sync', async () => {
    const page = await pageOf(END);

    expect(page.items).toEqual([]);
    expect(page.exhausted).toBe(true);
    expect(page.next).toBeNull();
    expect(page.childCount).toBe(0);
  });

  it('ends only when the bottom cursor repeats the previous page', async () => {
    let seq = 0;
    const session = fakeSession(() => captured(PAGE, (seq += 1)));
    const connector = createXConnector({ session });

    const first = await connector.getPage(null, SIGNAL);
    expect(first.exhausted).not.toBe(true);
    const second = await connector.getPage(first.next, SIGNAL);

    expect(second.exhausted).toBe(true);
    expect(second.next).toBeNull();
  });

  it('keeps going when the bottom cursor moves', async () => {
    const pages = [
      envelope([itemEntry(tweetResult('1800000000000000011', 'fine_user', 'one')), bottomCursor('cursor-a')]),
      envelope([itemEntry(tweetResult('1800000000000000012', 'fine_user', 'two')), bottomCursor('cursor-b')]),
    ];
    const session = fakeSession((afterSeq) => captured(pages[afterSeq]!, afterSeq + 1));
    const connector = createXConnector({ session });

    const first = await connector.getPage(null, SIGNAL);
    const second = await connector.getPage(first.next, SIGNAL);

    expect(second.exhausted).not.toBe(true);
    expect(second.next).toMatch(/^1:2:/);
  });

  it('maps drained to Page.drained and never to exhausted', async () => {
    const connector = createXConnector({ session: fakeSession(() => ({ drained: true })) });

    const page = await connector.getPage('1:1:abc', SIGNAL);

    expect(page).toMatchObject({ items: [], next: null, drained: true });
    expect(page.exhausted).not.toBe(true);
  });

  it('no Bookmarks response in first-response mode is a capture stall, not drained', async () => {
    const connector = createXConnector({ session: fakeSession(() => ({ stalled: true, captured: 0 })) });

    const error = await errorOf(connector.getPage(null, SIGNAL));

    expect(error.kind).toBe('schema_changed');
    expect(error.message).toContain('capture-no-response');
  });

  it('a stall after some responses is a partial page that keeps what was read, never an error', async () => {
    const connector = createXConnector({ session: fakeSession(() => ({ stalled: true, captured: 3 })) });

    const page = await connector.getPage('1:3:abc', SIGNAL);

    expect(page).toEqual({
      items: [],
      next: null,
      childCount: 0,
      skipped: 0,
      partial: { lists: [], reason: 'stalled' },
    });
    expect(page.exhausted).not.toBe(true);
  });

  it('a stall with no response at all still throws schema_changed capture-no-response', async () => {
    const connector = createXConnector({ session: fakeSession(() => ({ stalled: true, captured: 0 })) });

    const error = await errorOf(connector.getPage('1:0:abc', SIGNAL));

    expect(error).toBeInstanceOf(ConnectorError);
    expect(error.kind).toBe('schema_changed');
    expect(error.message).toContain('capture-no-response');
  });

  it('restarts from the top in a new epoch and re-reads the same ids (CONN-06)', async () => {
    const epochA = createXConnector({ session: fakeSession(() => captured(PAGE), { epoch: 11 }) });
    const before = await epochA.getPage(null, SIGNAL);

    const session = fakeSession(() => captured(PAGE), { epoch: 12 });
    const epochB = createXConnector({ session });
    const after = await epochB.getPage(before.next, SIGNAL);

    expect(session.nextCalls).toEqual([0]);
    expect(after.items.map((item) => item.id)).toEqual(before.items.map((item) => item.id));
  });
});

describe('X error mapping', () => {
  function atStatus(status: number, extra: Record<string, unknown> = {}) {
    const session = fakeSession(() => ({
      response: { seq: 1, url: BOOKMARKS_URL, status, text: '{}', ...extra },
    }));
    return createXConnector({ session, clock: () => NOW_MS }).getPage(null, SIGNAL);
  }

  it('429 backs off until the reset time X reported', async () => {
    const resetEpoch = Math.floor(NOW_MS / 1000) + 600;

    const error = await errorOf(atStatus(429, { rateReset: resetEpoch }));

    expect(error.kind).toBe('rate_limited');
    expect(error.retryAfterSec).toBe(600);
  });

  it('429 without a usable reset time leaves the back-off to the engine', async () => {
    const missing = await errorOf(atStatus(429));
    const past = await errorOf(atStatus(429, { rateReset: Math.floor(NOW_MS / 1000) - 5 }));
    const junk = await errorOf(atStatus(429, { rateReset: 'soon' }));

    for (const error of [missing, past, junk]) {
      expect(error.kind).toBe('rate_limited');
      expect(error.retryAfterSec).toBeUndefined();
    }
  });

  it('401 and 403 mean log in', async () => {
    expect((await errorOf(atStatus(401))).kind).toBe('auth_required');
    expect((await errorOf(atStatus(403))).kind).toBe('auth_required');
  });

  it('a server error is a network problem and any other status is unknown', async () => {
    expect((await errorOf(atStatus(503))).kind).toBe('network');
    expect((await errorOf(atStatus(418))).kind).toBe('unknown');
  });

  it('an authentication error body on a 200 means log in', async () => {
    const body = JSON.stringify({ errors: [{ code: 32, message: 'Could not authenticate you' }] });

    const error = await errorOf(pageOf(body));

    expect(error.kind).toBe('auth_required');
  });

  it('a missing envelope or a body that is not JSON is a format change', async () => {
    expect((await errorOf(pageOf('{"data":{"something_else":{}}}'))).kind).toBe('schema_changed');
    expect((await errorOf(pageOf('<html>login</html>'))).kind).toBe('schema_changed');
  });

  it('more than 20% invalid entries is a format change', async () => {
    const bad = { __typename: 'Tweet', rest_id: 'nope' };
    const entries = [
      itemEntry(tweetResult('1800000000000000021', 'fine_user', 'a')),
      itemEntry(tweetResult('1800000000000000022', 'fine_user', 'b')),
      itemEntry(tweetResult('1800000000000000023', 'fine_user', 'c')),
      itemEntry(bad),
      itemEntry(bad),
    ];

    const error = await errorOf(pageOf(envelope(entries)));

    expect(error.kind).toBe('schema_changed');
  });

  it('a non-empty page where nothing could be read is a format change', async () => {
    const error = await errorOf(pageOf(envelope([itemEntry({ __typename: 'Tweet' }), bottomCursor('c1')])));

    expect(error.kind).toBe('schema_changed');
  });

  it('a page of only deleted tweets is skipped and counted, not a format change', async () => {
    const tomb = { __typename: 'TweetTombstone', tombstone: { text: { text: 'deleted' } } };
    const page = await pageOf(envelope([itemEntry(tomb), itemEntry(tomb), bottomCursor('c1')]));

    expect(page.items).toEqual([]);
    expect(page.skipped).toBe(2);
    expect(page.exhausted).not.toBe(true);
  });
});
