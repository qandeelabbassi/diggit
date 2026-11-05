import type { Item, Platform } from '@/db/db';

/** Bump when the embedded text recipe changes: stored vectors built from older text are then stale. */
export const TEXT_VERSION = 1;

/** Lower-cased whole-field placeholders that platforms leave where content used to be. */
export const PLACEHOLDERS: ReadonlySet<string> = new Set([
  '[removed]',
  '[deleted]',
  '[deleted by user]',
  '[removed by moderator]',
  '[private video]',
  '[deleted video]',
]);

export const PLATFORM_LABEL_FOR_EMBED: Record<Platform, string> = {
  x: 'X',
  reddit: 'Reddit',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
};

/** Pre-truncation in UTF-16 code units, before the embedder applies its own token cap. */
const MAX_UNITS = 1500;

/** A trimmed field, or '' when it is empty or a whole-field placeholder. */
function clean(value: string | undefined): string {
  const v = (value ?? '').trim();
  return v === '' || PLACEHOLDERS.has(v.toLowerCase()) ? '' : v;
}

function truncate(text: string): string {
  if (text.length <= MAX_UNITS) return text;
  let end = MAX_UNITS;
  const last = text.charCodeAt(end - 1);
  // The cut would fall between a high and a low surrogate: step back one unit.
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

/**
 * The text that gets embedded for an item: a context line, then the title, then the body.
 * Returns null when there is no real text to embed (all placeholders, or a comment with no body),
 * so such an item never receives a vector.
 */
export function buildEmbedText(item: Item): string | null {
  const title = clean(item.title);
  const body = clean(item.text);
  if (item.kind === 'comment' ? body === '' : title === '' && body === '') return null;

  let context = clean(item.context);
  let author = clean(item.author);
  const isReddit = item.platform === 'reddit';
  if (context.startsWith('r/')) context = context.slice(2);
  if (author.startsWith('u/')) author = author.slice(2);

  const segments = [
    PLATFORM_LABEL_FOR_EMBED[item.platform],
    context === '' ? '' : isReddit ? `r/${context}` : context,
    author === '' ? '' : isReddit ? `u/${author}` : author,
  ].filter((s) => s !== '');

  const lines = [segments.join(' · '), title, body].filter((l) => l !== '');
  return truncate(lines.join('\n'));
}
