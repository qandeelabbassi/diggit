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
});

export type DomCardType = z.infer<typeof DomCard>;
export type DomPageType = z.infer<typeof DomPage>;

/** What the connector accepts from a capture session's response text. */
export const LinkedInPage = z.discriminatedUnion('source', [DomPage]);
export type LinkedInPageType = z.infer<typeof LinkedInPage>;
