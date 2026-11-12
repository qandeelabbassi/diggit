import type { ErrorKind } from '@/connectors/types';

export type Classification = { kind: 'ok' } | { kind: ErrorKind };

/** The part of a captured response this table reads. `url` is the page or request the response came from. */
export interface CapturedStatus {
  status: number;
  url?: string;
}

/** Paths LinkedIn serves instead of the page when the session is not logged in. */
const LOGIN_PATH = /^\/(login|uas\/login|authwall|signup|checkpoint\/lg\/login)(\/|$|\?)/;
/** Paths it serves when it wants the account to prove itself. Never retried automatically. */
const BLOCKED_PATH = /^\/(checkpoint|challenge)(\/|$|\?)|captcha/;

function pathOf(url: string | undefined): string {
  if (url === undefined) return '';
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}

/**
 * Pure, table-driven: decide what a captured response means before anyone parses the body. The
 * URL is read first because a login or challenge redirect still answers 200. Escalation to a
 * repeated-failure pause needs history, so it lives in the sync engine.
 */
export function classifyCaptured(response: CapturedStatus): Classification {
  const path = pathOf(response.url);
  if (LOGIN_PATH.test(path)) return { kind: 'auth_required' };
  if (BLOCKED_PATH.test(path)) return { kind: 'platform_blocked' };
  const { status } = response;
  if (status === 401 || status === 403) return { kind: 'auth_required' };
  // 999 is LinkedIn's own "request denied" status for traffic it believes is automated.
  if (status === 999) return { kind: 'platform_blocked' };
  if (status === 429) return { kind: 'rate_limited' };
  if (status >= 500) return { kind: 'network' };
  if (status !== 200) return { kind: 'unknown' };
  return { kind: 'ok' };
}

/**
 * What a URN is, from its type segment: `post` for the activity family, `article`, `job`, `event`
 * for the saved things that are not posts, `unknown` for anything else.
 */
export function kindFromUrn(urn: string): string {
  const match = /^urn:li:([A-Za-z_]+):/.exec(urn);
  const type = match?.[1] ?? '';
  switch (type) {
    case 'activity':
    case 'ugcPost':
    case 'share':
      return 'post';
    case 'article':
    case 'pulse':
      return 'article';
    case 'jobPosting':
    case 'job':
      return 'job';
    case 'event':
      return 'event';
    default:
      return 'unknown';
  }
}
