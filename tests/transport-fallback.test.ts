import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createRedditConnector } from '@/connectors/reddit';
import { ConnectorError, type RawResponse, type Transport } from '@/connectors/types';
import { createFallbackTransport } from '@/sync/transport-fallback';

const ORIGIN = 'https://www.reddit.com';
const URL_ = `${ORIGIN}/api/me.json`;
const ME = readFileSync(new URL('./fixtures/reddit/me.json', import.meta.url), 'utf8');
const signal = new AbortController().signal;

function res(status: number, contentType: string, body = '', headers: Record<string, string> = {}): RawResponse {
  return {
    status,
    url: URL_,
    redirected: false,
    contentType,
    header: (name) => headers[name.toLowerCase()] ?? null,
    text: async () => body,
  };
}

const html403 = () => res(403, 'text/html', '<html></html>');
const json200 = () => res(200, 'application/json; charset=UTF-8', ME);

function transportOf(result: () => RawResponse | Error): Transport & { get: ReturnType<typeof vi.fn> } {
  const get = vi.fn(async () => {
    const out = result();
    if (out instanceof Error) throw out;
    return out;
  });
  return { get } as Transport & { get: ReturnType<typeof vi.fn> };
}

describe('createFallbackTransport', () => {
  it('uses the tab result when sw-fetch gets a 403 HTML page and the tab gets JSON', async () => {
    const sw = transportOf(html403);
    const tab = transportOf(json200);
    const out = await createFallbackTransport(sw, tab).get(URL_, { signal });
    expect(out.status).toBe(200);
    expect(sw.get).toHaveBeenCalledTimes(1);
    expect(tab.get).toHaveBeenCalledTimes(1);
    expect(tab.get).toHaveBeenCalledWith(URL_, { signal });
  });

  it('retries a non-JSON 200 on the tab', async () => {
    const sw = transportOf(() => res(200, 'text/html', '<html>'));
    const tab = transportOf(json200);
    expect((await createFallbackTransport(sw, tab).get(URL_, { signal })).status).toBe(200);
    expect(tab.get).toHaveBeenCalledTimes(1);
  });

  it('retries a network error on the tab', async () => {
    const sw = transportOf(() => new TypeError('Failed to fetch'));
    const tab = transportOf(json200);
    expect((await createFallbackTransport(sw, tab).get(URL_, { signal })).status).toBe(200);
  });

  it('surfaces the original sw-fetch 403 when no Reddit tab is open', async () => {
    const original = html403();
    const sw = transportOf(() => original);
    const tab = transportOf(() => new ConnectorError('network', 'no-reddit-tab'));
    const out = await createFallbackTransport(sw, tab).get(URL_, { signal });
    expect(out).toBe(original);
    expect(tab.get).toHaveBeenCalledTimes(1);
  });

  it('surfaces the original network error when the tab is unavailable too', async () => {
    const failure = new TypeError('Failed to fetch');
    const sw = transportOf(() => failure);
    const tab = transportOf(() => new ConnectorError('network', 'no-reddit-tab'));
    await expect(createFallbackTransport(sw, tab).get(URL_, { signal })).rejects.toBe(failure);
  });

  it('never falls back on 429', async () => {
    const sw = transportOf(() => res(429, 'text/html', '', { 'retry-after': '60' }));
    const tab = transportOf(json200);
    const out = await createFallbackTransport(sw, tab).get(URL_, { signal });
    expect(out.status).toBe(429);
    expect(tab.get).not.toHaveBeenCalled();
  });

  it('never falls back on a successful JSON response', async () => {
    const sw = transportOf(json200);
    const tab = transportOf(html403);
    expect((await createFallbackTransport(sw, tab).get(URL_, { signal })).status).toBe(200);
    expect(tab.get).not.toHaveBeenCalled();
  });

  it('does not fall back on a 5xx or when the request was aborted', async () => {
    const sw5 = transportOf(() => res(503, 'text/html'));
    const tab = transportOf(json200);
    expect((await createFallbackTransport(sw5, tab).get(URL_, { signal })).status).toBe(503);
    const controller = new AbortController();
    controller.abort();
    const aborted = new DOMException('aborted', 'AbortError');
    const swAbort = transportOf(() => aborted as unknown as Error);
    await expect(createFallbackTransport(swAbort, tab).get(URL_, { signal: controller.signal })).rejects.toBe(aborted);
    expect(tab.get).not.toHaveBeenCalled();
  });

  it('classifies both transports returning 403 HTML as auth_required', async () => {
    const sw = transportOf(html403);
    const tab = transportOf(html403);
    const connector = createRedditConnector({ origin: ORIGIN, transport: createFallbackTransport(sw, tab) });
    await expect(connector.account(signal)).rejects.toMatchObject({ kind: 'auth_required', status: 403 });
    expect(tab.get).toHaveBeenCalledTimes(1);
  });

  it('lets the connector read the account through the tab after a sw-fetch 403', async () => {
    const sw = transportOf(html403);
    const tab = transportOf(json200);
    const connector = createRedditConnector({ origin: ORIGIN, transport: createFallbackTransport(sw, tab) });
    const account = await connector.account(signal);
    expect(account.name).toMatch(/^[A-Za-z0-9_-]{3,20}$/);
  });
});
