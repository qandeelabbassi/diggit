import { z } from 'zod';

/**
 * Minimal required fields only; zod strips every other key. X's GraphQL JSON is undocumented
 * and changes without notice, so the envelope and each entry are parsed separately (SYNC-05):
 * a broken envelope is `schema_changed`, one odd entry is skipped and counted.
 */

/** Envelope only: instructions stay `unknown` so each one is read on its own. */
export const Envelope = z.object({
  data: z.object({
    bookmark_timeline_v2: z.object({
      timeline: z.object({
        instructions: z.array(z.unknown()),
      }),
    }),
  }),
});

/** An instruction that carries entries; every other instruction type is ignored. */
export const AddEntries = z.object({
  type: z.literal('TimelineAddEntries'),
  entries: z.array(z.unknown()),
});

/** One timeline entry. Only the parts that decide what the entry is are read here. */
export const Entry = z.object({
  content: z.object({
    entryType: z.string().optional(),
    __typename: z.string().optional(),
    /** `Bottom` / `Top` on cursor entries. */
    cursorType: z.string().optional(),
    value: z.string().optional(),
    itemContent: z.unknown().optional(),
  }),
});

/** The tweet slot of an item entry. */
export const ItemContent = z.object({
  itemType: z.string().optional(),
  tweet_results: z.object({ result: z.unknown() }).optional(),
});

const User = z.object({
  core: z.object({ screen_name: z.string().optional(), name: z.string().optional() }).nullish(),
  legacy: z.object({ screen_name: z.string().optional(), name: z.string().optional() }).nullish(),
});

const NoteTweet = z.object({
  note_tweet_results: z.object({ result: z.object({ text: z.string() }).nullish() }).nullish(),
});

/** A quoted tweet: only its text matters, so every field is optional and a odd one just adds nothing. */
export const QuotedTweet = z.object({
  legacy: z.object({ full_text: z.string().optional() }).nullish(),
  note_tweet: NoteTweet.nullish(),
});

/** `TweetWithVisibilityResults` wraps the real tweet one level down. */
export const VisibilityWrapper = z.object({ tweet: z.unknown() });

/** A tweet as it appears in an entry. `legacy.created_at` is the only required date source. */
export const Tweet = z.object({
  __typename: z.literal('Tweet'),
  rest_id: z.string(),
  core: z
    .object({ user_results: z.object({ result: User.nullish() }).nullish() })
    .nullish(),
  legacy: z.object({
    full_text: z.string().optional(),
    created_at: z.string(),
    retweeted_status_result: z.object({ result: z.unknown() }).nullish(),
  }),
  note_tweet: NoteTweet.nullish(),
  quoted_status_result: z.object({ result: z.unknown() }).nullish(),
});

export type TweetType = z.infer<typeof Tweet>;
export type UserType = z.infer<typeof User>;
