import type { ErrorKind } from '@/connectors/types';
import type { Platform, SyncStateRow } from '@/db/db';
import { syncedAgo } from '@/lib/dates';
import { formatCount } from '@/lib/format';
import { getPlatform, X_PAGING } from './registry';
import { FAILURE_PAUSE_AT } from './store';

/**
 * Pure derivation of a platform row's wording (SYNC-03) from persisted sync state. No `browser.*`:
 * the Platforms sheet reads the Dexie row and a live count, calls this, and renders the result.
 * The count is always an input from Dexie, never computed from a response.
 *
 * Every per-platform string lives in `PLATFORM_COPY` (04-UI-SPEC Copywriting Contract). Reddit's
 * entries reproduce the Phase 2 strings byte for byte; no X, YouTube or LinkedIn string names Reddit.
 */

export type StatusKind =
  | 'not_connected'
  | 'connecting'
  | 'declined'
  | 'syncing'
  | 'synced'
  | 'paused'
  | ErrorKind;

/**
 * Error kinds that raise the header attention icon (CONTEXT Post-Research Decisions, amending the
 * UI-SPEC default: `platform_blocked` can last hours). `rate_limited` and `network` heal on their
 * own and show only inside the sheet. The `paused` status kind also counts as attention; it is
 * derived from the failure counter, not stored as an error kind, so it is set on the status itself.
 */
export const ATTENTION_KINDS: readonly ErrorKind[] = ['auth_required', 'schema_changed', 'unknown', 'platform_blocked'];

const ERROR_KIND_SET: Record<ErrorKind, true> = {
  auth_required: true,
  rate_limited: true,
  schema_changed: true,
  network: true,
  platform_blocked: true,
  unknown: true,
};

/**
 * Status kinds that lead the sentence with the alert icon: every error kind plus `paused`. Derived
 * from the `ErrorKind` record above, so a new error kind cannot be left out of the row silently.
 */
export const ALERT_KINDS: readonly StatusKind[] = [...(Object.keys(ERROR_KIND_SET) as ErrorKind[]), 'paused'];

/** Kinds whose sentence names the time the engine will retry. */
const TIMED_KINDS: readonly ErrorKind[] = ['rate_limited', 'network', 'platform_blocked'];

export type StatusAction = 'connect' | 'login' | 'checkUpdates' | 'syncNow' | 'disconnect';

export interface StatusContext {
  now: number;
  /** Live Dexie count of this platform's real (non-demo) items. */
  count: number;
  /** The Chrome permission prompt is open. */
  connecting: boolean;
  /** The last permission request was declined or dismissed. */
  declined: boolean;
  /** Whose row this is; Reddit when absent. */
  platform?: Platform;
}

export interface DerivedStatus {
  kind: StatusKind;
  sentence: string;
  finePrint?: string;
  /** Shown while a visible capture window is running for the walk. */
  windowNote?: string;
  /** `u/{name}` (Reddit), `@{handle}` (X), the bare name (YouTube, LinkedIn), or the fixed fallback label. */
  account?: string;
  actions: StatusAction[];
  /** The single primary (accent) action, if the state has one. */
  primary?: StatusAction;
  syncNowDisabled: boolean;
  syncNowLabel: string;
  /** Label and disabled flag of the Connect button (only meaningful when `actions` has `connect`). */
  connectLabel: string;
  /** Accessible name of the Connect button when its visible label names no platform (LinkedIn `Turn on…`). */
  connectAriaLabel?: string;
  connectDisabled: boolean;
  /** Label of the login action (`Log in to X`). */
  loginLabel: string;
  /** Label of the disconnect action (`Disconnect X`, `Turn off LinkedIn`). */
  disconnectLabel: string;
  syncing: boolean;
  attention: boolean;
  retryAt?: number;
}

const plural = new Intl.PluralRules('en');

/** `1 item`, `412 items`, `1,000 items`. */
function items(n: number): string {
  return `${formatCount(n)} ${plural.select(n) === 'one' ? 'item' : 'items'}`;
}

