import type { NormalizedItem } from '@/connectors/types';
import { z } from 'zod';
import { parseRelativeAge } from './dates';
import { findKeys, LockupViewModel, MetadataPart, PlaylistVideoRenderer, textOf, type EntryKey } from './schema';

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

const LOCKUP_VIDEO = 'LOCKUP_CONTENT_TYPE_VIDEO';
const Sources = z.array(z.object({ url: z.string(), width: z.number().optional().catch(undefined) }));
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

/** The pieces of a "12K views • 3 weeks ago" line, so each can be tried as an age. */
function splitInfo(line: string): string[] {
  return line
    .split(/[•·]/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

function legacyDuration(lengthText: string, lengthSeconds: string | number | undefined): string | undefined {
  if (DURATION.test(lengthText)) return lengthText;
  const seconds = typeof lengthSeconds === 'string' ? Number(lengthSeconds) : lengthSeconds;
  if (seconds !== undefined && Number.isInteger(seconds) && seconds >= 0 && seconds < 360_000) {
    return formatDuration(seconds);
  }
  return undefined;
}


/** A lockup's thumbnail sources: the first `sources` array found under the image. */
function lockupSources(contentImage: unknown): { url: string; width?: number }[] {
  for (const { value } of findKeys(contentImage, ['sources'])) {
    const parsed = Sources.safeParse(value);
    if (parsed.success) return parsed.data.map((s) => (s.width === undefined ? { url: s.url } : s));
  }
  return [];
}

/** The duration badge: the first thumbnailBadgeViewModel text that reads like a length. */
function lockupDuration(contentImage: unknown): string | undefined {
  for (const { value } of findKeys(contentImage, ['thumbnailBadgeViewModel'])) {
    const text = (value as { text?: unknown } | null)?.text;
    const content = typeof text === 'string' ? text : (text as { content?: unknown } | null)?.content;
    if (typeof content === 'string' && DURATION.test(content.trim())) return content.trim();
  }
  return undefined;
}

const NOT_A_CHANNEL = /\b(views?|watching|subscribers?)\b|\bago$/i;

/**
 * The channel and every other metadata text of a lockup. The channel is the part that links to a
 * channel page; when none does, the first part of the first row, unless it reads like a count or age.
 */
function lockupMetadata(metadata: unknown): { channel: string; texts: string[] } {
  const rows = findKeys(metadata, ['metadataRows'])[0]?.value;
  const texts: string[] = [];
  let linked = '';
  let firstPart = '';
  if (Array.isArray(rows)) {
    for (const [rowIndex, row] of rows.entries()) {
      const parts = (row as { metadataParts?: unknown } | null)?.metadataParts;
      if (!Array.isArray(parts)) continue;
      for (const [partIndex, part] of parts.entries()) {
        const parsed = MetadataPart.safeParse(part);
        if (!parsed.success) continue;
        const content = clean(parsed.data.text.content, 500);
        if (content === '') continue;
        texts.push(content);
        if (rowIndex === 0 && partIndex === 0) firstPart = content;
        if (linked === '' && findKeys(part, ['browseEndpoint']).some((m) => typeof (m.value as { browseId?: unknown } | null)?.browseId === 'string')) {
          linked = content;
        }
      }
    }
  }
  const channel = linked !== '' ? linked : NOT_A_CHANNEL.test(firstPart) ? '' : firstPart;
  return { channel, texts };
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
        ageTexts: splitInfo(textOf(d.videoInfo)),
        list,
        now,
      }),
    };
  }

  if (shape === 'lockupViewModel') {
    const idRaw = (raw as { contentId?: unknown }).contentId;
    if (idRaw === undefined || idRaw === null || idRaw === '') return { ok: false, reason: 'no_id' };
    const type = (raw as { contentType?: unknown }).contentType;
    // A playlist, channel or shelf lockup is not a video: skipped, never a format problem.
    if (typeof type === 'string' && type !== LOCKUP_VIDEO) return { ok: false, reason: 'unknown_kind' };
    const parsed = LockupViewModel.safeParse(raw);
    if (!parsed.success || !VIDEO_ID.test(parsed.data.contentId)) return { ok: false, reason: 'invalid' };
    const d = parsed.data;
    const meta = d.metadata.lockupMetadataViewModel;
    const title = clean(meta.title.content, MAX_TEXT_CHARS);
    if (PLACEHOLDER_TITLES.has(title.toLowerCase())) return { ok: false, reason: 'placeholder' };
    const { channel, texts } = lockupMetadata(meta.metadata);
    return {
      ok: true,
      item: buildItem({
        videoId: d.contentId,
        title,
        description: meta.description?.content ?? '',
        channel,
        duration: lockupDuration(d.contentImage),
        thumbnail: pickThumbnail(lockupSources(d.contentImage), d.contentId),
        ageTexts: texts,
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
  /** Candidate "N units ago" texts from the row; the first one that parses dates the item. */
  ageTexts: string[];
  list: ListTag;
  now: number;
}

/** The posted date approximated from the list text, or null when no candidate reads as an English age. */
function approximatePosted(texts: string[], now: number): number | null {
  for (const text of texts) {
    const posted = parseRelativeAge(text, now);
    if (posted !== null) return posted;
  }
  return null;
}

function buildItem(parts: ItemParts): NormalizedItem {
  const posted = approximatePosted(parts.ageTexts, parts.now);
  const item: NormalizedItem = {
    id: `youtube:${parts.videoId}`,
    platform: 'youtube',
    kind: 'post',
    title: parts.title,
    text: clean(parts.description, MAX_TEXT_CHARS),
    url: `${YOUTUBE_WEB_ORIGIN}/watch?v=${parts.videoId}`,
    // An approximate posted date when the list text parses; otherwise the first-seen time, honestly
    // labelled as the save date. The store keeps whichever was written first.
    dateKind: posted === null ? 'saved' : 'posted',
    sortDate: posted ?? parts.now,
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
