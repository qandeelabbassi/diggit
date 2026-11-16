import { z } from 'zod';

/**
 * Minimal, loose shapes only; zod strips every other key. LinkedIn exposes no documented data
 * contract, so a page is either the rendered saved-post cards read by `dom-extract.ts` or the
 * JSON the page itself loaded (spike S3 decides which, see `LINKEDIN_SOURCE`). The envelope and
 * each entry are parsed separately (SYNC-05): a broken envelope is `schema_changed`, one odd
 * entry is skipped and counted.
 */

/** One rendered card. Every field is optional here so a card that lacks one is counted, not fatal. */
export const DomCard = z.object({
  urn: z.string().nullish(),
  author: z.string().nullish(),
  text: z.string().nullish(),
  kind: z.string().nullish(),
});

/** The rendered-cards page. Entries stay `unknown` so each is read on its own. */
export const DomPage = z.object({
  source: z.literal('dom'),
  cards: z.array(z.unknown()),
  endMarker: z.boolean().optional(),
  emptyState: z.boolean().optional(),
  /** All cards the page holds right now (the response's `cards` are only the new batch). */
  total: z.number().optional(),
  /** The "Show more results" button is on the page. */
  moreButton: z.boolean().optional(),
  /** The capture session saw the button stay gone with no click waiting for its cards: the list ended. */
  endSettled: z.boolean().optional(),
});

/**
 * One element of the page's own JSON. The URN may sit under `urn` or `entityUrn` and the author
 * is a name or an object carrying one; nothing else is read.
 */
export const JsonElement = z.object({
  urn: z.string().nullish(),
  entityUrn: z.string().nullish(),
  type: z.string().nullish(),
  kind: z.string().nullish(),
  author: z.union([z.string(), z.object({ name: z.string().nullish() })]).nullish(),
  text: z.string().nullish(),
});

/** The page's own JSON, wrapped by the reader as {source: 'json'}. */
export const JsonPage = z.object({
  source: z.literal('json'),
  elements: z.array(z.unknown()),
  paging: z
    .object({
      start: z.number().optional(),
      count: z.number().optional(),
      total: z.number().optional(),
    })
    .optional(),
  endMarker: z.boolean().optional(),
});

export type DomCardType = z.infer<typeof DomCard>;
export type DomPageType = z.infer<typeof DomPage>;
export type JsonElementType = z.infer<typeof JsonElement>;
export type JsonPageType = z.infer<typeof JsonPage>;

/** What the connector accepts from a capture session's response text. */
export const LinkedInPage = z.discriminatedUnion('source', [DomPage, JsonPage]);
export type LinkedInPageType = z.infer<typeof LinkedInPage>;