/** The fine print of a capture walk that stopped early (never an error): what was kept and who stopped loading. */
function walkNote(
  label: string,
  reason: 'stalled' | 'window_closed' | 'overflow',
  count: number,
): string | undefined {
  switch (reason) {
    case 'stalled':
      return `Imported your newest ${items(count)}; ${label} didn't load more`;
    case 'window_closed':
      return count > 0
        ? `Imported ${items(count)}; the window was closed. Sync now to continue`
        : 'The window was closed before anything was imported. Sync now to continue';
    // The next Sync now walks the whole list; the row keeps the platform's standing note meanwhile.
    case 'overflow':
      return undefined;
  }
}

const clock = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

/** Local short time (`14:05` / `2:05 PM`); recent ICU puts a narrow no-break space before AM/PM, so normalise it. */
function timeOf(t: number): string {
  return clock.format(t).replace(/\u202f/g, ' ');
}

/** Display names of the platform lists a row can record (YouTube); the row and the partial note share them. */
export const LIST_LABELS: Record<string, string> = { watch_later: 'Watch Later', liked: 'Liked' };

const FIRST_IMPORT_NOTE = 'The first import can take a few minutes. You can keep searching while it runs.';
const STILL_SEARCHABLE = 'Items already imported are still searchable.';

type ErrorText = { sentence: string; finePrint?: string };

export interface PlatformCopy {
  label: string;
  domain: string;
  /** What Diggit reads, as a noun phrase: `your bookmarks`. */
  what: string;
  /** The account line for a name, or for an unknown one (`undefined`); platforms with a fixed fallback never return undefined. */
  accountLine(name: string | undefined): string | undefined;
  loginLabel: string;
  disconnectVerb: string;
  connectLabel: string;
  connectAriaLabel?: string;
  /** The sentence of a platform that is not connected; `Off` for an opt-in platform. */
  notConnectedSentence: string;
  connectNote: string;
  declined: string;
  firstImportNote?: string;
  windowNote?: string;
  /** Fine print of a synced row (X automatic-sync note, LinkedIn manual-only note). */
  syncedNote?: string;
  hitCapNote?: string;
  /** Fine print of a synced row whose walk stopped early; the list keys are mapped through LIST_LABELS. */
  partialNote?(lists: string[]): string;
  /** Shown while LinkedIn is connected, next to Sync all. */
  syncAllNote?: string;
  errors: {
    auth_required: ErrorText;
    rate_limited(time: string): string;
    schema_changed: ErrorText;
    network(time: string): string;
    platform_blocked(time: string): string;
    /** A login checkpoint with no retry time. */
    platform_blocked_untimed: ErrorText;
    unknown: string;
  };
  pausedFinePrint: string;
  /** One sentence for a Connect that was granted site access but failed afterwards. */
  connectFailure(kind: ErrorKind | undefined): string;
  toasts: {
    connected: string;
    disconnectedKept: string;
    disconnectedDeleted(itemsText: string): string;
    disconnectFailed: string;
  };
  disconnectDialog: {
    title: string;
    description: string;
    syncingNote: string;
    deleteLabel(itemsText: string): string;
    deleteHelper: string;
    keep: string;
    confirm: string;
    confirmDelete: string;
  };
}

interface CopySpec {
  label: string;
  domain: string;
  what: string;
  connectNote: string;
  firstImportNote?: string;
  windowNote?: string;
  syncedNote?: string;
  hitCapNote?: string;
  partialNote?: PlatformCopy['partialNote'];
  syncAllNote?: string;
  accountLine: PlatformCopy['accountLine'];
  authRequired?: string;
  connectAuthRequired?: string;
  connectDefault?: string;
  connectRateLimited?: string;
  /** Opt-in platform wording: its row says Off, its button Turn on…, its dialog Turn off. */
  optIn?: boolean;
  connectedToast: string;
  deleteHelper: string;
}

