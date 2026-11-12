import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The x.com capture hook is a classic script. It is run here against a fake window, fake XMLHttpRequest
 * and fake fetch, so what it does to the page's own functions can be checked in plain Node.
 */
const SOURCE = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'public', 'capture', 'x-hook.js'), 'utf8');
const KEY = Symbol.for('diggit.capture');

const BOOKMARKS = '/i/api/graphql/abc123/Bookmarks?variables=%7B%7D';
const OTHER = '/i/api/graphql/abc123/HomeTimeline?variables=%7B%7D';

class FakeXhr {
  responseText = '';
  responseType = '';
  responseURL = '';
  status = 200;
  headers: Record<string, string> = {};
  listeners: Array<() => void> = [];
  opened: unknown[] = [];
  open(method: string, url: string, ...rest: unknown[]): string {
    this.opened = [method, url, ...rest];
    this.responseURL = url;
    return `opened:${method}:${url}`;
  }
  addEventListener(type: string, listener: () => void): void {
    if (type === 'load') this.listeners.push(listener);
  }
  getResponseHeader(name: string): string | null {
    return this.headers[name.toLowerCase()] ?? null;
  }
  finish(body: string): void {
    this.responseText = body;
    for (const listener of this.listeners) listener.call(this);
  }
}

type FetchFn = (input: unknown, init?: unknown) => Promise<ReturnType<typeof fakeResponse>>;

interface FakeWindow {
  XMLHttpRequest: typeof FakeXhr;
  fetch: FetchFn;
  [KEY]?: Array<{ seq: number; url: string; status: number; text: string; rateReset?: number }>;
}

function fakeResponse(url: string, body: string, status = 200, reset?: string) {
  return {
    url,
    status,
    headers: { get: (name: string) => (name === 'x-rate-limit-reset' ? (reset ?? null) : null) },
    clone: () => ({ text: async () => body }),
  };
}

let win: FakeWindow;
let originalOpen: typeof FakeXhr.prototype.open;
let originalFetch: ReturnType<typeof vi.fn<FetchFn>>;

function install(): void {
  new Function('window', SOURCE)(win);
}

beforeEach(() => {
  class Xhr extends FakeXhr {}
  originalOpen = Xhr.prototype.open;
  originalFetch = vi.fn<FetchFn>(async (input: unknown) => fakeResponse(String(input), '{"data":{}}'));
  win = { XMLHttpRequest: Xhr, fetch: originalFetch };
  install();
});

describe('x capture hook', () => {
  it('buffers a matching XHR response with seq, url, status, text and the rate-limit reset', () => {
    const xhr = new win.XMLHttpRequest();
    xhr.open('GET', BOOKMARKS);
    xhr.headers['x-rate-limit-reset'] = '1800000000';
    xhr.finish('{"data":{"bookmark_timeline_v2":{}}}');
    expect(win[KEY]).toEqual([
      { seq: 1, url: BOOKMARKS, status: 200, text: '{"data":{"bookmark_timeline_v2":{}}}', rateReset: 1800000000 },
    ]);
  });

  it('does not buffer non-matching URLs', () => {
    const xhr = new win.XMLHttpRequest();
    xhr.open('GET', OTHER);
    xhr.finish('{}');
    const other = new win.XMLHttpRequest();
    other.open('GET', '/i/api/graphql/abc123/BookmarkFolders');
    other.finish('{}');
    expect(win[KEY]).toEqual([]);
  });

  it('calls the original open with identical arguments and returns its result', () => {
    expect(win.XMLHttpRequest.prototype.open).not.toBe(originalOpen);
    const xhr = new win.XMLHttpRequest();
    const result = xhr.open('GET', BOOKMARKS, true);
    expect(result).toBe(`opened:GET:${BOOKMARKS}`);
    expect(xhr.opened).toEqual(['GET', BOOKMARKS, true]);
  });

  it('keeps the name and length of the functions it wraps', () => {
    const proto = win.XMLHttpRequest.prototype;
    expect(proto.open.name).toBe('open');
    expect(proto.open.length).toBe(originalOpen.length);
    expect(win.fetch.name).toBe(originalFetch.name);
  });

  it('a second install is a no-op', () => {
    const open = win.XMLHttpRequest.prototype.open;
    const fetchNow = win.fetch;
    const buffer = win[KEY];
    install();
    expect(win.XMLHttpRequest.prototype.open).toBe(open);
    expect(win.fetch).toBe(fetchNow);
    expect(win[KEY]).toBe(buffer);
  });

  it('returns the original promise from fetch, passes its arguments through and buffers a matching clone', async () => {
    const init = { method: 'GET' };
    const returned = win.fetch(BOOKMARKS, init);
    expect(originalFetch).toHaveBeenCalledWith(BOOKMARKS, init);
    const response = await returned;
    expect(response.url).toBe(BOOKMARKS);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(win[KEY]?.map((entry) => entry.seq)).toEqual([1]);
    expect(win[KEY]?.[0]?.text).toBe('{"data":{}}');
  });

  it('does not buffer a non-matching fetch', async () => {
    await win.fetch(OTHER);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(win[KEY]).toEqual([]);
  });

  it('leaves no enumerable trace on the window', () => {
    expect(Object.keys(win).sort()).toEqual(['XMLHttpRequest', 'fetch']);
    expect(Object.prototype.propertyIsEnumerable.call(win, KEY)).toBe(false);
  });

  it('never issues a request of its own: no send call and no XMLHttpRequest construction in the source', () => {
    expect(SOURCE).not.toMatch(/\.send\(/);
    expect(SOURCE).not.toMatch(/new\s+(window\.)?XMLHttpRequest/);
    expect(SOURCE).not.toMatch(/chrome-extension:\/\//);
  });
});
