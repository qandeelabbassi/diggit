import { ConnectorError, type RawResponse, type Transport } from '@/connectors/types';
import type { TransportAllowlist } from './transport-fetch';

/** Shape the injected function hands back to the service worker (must be structured-cloneable). */
interface TabResult {
  status: number;
  url: string;
  redirected: boolean;
  contentType: string;
  headers: Record<string, string>;
  body: string;
}

/**
 * Runs inside the Reddit tab (ISOLATED world), so it must be self-contained: no imports, no
 * closure variables. A hard-coded GET with the page's own cookies; nothing else can be sent.
 */
async function getInPage(url: string): Promise<TabResult> {
  const res = await fetch(url, { method: 'GET', credentials: 'include', cache: 'no-store', redirect: 'follow' });
  const headers: Record<string, string> = {};
  for (const name of ['retry-after', 'x-ratelimit-remaining', 'x-ratelimit-used', 'x-ratelimit-reset']) {
    const value = res.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  return {
    status: res.status,
    url: res.url,
    redirected: res.redirected,
    contentType: res.headers.get('content-type') ?? '',
    headers,
    body: await res.text(),
  };
}

/**
 * The fallback transport: the request is made by a page the user already has open on the Reddit
 * origin, through `scripting.executeScript`. It is read-only by construction in the same way as
 * transport-fetch.ts: no method parameter, a fixed GET, and the same origin and path allowlist.
 * It is the second and last module in the extension that calls the network.
 *
 * A missing Reddit tab is "the transport is unavailable", not "the user is logged out": it is
 * reported as `network` (message `no-reddit-tab`), never `auth_required`.
 */
export function createTabTransport(allow: TransportAllowlist): Transport {
  return {
    async get(url, { signal }) {
      const target = new URL(url);
      if (target.origin !== allow.origin || !allow.paths.some((path) => path.test(target.pathname))) {
        throw new Error('Transport: blocked request');
      }
      signal.throwIfAborted();

      let tabId: number | undefined;
      try {
        const tabs = await browser.tabs.query({ url: `${allow.origin}/*` });
        const ready = tabs.find((tab) => tab.id !== undefined && tab.status === 'complete');
        tabId = (ready ?? tabs.find((tab) => tab.id !== undefined))?.id;
      } catch (error) {
        throw new ConnectorError('network', `tab-query-failed: ${String(error)}`);
      }
      if (tabId === undefined) throw new ConnectorError('network', 'no-reddit-tab');

      let result: TabResult | undefined;
      try {
        const injected = await browser.scripting.executeScript({
          target: { tabId },
          world: 'ISOLATED',
          func: getInPage,
          args: [target.href],
        });
        result = injected[0]?.result;
      } catch (error) {
        throw new ConnectorError('network', `tab-script-failed: ${String(error)}`);
      }
      if (!result) throw new ConnectorError('network', 'tab-script-no-result');
      signal.throwIfAborted();

      const done = result;
      const response: RawResponse = {
        status: done.status,
        url: done.url,
        redirected: done.redirected,
        contentType: done.contentType,
        header: (name) => done.headers[name.toLowerCase()] ?? null,
        text: async () => done.body,
      };
      return response;
    },
  };
}