function copyFor(spec: CopySpec): PlatformCopy {
  const { label, domain, what } = spec;
  const disconnectVerb = spec.optIn ? `Turn off ${label}` : `Disconnect ${label}`;
  return {
    label,
    domain,
    what,
    accountLine: spec.accountLine,
    loginLabel: `Log in to ${label}`,
    disconnectVerb,
    connectLabel: spec.optIn ? 'Turn on…' : `Connect ${label}`,
    ...(spec.optIn ? { connectAriaLabel: `Turn on ${label}` } : {}),
    notConnectedSentence: spec.optIn ? 'Off' : 'Not connected',
    connectNote: spec.connectNote,
    declined: `Diggit needs access to ${domain} to read ${what}. Nothing was ${spec.optIn ? 'turned on' : 'connected'}.`,
    ...(spec.firstImportNote ? { firstImportNote: spec.firstImportNote } : {}),
    ...(spec.windowNote ? { windowNote: spec.windowNote } : {}),
    ...(spec.syncedNote ? { syncedNote: spec.syncedNote } : {}),
    ...(spec.hitCapNote ? { hitCapNote: spec.hitCapNote } : {}),
    ...(spec.partialNote ? { partialNote: spec.partialNote } : {}),
    ...(spec.syncAllNote ? { syncAllNote: spec.syncAllNote } : {}),
    errors: {
      auth_required: {
        sentence: spec.authRequired ?? `You're logged out of ${label}. Log in, then choose Sync now.`,
        finePrint: STILL_SEARCHABLE,
      },
      rate_limited: (time) => `${label} asked Diggit to slow down. Retrying at ${time}.`,
      schema_changed: {
        sentence: `Diggit needs an update for ${label}. Your saved items are safe and nothing was removed.`,
        finePrint: `${label} changed how it sends ${what}, so Diggit paused syncing it.`,
      },
      network: (time) =>
        `Diggit couldn't reach ${label}. Check your internet connection. It will try again at ${time}.`,
      platform_blocked: (time) =>
        `${label} is blocking requests from Diggit right now, so syncing is paused. Diggit will try again at ${time}.`,
      platform_blocked_untimed: {
        sentence: `${label} is asking you to confirm it's you, so Diggit stopped. Open ${label}, finish the check, then choose Sync now.`,
        finePrint: "Diggit won't try again by itself.",
      },
      unknown: `Something went wrong while syncing ${label}. Your saved items are safe.`,
    },
    pausedFinePrint: `${label} kept failing, so Diggit stopped trying automatically. If you're logged out of ${label}, log in first, then choose Try again. ${STILL_SEARCHABLE}`,
    connectFailure: (kind) => {
      switch (kind) {
        case 'auth_required':
          return spec.connectAuthRequired ?? `You're logged out of ${label}. Log in, then choose Connect ${label}.`;
        case 'rate_limited':
          return (
            spec.connectRateLimited ?? `${label} asked Diggit to slow down. Try connecting again in a few minutes.`
          );
        case 'network':
          return `Diggit couldn't reach ${label}. Check your internet connection and try again.`;
        case 'schema_changed':
          return `Diggit needs an update for ${label}. Choose Check for updates, then try again.`;
        case 'platform_blocked':
          return `${label} is blocking requests from Diggit right now. Try again later.`;
        default:
          return spec.connectDefault ?? `Diggit couldn't connect ${label}. Try again.`;
      }
    },
    toasts: {
      connected: spec.connectedToast,
      disconnectedKept: `${label} ${spec.optIn ? 'turned off' : 'disconnected'}. Your items are still here.`,
      disconnectedDeleted: (itemsText) => `${label} ${spec.optIn ? 'turned off' : 'disconnected'} and ${itemsText} deleted.`,
      disconnectFailed: spec.optIn
        ? `Couldn't finish turning off ${label}. Try again.`
        : `Couldn't finish disconnecting ${label}. Try again.`,
    },
    disconnectDialog: {
      title: spec.optIn ? `Turn off ${label}?` : `Disconnect ${label}?`,
      description: `Diggit will stop syncing ${label} and give back its access to ${domain}. Nothing changes on your ${label} account.`,
      syncingNote: ' The current sync will stop.',
      deleteLabel: (itemsText) => `Also delete ${label}'s ${itemsText} from Diggit`,
      deleteHelper: spec.deleteHelper,
      keep: spec.optIn ? `Keep ${label} on` : `Keep ${label} connected`,
      confirm: disconnectVerb,
      confirmDelete: `${disconnectVerb} and delete items`,
    },
  };
}

