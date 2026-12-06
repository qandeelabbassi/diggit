const SAMPLE_PREFIX = '/app.html#/sample/';
const APP_PAGE = '/app.html';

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
  return APP_PAGE;
}

/**
 * The allow-list of URLs the service worker will open for the palette: an absolute https URL unchanged, and the app's
 * own library page or a sample page as an extension URL (`getURL`). Anything else is null.
 */
export function resolveOpenUrl(href: string, getURL: (path: string) => string): string | null {
  if (href === APP_PAGE || href.startsWith(SAMPLE_PREFIX)) return getURL(href);
  try {
    if (new URL(href).protocol === 'https:') return href;
  } catch {
    // not an absolute URL
  }
  return null;
}
