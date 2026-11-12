import type { NormalizedItem } from '@/connectors/types';
import { QuotedTweet, Tweet, VisibilityWrapper, type TweetType } from './schema';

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

function typenameOf(result: unknown): string | undefined {
  if (typeof result !== 'object' || result === null) return undefined;
  const name = (result as { __typename?: unknown }).__typename;
  return typeof name === 'string' ? name : undefined;
}

/** `TweetWithVisibilityResults` carries the real tweet at `.tweet`; anything else passes through. */
function unwrapVisibility(result: unknown): unknown {
  if (typenameOf(result) !== 'TweetWithVisibilityResults') return result;
  const wrapper = VisibilityWrapper.safeParse(result);
  return wrapper.success ? wrapper.data.tweet : undefined;
}

/** Long tweets keep their full text in `note_tweet`; `legacy.full_text` is the short preview. */
function tweetText(tweet: TweetType): string {
  const long = tweet.note_tweet?.note_tweet_results?.result?.text;
  return decodeEntities(long ?? tweet.legacy.full_text ?? '').trim();
}

/** The quoted tweet's text, or '' when it is missing, deleted or unreadable. */
function quotedText(result: unknown): string {
  const inner = unwrapVisibility(result);
  const type = typenameOf(inner);
  if (type !== 'Tweet') return '';
  const parsed = QuotedTweet.safeParse(inner);
  if (!parsed.success) return '';
  const long = parsed.data.note_tweet?.note_tweet_results?.result?.text;
  return decodeEntities(long ?? parsed.data.legacy?.full_text ?? '').trim();
}

function authorOf(tweet: TweetType): { handle: string; name: string | undefined } | null {
  const user = tweet.core?.user_results?.result;
  const handle = user?.core?.screen_name ?? user?.legacy?.screen_name;
  if (handle === undefined || !HANDLE.test(handle)) return null;
  return { handle, name: user?.core?.name ?? user?.legacy?.name };
}

function normalizeAt(result: unknown, followRetweet: boolean): NormalizeResult {
  const unwrapped = unwrapVisibility(result);
  const type = typenameOf(unwrapped);
  if (type === 'TweetTombstone' || type === 'TweetUnavailable') {
    return { ok: false, reason: 'unavailable' };
  }
  if (type !== 'Tweet') return { ok: false, reason: 'invalid' };

  const parsed = Tweet.safeParse(unwrapped);
  if (!parsed.success) return { ok: false, reason: 'invalid' };
  const tweet = parsed.data;

  // A retweet is read through the original: its full text, its author, its own id and address.
  const original = tweet.legacy.retweeted_status_result?.result;
  if (followRetweet && original !== undefined) {
    const through = normalizeAt(original, false);
    if (through.ok || through.reason === 'unavailable') return through;
  }

  if (!TWEET_ID.test(tweet.rest_id)) return { ok: false, reason: 'invalid' };
  const author = authorOf(tweet);
  if (author === null) return { ok: false, reason: 'invalid' };
  const sortDate = Date.parse(tweet.legacy.created_at);
  if (!Number.isFinite(sortDate)) return { ok: false, reason: 'invalid' };

  const own = tweetText(tweet);
  const quoted = tweet.quoted_status_result ? quotedText(tweet.quoted_status_result.result) : '';
  const text = quoted === '' ? own : own === '' ? quoted : `${own}\n\n${quoted}`;

  return {
    ok: true,
    item: {
      id: `x:${tweet.rest_id}`,
      platform: 'x',
      kind: 'post',
      text: text.slice(0, MAX_TEXT_CHARS),
      author: author.name ? `${author.name} (@${author.handle})` : `@${author.handle}`,
      url: `${X_WEB_ORIGIN}/${author.handle}/status/${tweet.rest_id}`,
      dateKind: 'posted',
      sortDate,
      nsfw: false,
    },
  };
}

/**
 * Normalise one tweet result. Never throws: a tombstone or unavailable tweet is reported as
 * `unavailable` (skipped and counted), an unknown shape as `invalid` (SYNC-05).
 */
export function normalizeTweetResult(result: unknown): NormalizeResult {
  return normalizeAt(result, true);
}