const X_HANDLE = /^[A-Za-z0-9_]+$/;

/**
 * The one switch for the capture-window note wording (04-11e decides it from the live check): true tells the
 * person they may minimize the window, false only that it must stay open. Both wordings are written below.
 */
export const CAPTURE_WINDOW_MINIMIZABLE: Record<'x' | 'linkedin', boolean> = { x: false, linkedin: false };

/**
 * Estimated minutes to import 100 items through the capture window, from the pacing (X: 5-10 s per 20 plus
 * capture time; LinkedIn: 5-10 s pacing plus a 2-4 s click wait per 10). 04-11e sets them from a live measurement.
 */
export const IMPORT_MINUTES_PER_100: Record<'x' | 'linkedin', number> = { x: 1, linkedin: 2 };

/** `about a minute` for 1, `about N minutes` otherwise. */
function aboutMinutes(minutes: number): string {
  return minutes === 1 ? 'about a minute' : `about ${minutes} minutes`;
}

/**
 * The note shown while a capture window is open: what it is, whether it may be minimized, and an estimated
 * time per 100 items. Pure: the caller passes the two constants above, so a test can pin every variant.
 */
export function windowNoteFor(platform: 'x' | 'linkedin', minimizable: boolean, minutesPer100: number): string {
  const time = `It takes ${aboutMinutes(minutesPer100)} per 100 ${platform === 'x' ? 'bookmarks' : 'saved posts'}.`;
  if (platform === 'x') {
    const keep = minimizable ? 'You can minimize it, but keep it open until the import finishes.' : 'Keep it open until the import finishes.';
    return `Diggit opened a small window on x.com. ${keep} ${time}`;
  }
  const keep = minimizable ? 'You can minimize it, but keep it open until it finishes.' : 'Keep it open until it finishes.';
  return `Diggit opened a small window on linkedin.com to read your saved posts slowly. ${keep} ${time}`;
}

/**
 * X's copy for a paging mode. 'scroll-last' (shipped) walks the whole list in a visible window;
 * 'newest-only' (the fallback while X paging is not confirmed) reads the newest page in an inactive tab with
 * no window, so it drops the window note and says honestly that older bookmarks are not loaded.
 */
export function xCopyFor(paging: typeof X_PAGING): PlatformCopy {
  const base = {
    label: 'X',
    domain: 'x.com',
    what: 'your bookmarks',
    // A bare handle gets its @; the fixed fallback label ("X account") and an already-prefixed handle pass through.
    accountLine: (name: string | undefined) => (name ? (X_HANDLE.test(name) ? `@${name}` : name) : 'X account'),
    authRequired: "You're logged out of X. Log in at x.com, then choose Sync now.",
    connectAuthRequired: "You're logged out of X. Log in at x.com, then choose Sync now.",
    connectedToast: 'X connected. Importing your bookmarks.',
    deleteHelper: "This can't be undone. Connecting again re-imports your bookmarks.",
  };
  if (paging === 'newest-only') {
    return copyFor({
      ...base,
      connectNote:
        'Diggit will ask Chrome for access to x.com. It only reads your bookmarks, using the X login you already have.',
      firstImportNote: FIRST_IMPORT_NOTE,
      syncedNote: "Diggit reads your newest bookmarks each time it syncs. X doesn't let it load older ones yet.",
    });
  }
  return copyFor({
    ...base,
    connectNote:
      'Diggit will ask Chrome for access to x.com. It only reads your bookmarks, using the X login you already have. The first import opens a small window and scrolls through them slowly.',
    firstImportNote: 'The first import can take several minutes. You can keep searching while it runs.',
    windowNote: windowNoteFor('x', CAPTURE_WINDOW_MINIMIZABLE.x, IMPORT_MINUTES_PER_100.x),
    syncedNote: 'Automatic syncs check your newest bookmarks. Choose Sync now to read the whole list.',
  });
}

