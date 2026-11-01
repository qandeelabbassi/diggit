import type { NormalizedItem } from '@/connectors/types';
import { T1, T3 } from './schema';

/**
 * Stored item urls always use this fixed web origin, never the injected API origin, so a
 * test server on http://127.0.0.1:{port} cannot leak into stored data (and `safeHref`
 * only accepts https).
 */
export const REDDIT_WEB_ORIGIN = 'https://www.reddit.com';

/** Stored text cap (T-02-03). */
export const MAX_TEXT_CHARS = 10_000;
/** Bound on what the markdown pass ever looks at, so a hostile body cannot cost much. */
const MAX_RAW_CHARS = 50_000;

export type NormalizeResult =
  | { ok: true; item: NormalizedItem }
  | { ok: false; reason: 'unknown_kind' | 'invalid' };

const PLACEHOLDER_BODIES = new Set(['[removed]', '[deleted]']);

/** Strip link targets and emphasis markers, then collapse whitespace. Search text, not a renderer. */
export function lightenMarkdown(raw: string): string {
  return raw
    .slice(0, MAX_RAW_CHARS)
    // Bounded quantifiers and no newlines: an unclosed `[` must not rescan the whole body.
    .replace(/!?\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/g, '$1')
    .replace(/^[ \t]{0,3}(#{1,6}|>)[ \t]?/gm, '')
    .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1$2')
    .replace(/`([^`\n]*)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanBody(raw: string): string {
  if (PLACEHOLDER_BODIES.has(raw.trim())) return '';
  return lightenMarkdown(raw).slice(0, MAX_TEXT_CHARS);
}

/**
 * Normalise one listing child. Never throws: an unknown `kind` or a child that fails its
 * schema is reported so the caller can count it (SYNC-05).
 */
export function normalizeChild(child: unknown): NormalizeResult {
  const kind =
    typeof child === 'object' && child !== null ? (child as { kind?: unknown }).kind : undefined;

  if (kind === 't3') {
    const parsed = T3.safeParse(child);
    if (!parsed.success) return { ok: false, reason: 'invalid' };
    const d = parsed.data.data;
    return {
      ok: true,
      item: {
        id: `reddit:${d.name}`,
        platform: 'reddit',
        kind: 'post',
        title: d.title,
        text: cleanBody(d.selftext),
        author: d.author,
        context: d.subreddit,
        url: `${REDDIT_WEB_ORIGIN}${d.permalink}`,
        dateKind: 'posted',
        sortDate: Math.round(d.created_utc * 1000),
        nsfw: d.over_18,
      },
    };
  }

  if (kind === 't1') {
    const parsed = T1.safeParse(child);
    if (!parsed.success) return { ok: false, reason: 'invalid' };
    const d = parsed.data.data;
    const item: NormalizedItem = {
      id: `reddit:${d.name}`,
      platform: 'reddit',
      kind: 'comment',
      text: cleanBody(d.body),
      author: d.author,
      context: d.subreddit,
      url: `${REDDIT_WEB_ORIGIN}${d.permalink}`,
      dateKind: 'posted',
      sortDate: Math.round(d.created_utc * 1000),
      nsfw: d.over_18,
    };
    if (d.link_title !== '') item.title = d.link_title;
    return { ok: true, item };
  }

  return { ok: false, reason: 'unknown_kind' };
}
