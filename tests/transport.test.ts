import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorError } from '@/connectors/types';
import { REDDIT_API_ORIGIN, REDDIT_PATHS } from '@/sync/registry';
import { createFetchTransport } from '@/sync/transport-fetch';

const fetchStub = vi.fn();

beforeEach(() => {
  fetchStub.mockReset();
  fetchStub.mockResolvedValue(
    new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
  );
  vi.stubGlobal('fetch', fetchStub);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const transport = () => createFetchTransport({ origin: REDDIT_API_ORIGIN, paths: REDDIT_PATHS });
const signal = () => new AbortController().signal;

describe('createFetchTransport is read-only (SYNC-07)', () => {
  it('sends one GET with credentials include, no-store cache and no headers', async () => {
    const abort = signal();
    await transport().get(`${REDDIT_API_ORIGIN}/api/me.json`, { signal: abort });

    expect(fetchStub).toHaveBeenCalledTimes(1);
    const [target, init] = fetchStub.mock.calls[0] as [URL, RequestInit];
    expect(target.href).toBe(`${REDDIT_API_ORIGIN}/api/me.json`);
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('include');
    expect(init.cache).toBe('no-store');
    expect(init.signal).toBe(abort);
    expect('headers' in init).toBe(false);
    expect('body' in init).toBe(false);
  });

  it('allows the saved listing with its query string', async () => {
    await transport().get(`${REDDIT_API_ORIGIN}/user/diggit_tester/saved.json?limit=100&raw_json=1&after=t3_abc`, {
      signal: signal(),
    });
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it('wraps the response without exposing a request method', async () => {
    const res = await transport().get(`${REDDIT_API_ORIGIN}/api/me.json`, { signal: signal() });
    expect(res.status).toBe(200);
    expect(res.contentType).toBe('application/json');
    expect(await res.text()).toBe('{}');
  });

  it.each([
    ['another origin', 'https://old.reddit.com/api/me.json'],
    ['a look-alike host', 'https://www.reddit.com.evil.example/api/me.json'],
    ['plain http', 'http://www.reddit.com/api/me.json'],
    ['a write endpoint', `${REDDIT_API_ORIGIN}/api/unsave`],
    ['a vote endpoint', `${REDDIT_API_ORIGIN}/api/vote`],
    ['another user path', `${REDDIT_API_ORIGIN}/user/diggit_tester/submitted.json`],
    ['a path prefix trick', `${REDDIT_API_ORIGIN}/api/me.json/../unsave`],
    ['an over-long user name', `${REDDIT_API_ORIGIN}/user/${'a'.repeat(21)}/saved.json`],
  ])('blocks %s before any request', async (_label, url) => {
    await expect(transport().get(url, { signal: signal() })).rejects.toThrow('Transport: blocked request');
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('rejects a malformed url without calling fetch', async () => {
    await expect(transport().get('not a url', { signal: signal() })).rejects.toThrow();
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('turns a rejected fetch (offline, DNS, timeout) into a network ConnectorError', async () => {
    fetchStub.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const failure = await transport()
      .get(`${REDDIT_API_ORIGIN}/api/me.json`, { signal: signal() })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ConnectorError);
    expect((failure as ConnectorError).kind).toBe('network');

    fetchStub.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));
    const timeout = await transport()
      .get(`${REDDIT_API_ORIGIN}/api/me.json`, { signal: signal() })
      .catch((error: unknown) => error);
    expect((timeout as ConnectorError).kind).toBe('network');
  });

  it('turns a failure while reading the body into a network ConnectorError', async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.error(new TypeError('network error'));
      },
    });
    fetchStub.mockResolvedValueOnce(new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }));
    const res = await transport().get(`${REDDIT_API_ORIGIN}/api/me.json`, { signal: signal() });
    const failure = await res.text().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ConnectorError);
    expect((failure as ConnectorError).kind).toBe('network');
  });

  it('has no method parameter on the Transport interface', () => {
    expect(Object.keys(transport())).toEqual(['get']);
    expect(transport().get.length).toBeLessThanOrEqual(2);
  });
});
