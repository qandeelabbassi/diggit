import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { ConnectorError } from '@/connectors/types';
import { REDDIT_API_ORIGIN, REDDIT_PATHS } from '@/sync/registry';
import { createTabTransport } from '@/sync/transport-tab';

const query = vi.fn();
const executeScript = vi.fn();

beforeEach(() => {
  query.mockReset();
  executeScript.mockReset();
  vi.spyOn(browser.tabs, 'query').mockImplementation(query);
  (browser as unknown as { scripting: unknown }).scripting = { executeScript };
});

afterEach(() => {
  vi.restoreAllMocks();
});

const transport = () => createTabTransport({ origin: REDDIT_API_ORIGIN, paths: REDDIT_PATHS });
const signal = () => new AbortController().signal;
const ME = `${REDDIT_API_ORIGIN}/api/me.json`;

describe('createTabTransport', () => {
  it('reports a missing Reddit tab as a network problem, not a login problem', async () => {
    query.mockResolvedValue([]);
    const error = await transport()
      .get(ME, { signal: signal() })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConnectorError);
    expect((error as ConnectorError).kind).toBe('network');
    expect((error as ConnectorError).kind).not.toBe('auth_required');
    expect((error as ConnectorError).message).toBe('no-reddit-tab');
    expect(executeScript).not.toHaveBeenCalled();
  });

  it('runs one isolated-world GET in a ready tab and wraps the answer', async () => {
    query.mockResolvedValue([
      { id: 1, status: 'loading' },
      { id: 7, status: 'complete' },
    ]);
    executeScript.mockResolvedValue([
      {
        result: {
          status: 200,
          url: ME,
          redirected: false,
          contentType: 'application/json',
          headers: { 'x-ratelimit-remaining': '99' },
          body: '{"kind":"t2"}',
        },
      },
    ]);

    const res = await transport().get(ME, { signal: signal() });

    expect(query).toHaveBeenCalledWith({ url: `${REDDIT_API_ORIGIN}/*` });
    const call = executeScript.mock.calls[0]![0] as { target: { tabId: number }; world: string; args: string[] };
    expect(call.target.tabId).toBe(7);
    expect(call.world).toBe('ISOLATED');
    expect(call.args).toEqual([ME]);
    expect(res.status).toBe(200);
    expect(res.header('X-RateLimit-Remaining')).toBe('99');
    expect(res.header('retry-after')).toBeNull();
    expect(await res.text()).toBe('{"kind":"t2"}');
  });

  it('maps a failed injection to a network error', async () => {
    query.mockResolvedValue([{ id: 7, status: 'complete' }]);
    executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));
    const error = await transport()
      .get(ME, { signal: signal() })
      .catch((e: unknown) => e);
    expect((error as ConnectorError).kind).toBe('network');
  });

  it.each([
    ['another origin', 'https://old.reddit.com/api/me.json'],
    ['a write endpoint', `${REDDIT_API_ORIGIN}/api/unsave`],
    ['another user path', `${REDDIT_API_ORIGIN}/user/diggit_tester/submitted.json`],
  ])('blocks %s before touching any tab', async (_label, url) => {
    await expect(transport().get(url, { signal: signal() })).rejects.toThrow('Transport: blocked request');
    expect(query).not.toHaveBeenCalled();
    expect(executeScript).not.toHaveBeenCalled();
  });

  it('has no method parameter on the Transport interface', () => {
    expect(Object.keys(transport())).toEqual(['get']);
  });
});
