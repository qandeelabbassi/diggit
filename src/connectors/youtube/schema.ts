import { z } from 'zod';

/**
 * YouTube's page data (ytInitialData, browse JSON) is undocumented and changes without notice, so
 * nothing here depends on a fixed depth: renderer arrays are located by key name anywhere in the
 * tree, and each entry is parsed on its own (SYNC-05). A broken envelope is `schema_changed`, one
 * odd entry is skipped and counted. Optional parts use `.catch(undefined)` so a wrongly typed extra
 * never costs the whole entry; only the parts an item cannot exist without are required.
 */

const optional = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined);

/** YouTube text is either `{simpleText}` or `{runs: [{text}]}`. */
export const Text = z.union([
  z.object({ simpleText: z.string() }),
  z.object({ runs: z.array(z.object({ text: z.string() })) }),
]);
export type TextType = z.infer<typeof Text>;

/** Plain string out of either text form, '' when absent. */
export function textOf(text: TextType | undefined): string {
  if (text === undefined) return '';
  if ('simpleText' in text) return text.simpleText;
  return text.runs.map((run) => run.text).join('');
}

const Thumbnails = z.object({
  thumbnails: z.array(z.object({ url: z.string(), width: optional(z.number()) })),
});

/** The legacy playlist row. `videoId` is checked on the raw entry first so a missing id is a skip, not a failure. */
export const PlaylistVideoRenderer = z.object({
  videoId: z.string(),
  title: Text,
  shortBylineText: optional(Text),
  lengthText: optional(Text),
  lengthSeconds: optional(z.union([z.string(), z.number()])),
  thumbnail: optional(Thumbnails),
  videoInfo: optional(Text),
  descriptionSnippet: optional(Text),
});
export type PlaylistVideoRendererType = z.infer<typeof PlaylistVideoRenderer>;

/** The keys the connector reads. Unknown keys are stripped by zod. */
export const ENTRY_KEYS = ['playlistVideoRenderer'] as const;
export type EntryKey = (typeof ENTRY_KEYS)[number];

const MAX_DEPTH = 64;
const MAX_NODES = 250_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Every value stored under one of `keys`, in document order. A matched node is not searched
 * further, so a renderer is never confused with something nested inside it. Bounded in depth and
 * node count: the input is page content and must not be able to cost much.
 */
export function findKeys(root: unknown, keys: readonly string[]): { key: string; value: unknown }[] {
  const found: { key: string; value: unknown }[] = [];
  let nodes = 0;
  const walk = (node: unknown, depth: number): void => {
    if (typeof node !== 'object' || node === null || depth > MAX_DEPTH || nodes > MAX_NODES) return;
    nodes += 1;
    if (Array.isArray(node)) {
      for (const child of node) walk(child, depth + 1);
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (keys.includes(key)) found.push({ key, value });
      else walk(value, depth + 1);
    }
  };
  walk(root, 0);
  return found;
}

/** Text out of an object found by key (the owner text in the page header), '' when there is none. */
export function findText(root: unknown, key: string): string {
  for (const { value } of findKeys(root, [key])) {
    const parsed = Text.safeParse(value);
    if (parsed.success) {
      const text = textOf(parsed.data).replace(/\s+/g, ' ').trim();
      if (text !== '') return text;
    }
  }
  return '';
}

/** Every list entry on a page, in document order, with the renderer shape it came in. */
export function findEntries(root: unknown): { key: EntryKey; value: unknown }[] {
  return findKeys(root, ENTRY_KEYS) as { key: EntryKey; value: unknown }[];
}

function hasEntry(node: unknown): boolean {
  return findEntries(node).length > 0;
}

function tokenIn(node: unknown): string | null {
  for (const { value } of findKeys(node, ['continuationCommand'])) {
    if (isRecord(value) && typeof value.token === 'string' && value.token !== '') return value.token;
  }
  return null;
}

/**
 * The continuation token that follows the list: found as any `continuationCommand.token` under the
 * trailing element of the array that holds the entries. The array's last element decides, so a sort
 * menu in the header can never be mistaken for pagination. Falls back to a `continuationItem*`
 * renderer anywhere when no array holds entries directly.
 */
export function findContinuationToken(root: unknown): string | null {
  let token: string | null = null;
  let sawContainer = false;
  let nodes = 0;
  const walk = (node: unknown, depth: number): void => {
    if (typeof node !== 'object' || node === null || depth > MAX_DEPTH || nodes > MAX_NODES) return;
    nodes += 1;
    if (Array.isArray(node)) {
      if (node.some((element) => hasEntry(element))) {
        sawContainer = true;
        const last = node[node.length - 1];
        token = hasEntry(last) ? null : tokenIn(last);
      }
      for (const child of node) walk(child, depth + 1);
      return;
    }
    for (const value of Object.values(node)) walk(value, depth + 1);
  };
  walk(root, 0);
  if (sawContainer) return token;
  for (const { value } of findKeys(root, ['continuationItemRenderer', 'continuationItemViewModel'])) {
    const found = tokenIn(value);
    if (found !== null) return found;
  }
  return null;
}