/** Every per-platform string, in one place. Reddit's entries are the Phase 2 strings, unchanged. */
export const PLATFORM_COPY: Record<Platform, PlatformCopy> = {
  reddit: copyFor({
    label: 'Reddit',
    domain: 'reddit.com',
    what: 'your saves',
    accountLine: (name) => (name ? `u/${name}` : undefined),
    connectNote:
      'Diggit will ask Chrome for access to reddit.com. It only reads your saved posts and comments, using the Reddit login you already have.',
    firstImportNote: FIRST_IMPORT_NOTE,
    hitCapNote:
      'Reddit only lists your most recent 1,000 saves. Diggit keeps everything it has seen, even after Reddit stops listing it.',
    connectedToast: 'Reddit connected. Importing your saves.',
    deleteHelper:
      "This can't be undone. Connecting again re-imports what Reddit still lists, up to your 1,000 most recent saves.",
  }),
  x: xCopyFor(X_PAGING),
  youtube: copyFor({
    label: 'YouTube',
    domain: 'youtube.com',
    what: 'your Watch Later and Liked videos',
    accountLine: (name) => name || 'YouTube account',
    connectNote:
      'Diggit will ask Chrome for access to youtube.com. It only reads your Watch Later and Liked videos, using the YouTube login you already have.',
    firstImportNote: FIRST_IMPORT_NOTE,
    partialNote: (lists) =>
      `Imported the first part of ${lists.map((key) => LIST_LABELS[key] ?? key).join(' and ')}; YouTube didn't allow loading more yet`,
    authRequired:
      "You're logged out of YouTube, or it's asking you to accept its terms. Open YouTube, sort that out, then choose Sync now.",
    connectedToast: 'YouTube connected. Importing your Watch Later and Liked videos.',
    deleteHelper: "This can't be undone. Connecting again re-imports your Watch Later and Liked videos.",
  }),
  linkedin: copyFor({
    label: 'LinkedIn',
    domain: 'linkedin.com',
    what: 'your saved posts',
    accountLine: (name) => name || 'LinkedIn account',
    optIn: true,
    connectNote:
      "LinkedIn's terms don't allow automated access, so Diggit shows a notice before it turns on. It only reads your saved posts, slowly, when you ask.",
    windowNote: windowNoteFor('linkedin', CAPTURE_WINDOW_MINIMIZABLE.linkedin, IMPORT_MINUTES_PER_100.linkedin),
    syncedNote: 'LinkedIn only syncs when you choose Sync now.',
    hitCapNote: 'Diggit reads your 5,000 most recent saved posts. It keeps everything it has already imported.',
    syncAllNote: 'Sync all skips LinkedIn. Use its own Sync now.',
    connectAuthRequired: "You're logged out of LinkedIn. Log in, then turn it on again.",
    connectRateLimited: 'LinkedIn asked Diggit to slow down. Try turning it on again in a few minutes.',
    connectDefault: "Diggit couldn't turn on LinkedIn. Try again.",
    connectedToast: 'LinkedIn turned on. Importing your saved posts.',
    deleteHelper:
      "This can't be undone. Turning LinkedIn on again shows the notice first, then re-imports your saved posts.",
  }),
};

