import { z } from 'zod';

/**
 * Minimal required fields only; zod strips every other key. Reddit's listing JSON is
 * undocumented, so the envelope and each child are parsed separately (SYNC-05): a broken
 * envelope is `schema_changed`, one odd child is skipped and counted.
 *
 * Checked against the live recordings (02-06): every t3/t1 field below was present on all 271
 * saved children, so the `.default()`s only guard against future optionality.
 */

/** `/api/me.json` for a logged-in session. */
export const Me = z.object({
  kind: z.literal('t2'),
  data: z.object({ name: z.string() }),
});

/** A saved post. `author` is the string `[deleted]` for removed accounts. */
export const T3 = z.object({
  kind: z.literal('t3'),
  data: z.object({
    name: z.string().regex(/^t3_[a-z0-9]+$/),
    title: z.string(),
    selftext: z.string().default(''),
    subreddit: z.string(),
    author: z.string(),
    /** Epoch SECONDS, may be fractional. */
    created_utc: z.number(),
    permalink: z.string().startsWith('/'),
    over_18: z.boolean().default(false),
  }),
});

/** A saved comment. `link_title` is the parent post's title when shown on a user page. */
export const T1 = z.object({
  kind: z.literal('t1'),
  data: z.object({
    name: z.string().regex(/^t1_[a-z0-9]+$/),
    body: z.string(),
    link_title: z.string().default(''),
    subreddit: z.string(),
    author: z.string(),
    created_utc: z.number(),
    permalink: z.string().startsWith('/'),
    over_18: z.boolean().default(false),
  }),
});

/** Envelope only: children stay `unknown` so each one is parsed (and can fail) on its own. */
export const Listing = z.object({
  kind: z.literal('Listing'),
  data: z.object({
    after: z.string().nullable(),
    children: z.array(z.unknown()),
  }),
});

export type MeType = z.infer<typeof Me>;
export type T3Type = z.infer<typeof T3>;
export type T1Type = z.infer<typeof T1>;
