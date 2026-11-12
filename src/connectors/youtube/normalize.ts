import type { NormalizedItem } from '@/connectors/types';
import { PlaylistVideoRenderer, textOf, type EntryKey } from './schema';

/**
 * Stored item urls always use this fixed web origin, never the injected test origin, so a
 * fake server on http://127.0.0.1:{port} cannot leak into stored data (and `safeHref` only
 * accepts https).
 */
export const YOUTUBE_WEB_ORIGIN = 'https://www.youtube.com';

/** Stored text cap (T-04-06). */
export const MAX_TEXT_CHARS = 10_000;

/** The list tags an item can carry; the row maps them to display labels. */
export type ListTag = 'watch_later' | 'liked';

/** A YouTube video id: validated before any url is built from it (T-04-06). */
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const DURATION = /^\d{1,2}(:\d{2}){1,2}$/;

export type NormalizeResult =
  | { ok: true; item: NormalizedItem }
  | { ok: false; reason: 'placeholder' | 'no_id' | 'unknown_kind' | 'invalid' };

const PLACEHOLDER_TITLES = new Set(['[private video]', '[deleted video]']);

function clean(raw: string, max: number): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, max);
}

export function formatDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${ss}` : `${minutes}:${ss}`;
}

/** The size-sorted https thumbnail, or the id-derived default when the page gives none usable. */
function pickThumbnail(urls: { url: string; width?: number }[], videoId: string): string {
  const usable = urls
    .filter((entry) => entry.url.length <= 2000 && entry.url.startsWith('https://'))
    .sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
  return usable[0]?.url ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

function legacyDuration(lengthText: string, lengthSeconds: string | number | undefined): string | undefined {
  if (DURATION.test(lengthText)) return lengthText;
  const seconds = typeof lengthSeconds === 'string' ? Number(lengthSeconds) : lengthSeconds;
  if (seconds !== undefined && Number.isInteger(seconds) && seconds >= 0 && seconds < 360_000) {
    return formatDuration(seconds);
  }
  return undefined;
}

/**
 * Normalise one list entry. Never throws: a placeholder, an entry with no video id, an unknown
 * renderer or one that fails its schema is reported so the caller can count it (SYNC-05).
 */
export function normalizeEntry(shape: EntryKey, raw: unknown, list: ListTag, now: number): NormalizeResult {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, reason: 'invalid' };

  if (shape === 'playlistVideoRenderer') {
    const idRaw = (raw as { videoId?: unknown }).videoId;
    if (idRaw === undefined || idRaw === null || idRaw === '') return { ok: false, reason: 'no_id' };
    const parsed = PlaylistVideoRenderer.safeParse(raw);
    if (!parsed.success || !VIDEO_ID.test(parsed.data.videoId)) return { ok: false, reason: 'invalid' };
    const d = parsed.data;
    const title = clean(textOf(d.title), MAX_TEXT_CHARS);
    if (PLACEHOLDER_TITLES.has(title.toLowerCase())) return { ok: false, reason: 'placeholder' };
    const channel = clean(textOf(d.shortBylineText), 500);
    const duration = legacyDuration(textOf(d.lengthText).trim(), d.lengthSeconds);
    return {
      ok: true,
      item: buildItem({
        videoId: d.videoId,
        title,
        description: textOf(d.descriptionSnippet),
        channel,
        duration,
        thumbnail: pickThumbnail(d.thumbnail?.thumbnails ?? [], d.videoId),
        list,
        now,
      }),
    };
  }

  return { ok: false, reason: 'unknown_kind' };
}

interface ItemParts {
  videoId: string;
  title: string;
  description: string;
  channel: string;
  duration: string | undefined;
  thumbnail: string;
  list: ListTag;
  now: number;
}

function buildItem(parts: ItemParts): NormalizedItem {
  const item: NormalizedItem = {
    id: `youtube:${parts.videoId}`,
    platform: 'youtube',
    kind: 'post',
    title: parts.title,
    text: clean(parts.description, MAX_TEXT_CHARS),
    url: `${YOUTUBE_WEB_ORIGIN}/watch?v=${parts.videoId}`,
    // Task 3 reads the list's "N units ago" text; until then the first-seen time is the honest date.
    dateKind: 'saved',
    sortDate: parts.now,
    nsfw: false,
    lists: [parts.list],
    media: {
      kind: 'video',
      thumbnail: parts.thumbnail,
      ...(parts.duration === undefined ? {} : { duration: parts.duration }),
    },
  };
  if (parts.channel !== '') item.author = parts.channel;
  return item;
}
