import type { NormalizedItem } from '@/connectors/types';
import { kindFromUrn } from './classify';

/**
 * Stored item urls are rebuilt from a validated URN on this fixed web origin; a link read from
 * the page is never trusted (T-04-19).
 */
export const LINKEDIN_WEB_ORIGIN = 'https://www.linkedin.com';

/** Stored text cap (T-04-19). */
export const MAX_TEXT_CHARS = 10_000;
const MAX_AUTHOR_CHARS = 200;

const ACTIVITY_URN = /^urn:li:activity:(\d{10,25})$/;
/** Saved things that are not posts: skipped and counted, never an error. */
const SKIPPED_KINDS = new Set(['article', 'newsletter', 'job', 'event']);

/** An activity id decodes to a post time; anything outside this window is not one. */
const EARLIEST_POST_MS = Date.UTC(2003, 0, 1);
const DAY_MS = 86_400_000;

export type NormalizeResult =
  | { ok: true; item: NormalizedItem }
  | { ok: false; reason: 'unsupported' | 'invalid' };

/** What either data source reduces to before it becomes an item. Every field may be missing. */
export interface Candidate {
  urn?: string | null;
  author?: string | null;
  text?: string | null;
  kind?: string | null;
}

/** Drop control characters other than newline and tab, normalise line ends, trim. */
function cleanText(raw: string): string {
  return raw
    .replace(/[^\P{Cc}\n\t]/gu, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanAuthor(raw: string | null | undefined): string | undefined {
  const author = cleanText(raw ?? '')
    .replace(/\s+/g, ' ')
    .slice(0, MAX_AUTHOR_CHARS);
  return author === '' ? undefined : author;
}

/**
 * The approximate post date: an activity id is a snowflake whose bits above 22 are epoch
 * milliseconds. An implausible id falls back to the first-seen time and says so.
 */
function postDate(id: string, now: number): { sortDate: number; dateKind: 'posted' | 'saved' } {
  const ms = BigInt(id) >> 22n;
  if (ms >= BigInt(EARLIEST_POST_MS) && ms <= BigInt(now + DAY_MS)) {
    return { sortDate: Number(ms), dateKind: 'posted' };
  }
  return { sortDate: now, dateKind: 'saved' };
}

/**
 * Normalise one saved entry from either data source. Never throws: a non-post kind is reported as
 * `unsupported` (skipped and counted), a missing or malformed id and any kind that is neither a
 * post nor a known non-post as `invalid` (SYNC-05). `now` is the injected first-seen time.
 */
export function normalizeCandidate(candidate: Candidate, now: number): NormalizeResult {
  const urn = (candidate.urn ?? '').trim();
  const declared = (candidate.kind ?? '').trim().toLowerCase();
  const kind = declared !== '' ? declared : kindFromUrn(urn);
  if (SKIPPED_KINDS.has(kind)) return { ok: false, reason: 'unsupported' };
  if (kind !== 'post') return { ok: false, reason: 'invalid' };

  const match = ACTIVITY_URN.exec(urn);
  if (match === null) return { ok: false, reason: 'invalid' };
  const id = match[1] ?? '';

  const { sortDate, dateKind } = postDate(id, now);
  return {
    ok: true,
    item: {
      id: `linkedin:${urn}`,
      platform: 'linkedin',
      kind: 'post',
      text: cleanText(candidate.text ?? '').slice(0, MAX_TEXT_CHARS),
      author: cleanAuthor(candidate.author),
      url: `${LINKEDIN_WEB_ORIGIN}/feed/update/${urn}/`,
      dateKind,
      sortDate,
      nsfw: false,
    },
  };
}
