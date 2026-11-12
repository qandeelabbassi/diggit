import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createYouTubeConnector,
  type YouTubeBrowseResult,
  type YouTubeFirstPageResult,
  type YouTubeListCode,
  type YouTubeTransport,
} from '@/connectors/youtube';
import { YOUTUBE_WEB_ORIGIN } from '@/connectors/youtube/normalize';

function fixture<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(new URL(`./fixtures/youtube/${name}`, import.meta.url), 'utf8')) as T;
}

interface FirstFixture {
  initialData: unknown;
  ytcfg: unknown;
}

const WL_FIRST = fixture<FirstFixture>('wl-first.json');
const ORIGIN = 'http://127.0.0.1:4567';
const signal = new AbortController().signal;

/** Stub transport that serves the fixtures by default and records every call. */
function stubTransport(handlers: {
  first?: (list: YouTubeListCode) => Partial<YouTubeFirstPageResult> | undefined;
  browse?: (continuation: string) => Partial<YouTubeBrowseResult> | undefined;
} = {}) {
  const calls: string[] = [];
  const transport: YouTubeTransport = {
    async firstPage(list) {
      calls.push(`first:${list}`);
      const custom = handlers.first?.(list);
      return { status: 200, initialData: WL_FIRST.initialData, ytcfg: WL_FIRST.ytcfg, ...custom };
    },
    async browse(continuation) {
      calls.push(`browse:${continuation}`);
      const custom = handlers.browse?.(continuation);
      return { status: 200, json: null, ...custom };
    },
  };
  return { transport, calls };
}

function connect(handlers?: Parameters<typeof stubTransport>[0]) {
  const { transport, calls } = stubTransport(handlers);
  const connector = createYouTubeConnector({ origin: ORIGIN, transport });
  return { connector, calls };
}

describe('tracer: one Watch Later first page', () => {
  it('turns the page into youtube:<videoId> items tagged with the Watch Later list', async () => {
    const { connector } = connect();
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
    }
    expect(page.childCount).toBe(3);
    expect(page.skipped).toBe(0);
  });

  it('maps title, description snippet, channel, duration and thumbnail', async () => {
    const { connector } = connect();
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
    const { connector } = connect();
    const page = await connector.getPage(null, signal);
    for (const item of page.items) {
      expect(item.context).toBeUndefined();
      expect('context' in item).toBe(false);
    }
  });

  it('returns a cursor that carries the Watch Later continuation token', async () => {
    const { connector } = connect();
    const page = await connector.getPage(null, signal);
    expect(page.next).not.toBeNull();
    const cursor = JSON.parse(page.next!) as { wl: string };
    expect(cursor.wl).toBe('WL_TOKEN_PAGE_2');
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

  it('reuses the first page it read for the next getPage instead of fetching it again', async () => {
    const { connector, calls } = connect();
    await connector.account(signal);
    await connector.getPage(null, signal);
    expect(calls.filter((call) => call === 'first:WL')).toHaveLength(1);
  });
});
