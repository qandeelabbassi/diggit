import type { NormalizedItem } from '@/connectors/types';
import { Tweet, type TweetType } from './schema';

/**
 * Stored item urls are rebuilt from validated parts on this fixed web origin; a permalink from
 * the captured response is never trusted (T-04-14).
 */
export const X_WEB_ORIGIN = 'https://x.com';

/** Stored text cap (T-04-14). */
export const MAX_TEXT_CHARS = 10_000;

const TWEET_ID = /^\d{1,25}$/;
const HANDLE = /^[A-Za-z0-9_]{1,15}$/;

export type NormalizeResult =
  | { ok: true; item: NormalizedItem }
  | { ok: false; reason: 'unavailable' | 'invalid' };

/** X escapes a few characters in `full_text`; undo them so the text reads and searches normally. */
function decodeEntities(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#39);/g, (_m, name: string) => {
    switch (name) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      default:
        return "'";
    }
  });
}

/** Long tweets keep their full text in `note_tweet`; `legacy.full_text` is the short preview. */
function tweetText(tweet: TweetType): string {
  const long = tweet.note_tweet?.note_tweet_results?.result?.text;
  return decodeEntities(long ?? tweet.legacy.full_text ?? '').trim();
}

function authorOf(tweet: TweetType): { handle: string; name: string | undefined } | null {
  const user = tweet.core?.user_results?.result;
  const handle = user?.core?.screen_name ?? user?.legacy?.screen_name;
  if (handle === undefined || !HANDLE.test(handle)) return null;
  return { handle, name: user?.core?.name ?? user?.legacy?.name };
}

/**
 * Normalise one tweet result. Never throws: a result that fails its schema is reported so the
 * caller can count it (SYNC-05).
 */
export function normalizeTweetResult(result: unknown): NormalizeResult {
  const parsed = Tweet.safeParse(result);
  if (!parsed.success) return { ok: false, reason: 'invalid' };
  const tweet = parsed.data;
  if (!TWEET_ID.test(tweet.rest_id)) return { ok: false, reason: 'invalid' };
  const author = authorOf(tweet);
  if (author === null) return { ok: false, reason: 'invalid' };
  const sortDate = Date.parse(tweet.legacy.created_at);
  if (!Number.isFinite(sortDate)) return { ok: false, reason: 'invalid' };

  const item: NormalizedItem = {
    id: `x:${tweet.rest_id}`,
    platform: 'x',
    kind: 'post',
    text: tweetText(tweet).slice(0, MAX_TEXT_CHARS),
    author: author.name ? `${author.name} (@${author.handle})` : `@${author.handle}`,
    url: `${X_WEB_ORIGIN}/${author.handle}/status/${tweet.rest_id}`,
    dateKind: 'posted',
    sortDate,
    nsfw: false,
  };
  return { ok: true, item };
}
