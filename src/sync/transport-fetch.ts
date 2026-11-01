import { ConnectorError, toErrorKind, type Transport } from '@/connectors/types';

export interface TransportAllowlist {
  /** The only origin a request may go to, e.g. `https://www.reddit.com`. */
  origin: string;
  /** Tested against the URL pathname; a request that matches none is blocked. */
  paths: RegExp[];
}

/**
 * The only module in the extension that calls the network (SYNC-07).
 *
 * Read-only by construction: there is no method parameter, the call is a hard-coded GET,
 * no request header is set (no User-Agent, Origin, Referer or x-reddit-*), and a URL outside
 * the origin and path allowlist is rejected before any request is made.
 */
export function createFetchTransport(allow: TransportAllowlist): Transport {
  return {
    async get(url, { signal }) {
      const target = new URL(url);
      if (target.origin !== allow.origin || !allow.paths.some((path) => path.test(target.pathname))) {
        throw new Error('Transport: blocked request');
      }
      let res: Response;
      try {
        res = await fetch(target, {
          method: 'GET',
          // fetch() defaults to 'same-origin'; without this the session cookie is not sent.
          credentials: 'include',
          cache: 'no-store',
          // Follow so a login redirect is visible through `redirected` and `url`.
          redirect: 'follow',
          signal,
        });
      } catch (error) {
        throw networkError(error);
      }
      return {
        status: res.status,
        url: res.url,
        redirected: res.redirected,
        contentType: res.headers.get('content-type') ?? '',
        header: (name) => res.headers.get(name),
        text: () => res.text().catch((error: unknown) => Promise.reject(networkError(error))),
      };
    },
  };
}

/** A fetch that never produced a response (offline, DNS, timeout) is the `network` kind. */
function networkError(error: unknown): unknown {
  return toErrorKind(error) === 'network' && !(error instanceof ConnectorError)
    ? new ConnectorError('network', 'Network request failed')
    : error;
}