export function deriveStatus(row: SyncStateRow | undefined, ctx: StatusContext): DerivedStatus {
  const platform = ctx.platform ?? 'reddit';
  const copy = PLATFORM_COPY[platform];
  const optIn = getPlatform(platform).requiresConsent === true;
  const base = {
    syncNowDisabled: false,
    syncNowLabel: 'Sync now',
    connectLabel: copy.connectLabel,
    ...(copy.connectAriaLabel ? { connectAriaLabel: copy.connectAriaLabel } : {}),
    connectDisabled: false,
    loginLabel: copy.loginLabel,
    disconnectLabel: copy.disconnectVerb,
    syncing: false,
    attention: false,
  };

  if (!row?.connected) {
    if (ctx.connecting) {
      return {
        ...base,
        kind: 'connecting',
        sentence: 'Waiting for Chrome…',
        actions: ['connect'],
        connectLabel: 'Connecting…',
        connectDisabled: true,
      };
    }
    // An opt-in platform never offers a filled Connect: accent stays off the action that carries account risk.
    const primary = optIn ? {} : { primary: 'connect' as const };
    if (ctx.declined) {
      return {
        ...base,
        kind: 'declined',
        sentence: copy.declined,
        actions: ['connect'],
        ...primary,
      };
    }
    return {
      ...base,
      kind: 'not_connected',
      sentence: copy.notConnectedSentence,
      finePrint: copy.connectNote,
      actions: ['connect'],
      ...primary,
    };
  }

  const account = copy.accountLine(row.accountName);
  const leased = row.lease !== undefined && row.lease.expiresAt > ctx.now;
  const backingOff = row.backoff !== undefined && row.backoff.until > ctx.now;

  // A timed error whose retry time has passed (or never existed) is over: the row reads as its
  // next state instead of promising a retry at a time that is gone. The exception is a
  // platform_blocked with no retry time at all (a login checkpoint): nothing retries it, so it
  // stays until a committed page clears it.
  let error: ErrorKind | undefined;
  let retryAt: number | undefined;
  if (row.error) {
    if (TIMED_KINDS.includes(row.error.kind)) {
      const t = row.error.retryAt ?? row.backoff?.until;
      if (t !== undefined && t > ctx.now) {
        error = row.error.kind;
        retryAt = t;
      } else if (t === undefined && row.error.kind === 'platform_blocked') {
        error = 'platform_blocked';
      }
    } else {
      error = row.error.kind;
    }
  }

  const syncing = leased || (row.job !== undefined && error === undefined && !backingOff);

  // Repeated automatic failures stopped this platform (and only this platform) from syncing by itself.
  if (!syncing && (row.consecutiveFailures ?? 0) >= FAILURE_PAUSE_AT) {
    return {
      ...base,
      kind: 'paused',
      sentence: 'Paused after repeated errors',
      finePrint: copy.pausedFinePrint,
      account,
      actions: ['syncNow', 'disconnect'],
      primary: 'syncNow',
      syncNowLabel: 'Try again',
      attention: true,
    };
  }

  if (!syncing && error !== undefined) {
    return {
      ...base,
      ...errorCopy(copy, error, retryAt),
      kind: error,
      account,
      attention: ATTENTION_KINDS.includes(error),
      syncNowDisabled: (error === 'rate_limited' || error === 'platform_blocked') && retryAt !== undefined,
      syncNowLabel: error === 'unknown' ? 'Try syncing again' : 'Sync now',
      retryAt,
    };
  }

  if (syncing || row.lastSyncedAt === undefined) {
    const firstImport = !row.firstImportDone && !row.partialImport ? copy.firstImportNote : undefined;
    const windowNote = row.session?.mode === 'visible-window' ? copy.windowNote : undefined;
    return {
      ...base,
      kind: 'syncing',
      sentence: ctx.count > 0 ? `Syncing… ${items(ctx.count)}` : 'Syncing…',
      ...(firstImport ? { finePrint: firstImport } : {}),
      ...(windowNote ? { windowNote } : {}),
      account,
      actions: ['syncNow', 'disconnect'],
      syncNowDisabled: true,
      syncNowLabel: 'Syncing…',
      syncing: true,
    };
  }

  // A walk that stopped early says so plainly (never an error); otherwise the cap note, then the
  // platform's standing note about how it syncs.
  const reason = row.partialImport?.reason;
  const walk = reason !== undefined ? walkNote(copy.label, reason, ctx.count) : undefined;
  const finePrint =
    walk ??
    (row.partialImport && reason === undefined && copy.partialNote
      ? copy.partialNote(row.partialImport.lists)
      : row.lastFullImport?.outcome === 'hitCap'
        ? copy.hitCapNote
        : copy.syncedNote);
  return {
    ...base,
    kind: 'synced',
    sentence: `Synced ${syncedAgo(row.lastSyncedAt, ctx.now)} · ${items(ctx.count)}`,
    finePrint,
    account,
    actions: ['syncNow', 'disconnect'],
  };
}

