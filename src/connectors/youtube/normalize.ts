/**
 * Stored item urls always use this fixed web origin, never the injected test origin, so a fake
 * server on http://127.0.0.1:{port} cannot leak into stored data.
 */
export const YOUTUBE_WEB_ORIGIN = 'https://www.youtube.com';
