import type { Platform } from '@/db/db';

/** The one origin the Reddit connector talks to in production. */
export const REDDIT_API_ORIGIN = 'https://www.reddit.com';

/**
 * How Reddit requests are sent. 'sw-fetch' is the service worker with the user's cookies;
 * 'tab-fetch' is reserved for a fallback chosen by the live-account spike (02-05).
 */
export const REDDIT_TRANSPORT: 'sw-fetch' | 'tab-fetch' = 'sw-fetch';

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