/**
 * The header's attention wording for the platforms that need it: one name (`X needs attention`), a
 * count for several (`2 platforms need attention`), nothing for none. The indicator, the header
 * button's tooltip and its accessible name all show this one text.
 */
export function attentionText(labels: readonly string[]): string | undefined {
  if (labels.length === 0) return undefined;
  if (labels.length === 1) return `${labels[0]} needs attention`;
  return `${labels.length} platforms need attention`;
}

/** UI-SPEC copy, verbatim, for one error kind. `retryAt` is set for the timed kinds. */
function errorCopy(
  copy: PlatformCopy,
  kind: ErrorKind,
  retryAt: number | undefined,
): Pick<DerivedStatus, 'sentence' | 'finePrint' | 'actions' | 'primary'> {
  const time = retryAt === undefined ? '' : timeOf(retryAt);
  switch (kind) {
    case 'auth_required':
      return {
        sentence: copy.errors.auth_required.sentence,
        finePrint: copy.errors.auth_required.finePrint,
        actions: ['login', 'syncNow', 'disconnect'],
        primary: 'login',
      };
    case 'rate_limited':
      return {
        sentence: copy.errors.rate_limited(time),
        actions: ['syncNow', 'disconnect'],
      };
    case 'schema_changed':
      return {
        sentence: copy.errors.schema_changed.sentence,
        finePrint: copy.errors.schema_changed.finePrint,
        actions: ['checkUpdates', 'syncNow', 'disconnect'],
        primary: 'checkUpdates',
      };
    case 'network':
      return {
        sentence: copy.errors.network(time),
        actions: ['syncNow', 'disconnect'],
      };
    case 'platform_blocked':
      if (retryAt === undefined) {
        return {
          sentence: copy.errors.platform_blocked_untimed.sentence,
          finePrint: copy.errors.platform_blocked_untimed.finePrint,
          actions: ['syncNow', 'disconnect'],
        };
      }
      return {
        sentence: copy.errors.platform_blocked(time),
        actions: ['syncNow', 'disconnect'],
      };
    case 'unknown':
      return {
        sentence: copy.errors.unknown,
        actions: ['syncNow', 'disconnect'],
      };
  }
}

/**
 * One sentence for a Connect that was granted site access but failed afterwards (the account
 * lookup was refused). `kind` is the error the failed attempt just recorded, if any.
 */
export function connectFailureMessage(kind: ErrorKind | undefined, platform: Platform = 'reddit'): string {
  return PLATFORM_COPY[platform].connectFailure(kind);
}

const conjunction = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

/**
 * The importing wording of the app shell, naming the platforms whose first import is running.
 * `labels` come in PLATFORMS order. With Reddit alone the strings are the Phase 2 literals.
 */
export function importingCopy(labels: string[]): { placeholder: string; status: string; suffix: string } {
  const names = conjunction.format(labels);
  const redditOnly = labels.length === 1 && labels[0] === 'Reddit';
  return {
    placeholder: `Importing from ${names}…`,
    status: redditOnly ? 'Importing your Reddit saves' : `Importing your saves from ${names}`,
    suffix: ` · Still importing from ${names}`,
  };
}
