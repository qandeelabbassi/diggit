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

const ContentText = z.object({ content: z.string() });

/**
 * The newer list row (a view model). `contentId` is checked on the raw entry first, like `videoId`.
 * The thumbnail, badges and metadata rows stay loose here and are read defensively in normalize,
 * because their nesting moves more often than the title does.
 */
export const LockupViewModel = z.object({
  contentId: z.string(),
  contentType: optional(z.string()),
  contentImage: z.unknown().optional(),
  metadata: z.object({
    lockupMetadataViewModel: z.object({
      title: ContentText,
      description: optional(ContentText),
      metadata: z.unknown().optional(),
    }),
  }),
});
export type LockupViewModelType = z.infer<typeof LockupViewModel>;

/** One metadata part: `{text: {content, commandRuns?}}`. Parts without text (avatars) fail and are skipped. */
export const MetadataPart = z.object({ text: ContentText });

/** The keys the connector reads. Unknown keys are stripped by zod. */
export const ENTRY_KEYS = ['playlistVideoRenderer', 'lockupViewModel'] as const;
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

/** A first page needs the page data object with its header or contents; anything else is a format change. */
export function isFirstPageEnvelope(initialData: unknown): boolean {
  return isRecord(initialData) && (isRecord(initialData.contents) || isRecord(initialData.header));
}

/** A browse answer carries its items under one of two top-level keys. */
export function isBrowseEnvelope(json: unknown): boolean {
  return isRecord(json) && (Array.isArray(json.onResponseReceivedActions) || isRecord(json.continuationContents));
}

/**
 * The slice of ytcfg a continuation request needs. It rides inside the cursor, so it is an explicit
 * whitelist with small caps: no user agent, no experiment flags, nothing that identifies the user
 * beyond what the request itself must send.
 */
export const BrowseContext = z.object({
  INNERTUBE_CONTEXT: z.unknown().optional(),
  INNERTUBE_CONTEXT_CLIENT_NAME: optional(z.union([z.string().max(32), z.number()])),
  INNERTUBE_CONTEXT_CLIENT_VERSION: optional(z.string().max(64)),
  SESSION_INDEX: optional(z.union([z.string().max(8), z.number()])),
  DELEGATED_SESSION_ID: optional(z.string().max(128)),
});
export type YouTubeBrowseContext = z.infer<typeof BrowseContext>;

const ClientContext = z.object({
  clientName: optional(z.string().max(32)),
  clientVersion: optional(z.string().max(64)),
  gl: optional(z.string().max(8)),
  visitorData: optional(z.string().max(512)),
});

/** Whitelist the browse context out of ytcfg. `hl` is forced to English so relative dates parse. */
export function buildBrowseContext(ytcfg: unknown): YouTubeBrowseContext {
  const config = BrowseContext.safeParse(ytcfg);
  const picked: YouTubeBrowseContext = config.success ? { ...config.data } : {};
  const raw = isRecord(ytcfg) ? ytcfg.INNERTUBE_CONTEXT : undefined;
  delete picked.INNERTUBE_CONTEXT;
  if (isRecord(raw)) {
    const client = ClientContext.safeParse(raw.client);
    const lockedSafetyMode = isRecord(raw.user) ? raw.user.lockedSafetyMode : undefined;
    const trimmed: Record<string, unknown> = {
      client: { hl: 'en', ...(client.success ? stripUndefined(client.data) : {}) },
    };
    if (typeof lockedSafetyMode === 'boolean') trimmed.user = { lockedSafetyMode };
    picked.INNERTUBE_CONTEXT = trimmed;
  }
  return stripUndefined(picked);
}

function stripUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

/**
 * The cursor this connector writes: per list null (not started), a continuation token, 'done' or
 * 'blocked' (the continuation was refused this run), plus the browse context. A cursor that does not
 * parse is treated as no cursor, so a corrupt one restarts from the top instead of failing.
 */
export const Cursor = z.object({
  wl: z.string().nullable(),
  ll: z.string().nullable(),
  ctx: optional(BrowseContext),
});
export type CursorType = z.infer<typeof Cursor>;
