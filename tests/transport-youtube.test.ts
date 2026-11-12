import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { ConnectorError } from '@/connectors/types';
import {
  assertAllowedRequest,
  browseInPage,
  createYouTubeTabTransport,
  sapisidAuthorization,
  YOUTUBE_CONTINUATION,
  YOUTUBE_PATHS,
} from '@/sync/transport-youtube';

const ORIGIN = 'https://www.youtube.com';
const signal = () => new AbortController().signal;

const CTX = {
  INNERTUBE_CONTEXT: { client: { hl: 'en', clientName: 'WEB', clientVersion: '2.20260101.00.00' } },
  INNERTUBE_CONTEXT_CLIENT_NAME: 1,
  INNERTUBE_CONTEXT_CLIENT_VERSION: '2.20260101.00.00',
  SESSION_INDEX: 2,
};

/** Runs `browseInPage` against fake page globals, the way the injected copy sees the youtube.com tab. */
async function runInPage(options: {
  cookie: string;
  respond?: () => Promise<unknown>;
  now?: number;
}): Promise<{ result: Awaited<ReturnType<typeof browseInPage>>; fetchStub: ReturnType<typeof vi.fn> }> {
  const fetchStub = vi.fn(options.respond ?? (async () => ({ type: 'basic', status: 200, redirected: false, headers: new Headers(), json: async () => ({ ok: true }) })));
  vi.stubGlobal('fetch', fetchStub);
  vi.stubGlobal('document', { cookie: options.cookie });
  vi.stubGlobal('location', { origin: ORIGIN });
  vi.spyOn(Date, 'now').mockReturnValue(options.now ?? 1_700_000_000_500);
  const result = await browseInPage({ continuation: 'TOKEN_PAGE_2', ctx: CTX });
  return { result, fetchStub };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('sapisidAuthorization', () => {
  it('is deterministic for a fixed timestamp: the SHA-1 of "ts sid origin" behind the SAPISIDHASH scheme', async () => {
    expect(await sapisidAuthorization({ ts: 1_700_000_000, sid: 'sid-secret-value', origin: ORIGIN })).toBe(
      'SAPISIDHASH 1700000000_addb7d97b5b0136d6c7af4f200edb1c68d1944ab',
    );
  });

  it('changes when the origin changes', async () => {
    const a = await sapisidAuthorization({ ts: 1_700_000_000, sid: 'sid-secret-value', origin: ORIGIN });
    const b = await sapisidAuthorization({ ts: 1_700_000_000, sid: 'sid-secret-value', origin: 'http://127.0.0.1:1' });
    expect(a).not.toBe(b);
  });
});

describe('assertAllowedRequest', () => {
  it('accepts the list page and the browse endpoint on the transport origin', () => {
    expect(assertAllowedRequest(ORIGIN, `${ORIGIN}/playlist?list=WL&hl=en`).pathname).toBe('/playlist');
    expect(assertAllowedRequest(ORIGIN, `${ORIGIN}/youtubei/v1/browse`).pathname).toBe('/youtubei/v1/browse');
    expect(YOUTUBE_PATHS).toHaveLength(2);
  });

  it.each([
    `${ORIGIN}/youtubei/v1/like/like`,
    `${ORIGIN}/youtubei/v1/browse/edit_playlist`,
    `${ORIGIN}/youtubei/v1/playlist/delete`,
    `${ORIGIN}/watch?v=abc`,
    `${ORIGIN}/`,
    'https://evil.example/playlist?list=WL',
    'https://www.youtube.com.evil.example/youtubei/v1/browse',
  ])('blocks %s before any tab work', (url) => {
    expect(() => assertAllowedRequest(ORIGIN, url)).toThrow('Transport: blocked request');
  });
});

describe('browseInPage', () => {
  it('makes exactly one POST to the browse endpoint with only context and continuation in the body', async () => {
    const { fetchStub } = await runInPage({ cookie: 'PREF=x; SAPISID=sid-secret-value; other=1' });
    expect(fetchStub).toHaveBeenCalledTimes(1);
    const [url, init] = fetchStub.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(new URL(url).origin).toBe(ORIGIN);
    expect(new URL(url).pathname).toBe('/youtubei/v1/browse');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['context', 'continuation']);
    expect(body.continuation).toBe('TOKEN_PAGE_2');
    expect((body.context as { client: { hl: string } }).client.hl).toBe('en');
  });

  it('sends the site client headers: SAPISIDHASH, X-Origin, the account index and the client name and version', async () => {
    const { fetchStub } = await runInPage({ cookie: 'SAPISID=sid-secret-value', now: 1_700_000_000_500 });
    const init = fetchStub.mock.calls[0]![1] as { headers: Record<string, string> };
    expect(init.headers.Authorization).toBe(
      await sapisidAuthorization({ ts: 1_700_000_000, sid: 'sid-secret-value', origin: ORIGIN }),
    );
    expect(init.headers['X-Origin']).toBe(ORIGIN);
    expect(init.headers['X-Goog-AuthUser']).toBe('2');
    expect(init.headers['X-Youtube-Client-Name']).toBe('1');
    expect(init.headers['X-Youtube-Client-Version']).toBe('2.20260101.00.00');
  });

  it('falls back to __Secure-3PAPISID when SAPISID is absent', async () => {
    const { fetchStub, result } = await runInPage({ cookie: 'a=b; __Secure-3PAPISID=sid-secret-value' });
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(result.status).toBe(200);
  });

  it('with neither session cookie readable it makes no request and reports blocked no-session-cookie', async () => {
    const { result, fetchStub } = await runInPage({ cookie: 'PREF=x; HSID=y' });
    expect(result).toEqual({ status: 0, json: null, blocked: 'no-session-cookie' });
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('returns only status and parsed JSON: the cookie value never leaves the page', async () => {
    const { result } = await runInPage({ cookie: 'SAPISID=sid-secret-value' });
    expect(result).toEqual({ status: 200, json: { ok: true } });
    expect(JSON.stringify(result)).not.toContain('sid-secret-value');
  });

  it('reports a bounce to another page as status 0 redirected, and 401 as its own status', async () => {
    const bounced = await runInPage({
      cookie: 'SAPISID=x',
      respond: async () => ({ type: 'opaqueredirect', status: 0, redirected: false, headers: new Headers(), json: async () => null }),
    });
    expect(bounced.result).toEqual({ status: 0, json: null, redirected: true });
    vi.restoreAllMocks();
    const refused = await runInPage({
      cookie: 'SAPISID=x',
      respond: async () => ({ type: 'basic', status: 401, redirected: false, headers: new Headers(), json: async () => ({ error: {} }) }),
    });
    expect(refused.result.status).toBe(401);
  });

  it('reads Retry-After from a 429', async () => {
    const { result } = await runInPage({
      cookie: 'SAPISID=x',
      respond: async () => ({ type: 'basic', status: 429, redirected: false, headers: new Headers({ 'retry-after': '90' }), json: async () => null }),
    });
    expect(result).toMatchObject({ status: 429, retryAfterSec: 90 });
  });
});

describe('createYouTubeTabTransport', () => {
  let create: ReturnType<typeof vi.fn>;
  let executeScript: ReturnType<typeof vi.fn>;
  let fetchStub: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    create = vi.fn(async () => ({ id: 5 }));
    executeScript = vi.fn();
    fetchStub = vi.fn();
    vi.spyOn(browser.tabs, 'create').mockImplementation(create as never);
    (browser as unknown as { scripting: unknown }).scripting = { executeScript };
    vi.stubGlobal('fetch', fetchStub);
  });

  it('defaults to the exported YOUTUBE_CONTINUATION, which is post', () => {
    expect(YOUTUBE_CONTINUATION).toBe('post');
  });

  it('with continuation off, browse returns blocked disabled with zero tab work, zero executeScript and zero fetch', async () => {
    const transport = createYouTubeTabTransport({ origin: ORIGIN, continuation: 'off' });
    const result = await transport.browse('TOKEN', CTX, signal());
    expect(result).toEqual({ status: 0, json: null, blocked: 'disabled' });
    expect(create).not.toHaveBeenCalled();
    expect(executeScript).not.toHaveBeenCalled();
    expect(fetchStub).not.toHaveBeenCalled();
    await transport.dispose();
  });

  it('with continuation post and no session cookie in the page, browse returns blocked no-session-cookie and fetch is never called', async () => {
    vi.spyOn(browser.tabs, 'get').mockResolvedValue({ id: 5, status: 'complete', url: `${ORIGIN}/robots.txt` } as never);
    executeScript.mockImplementation(async (injection: { func: (...a: unknown[]) => unknown; args: unknown[] }) => {
      vi.stubGlobal('document', { cookie: 'PREF=x' });
      vi.stubGlobal('location', { origin: ORIGIN });
      return [{ result: await injection.func(...injection.args) }];
    });
    const transport = createYouTubeTabTransport({ origin: ORIGIN, continuation: 'post' });
    const result = await transport.browse('TOKEN', CTX, signal());
    expect(result).toEqual({ status: 0, json: null, blocked: 'no-session-cookie' });
    expect(fetchStub).not.toHaveBeenCalled();
    await transport.dispose();
  });

  it('an empty continuation token is rejected before any tab work', async () => {
    const transport = createYouTubeTabTransport({ origin: ORIGIN, continuation: 'post' });
    await expect(transport.browse('', CTX, signal())).rejects.toBeInstanceOf(ConnectorError);
    expect(create).not.toHaveBeenCalled();
  });
});
