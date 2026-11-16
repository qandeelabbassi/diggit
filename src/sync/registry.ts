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

/**
 * Paths the YouTube transport may request: the list page (a GET) and the one continuation endpoint (the
 * only POST in the extension, see src/sync/transport-youtube.ts). Defined here so UI code importing the
 * registry never pulls the transport (and the extension APIs it uses) into a page bundle.
 */
export const YOUTUBE_PATHS: RegExp[] = [/^\/playlist$/, /^\/youtubei\/v1\/browse$/];

/** How a platform's requests are sent: the service worker, a page of the platform itself, or captured from a window. */
export type PlatformTransport = 'sw-fetch' | 'in-page' | 'capture';

/**
 * Everything the sync layer knows about one platform: the single source for origin, permission,
 * path allow-list, transport kind, cadence, pacing, budget, cap hint, consent and login URL. The
 * `REDDIT_*` constants above stay exported because Reddit's own untouched tests import them.
 */
export interface PlatformInfo {
  id: Platform;
  label: string;
  available: boolean;
  /** The host access the Connect button asks Chrome for, inside the click handler. */
  permissionOrigin: string;
  /** The one origin the connector talks to in production. */
  apiOrigin: string;
  /** Paths the transport may request. Anything else is blocked. */
  paths: RegExp[];
  transport: PlatformTransport;
  /** False: alarms, startup and Sync all leave the platform alone; only its own Sync now runs it. */
  autoSync: boolean;
  /** Gap between requests, jittered between minMs and maxMs (engine default 2-5 s). */
  pacing?: { minMs: number; maxMs: number };
  /** Wall-clock budget of one slice (engine default 25 s). */
  budgetMs?: number;
  /** Where the platform's listing is capped (pages, items), or null when it is not. Undefined: engine default. */
  capHint?: { pages: number; items: number } | null;
  /** True when turning the platform on needs an explicit in-product consent first. */
  requiresConsent?: boolean;
  loginUrl: string;
}

/**
 * How X is read (user replan item 1). 'scroll-last' is the visible-window walk: a user-started run opens a
 * small window and scrolls the last post into view so X's own page requests the next one. 'newest-only' is
 * the fallback for when X paging is not confirmed: every X run, Sync now included, is a newest-page read in
 * an inactive tab with no window, and the row says so. 04-11e sets this from the live check.
 */
export const X_PAGING: 'scroll-last' | 'newest-only' = 'scroll-last';

export const PLATFORMS: PlatformInfo[] = [
  {
    id: 'reddit',
    label: 'Reddit',
    available: true,
    permissionOrigin: REDDIT_PERMISSION_ORIGIN,
    apiOrigin: REDDIT_API_ORIGIN,
    paths: REDDIT_PATHS,
    transport: 'sw-fetch',
    autoSync: true,
    loginUrl: 'https://www.reddit.com/login',
  },
  {
    id: 'x',
    label: 'X',
    available: true,
    permissionOrigin: 'https://x.com/*',
    apiOrigin: 'https://x.com',
    paths: [/^\/i\/bookmarks$/],
    transport: 'capture',
    autoSync: true,
    pacing: { minMs: 5000, maxMs: 10_000 },
    budgetMs: 120_000,
    capHint: null,
    loginUrl: 'https://x.com/i/flow/login',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    available: true,
    permissionOrigin: 'https://www.youtube.com/*',
    apiOrigin: 'https://www.youtube.com',
    paths: YOUTUBE_PATHS,
    transport: 'in-page',
    autoSync: true,
    budgetMs: 120_000,
    loginUrl: 'https://accounts.google.com/ServiceLogin?service=youtube',
  },
  {
    id: 'linkedin',
    label: 'LinkedIn',
    available: true,
    permissionOrigin: 'https://www.linkedin.com/*',
    apiOrigin: 'https://www.linkedin.com',
    paths: [/^\/my-items\/saved-posts\/?$/],
    transport: 'capture',
    autoSync: false,
    requiresConsent: true,
    pacing: { minMs: 5000, maxMs: 10_000 },
    // Each step is pacing plus a 2-4 s click wait: the 25 s default slice would idle for the 0.5-min resume alarm
    // between short slices.
    budgetMs: 120_000,
    // A walk stops at 5,000 saved posts (LINKEDIN_MAX_POSTS in the LinkedIn connector, pinned by a test): the
    // cap is by items only, never by pages.
    capHint: { pages: Number.POSITIVE_INFINITY, items: 5_000 },
    loginUrl: 'https://www.linkedin.com/login',
  },
];

/** The descriptor of a platform; throws for an id that has none, so a bad id cannot be silently skipped. */
export function getPlatform(id: Platform): PlatformInfo {
  const info = PLATFORMS.find((candidate) => candidate.id === id);
  if (!info) throw new Error(`No connector for ${id}`);
  return info;
}
