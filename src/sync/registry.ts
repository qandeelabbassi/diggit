import type { Platform } from '@/db/db';

/** The one origin the Reddit connector talks to in production. */
export const REDDIT_API_ORIGIN = 'https://www.reddit.com';

/** The host access the Connect button asks Chrome for, inside the click handler (a user gesture). */
export const REDDIT_PERMISSION_ORIGIN = 'https://www.reddit.com/*';

/**
 * How Reddit requests are sent. 'sw-fetch' is the service worker with the user's cookies. The live
 * spike (02-05, recorded in 02-SPIKE.md) showed both transports work, so sw-fetch is the primary.
 */
export const REDDIT_TRANSPORT: 'sw-fetch' | 'tab-fetch' = 'sw-fetch';

/**
 * Retry a failed sw-fetch request once through an already-open reddit.com tab (user-requested
 * scope addition in 02-06). Only a 403 HTML page, a non-JSON 200 or a network error triggers it.
 */
export const REDDIT_TAB_FALLBACK = true;

/** Paths the transport may request. Anything else (including every write endpoint) is blocked. */
export const REDDIT_PATHS: RegExp[] = [
  /^\/api\/me\.json$/,
  /^\/user\/[A-Za-z0-9_-]{3,20}\/saved\.json$/,
];

export interface PlatformInfo {
  id: Platform;
  label: string;
  available: boolean;
}

export const PLATFORMS: PlatformInfo[] = [
  { id: 'reddit', label: 'Reddit', available: true },
  { id: 'x', label: 'X', available: false },
  { id: 'youtube', label: 'YouTube', available: false },
  { id: 'linkedin', label: 'LinkedIn', available: false },
];
