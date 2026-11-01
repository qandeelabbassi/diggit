import type { RawResponse, Transport } from '@/connectors/types';

/**
 * True when the primary (service worker) result is the kind of failure a page-origin request may
 * fix: a 403 or 200 whose body is not JSON (a block or interstitial page), or a network error.
 * 429 and every other status are never retried on the fallback: rate limits must be honoured, and
 * a successful JSON response needs no second request.
 */
function worthRetrying(res: RawResponse): boolean {
  if (/json/i.test(res.contentType)) return false;
  return res.status === 403 || res.status === 200;
}

/**
 * Primary transport with a single read-only retry on a second transport. The fallback is the tab
 * transport, which only uses a Reddit tab the user already has open and never creates, focuses or
 * navigates one. Whenever the fallback itself fails (including `no-reddit-tab`), the ORIGINAL
 * primary result is surfaced unchanged. When the fallback answers, its response is the one the
 * connector classifies. This module makes no network call of its own (SYNC-07).
 */
export function createFallbackTransport(primary: Transport, fallback: Transport): Transport {
  return {
    async get(url, options) {
      let first: RawResponse;
      try {
        first = await primary.get(url, options);
      } catch (error) {
        if (options.signal.aborted) throw error;
        try {
          return await fallback.get(url, options);
        } catch {
          throw error;
        }
      }
      if (!worthRetrying(first)) return first;
      try {
        return await fallback.get(url, options);
      } catch {
        return first;
      }
    },
  };
}
