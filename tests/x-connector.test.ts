import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createXConnector, xAccountExtract } from '@/connectors/x';
import { X_WEB_ORIGIN } from '@/connectors/x/normalize';
import type { CapturedResponse, CaptureSession } from '@/connectors/types';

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
});
