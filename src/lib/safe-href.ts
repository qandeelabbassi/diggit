const SAMPLE_PREFIX = '/app.html#/sample/';

/**
 * The only hrefs a result row may carry: a demo item's own sample page, or an https URL.
 * Anything else (javascript:, data:, http:, file:, malformed) falls back to the library page.
 */
export function safeHref(url: string): string {
  if (url.startsWith(SAMPLE_PREFIX)) return url;
  try {
    if (new URL(url).protocol === 'https:') return url;
  } catch {
    // not an absolute URL
  }
  return '/app.html';
}
