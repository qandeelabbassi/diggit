// Local eval inputs (D-04): the user's exported library and hand-written half-memory queries live in the
// gitignored eval/local directory. Both files are validated before use; neither is ever printed or committed.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { z } from 'zod';
import type { Item } from '@/db/db';

export const LOCAL_DIR = path.resolve(process.cwd(), 'eval', 'local');

export const QUERIES_MISSING_MESSAGE = 'Write your queries to eval/local/queries.json (see eval/queries.example.json)';

/** Fewer than this many positive queries is too thin to trust; more is more than anyone can curate. */
export const MIN_POSITIVE_QUERIES = 40;
export const MAX_POSITIVE_QUERIES = 100;

const itemSchema = z.object({
  id: z.string().min(1),
  platform: z.enum(['x', 'reddit', 'youtube', 'linkedin']),
  author: z.string(),
  context: z.string().optional(),
  title: z.string().optional(),
  text: z.string(),
  url: z.string(),
  dateKind: z.enum(['posted', 'saved']),
  sortDate: z.number(),
  media: z
    .object({ kind: z.enum(['video', 'image']), thumbnail: z.string(), duration: z.string().optional() })
    .optional(),
  isDemo: z.union([z.literal(0), z.literal(1)]).default(0),
  kind: z.enum(['post', 'comment']).optional(),
  nsfw: z.boolean().optional(),
  lastSeenAt: z.number().optional(),
  stillListed: z.boolean().optional(),
  savedOrder: z.number().optional(),
});

export const librarySchema = z.object({
  exportedAt: z.union([z.string(), z.number()]),
  items: z.array(itemSchema),
});

export const queriesSchema = z.array(
  z.object({
    query: z.string().min(1),
    /** Ids of the saved items that count as a correct answer; an empty list marks a negative query. */
    expected: z.array(z.string()),
    note: z.string().optional(),
  }),
);

export type EvalQuery = z.infer<typeof queriesSchema>[number];

export interface Library {
  exportedAt: string | number;
  items: Item[];
}

export function libraryPath(): string {
  return process.env.EVAL_LIBRARY ?? path.join(LOCAL_DIR, 'library.json');
}

export function queriesPath(): string {
  return process.env.EVAL_QUERIES ?? path.join(LOCAL_DIR, 'queries.json');
}

/** Parses and validates a library file's text. Error messages carry paths and counts only, never content. */
export function parseLibrary(raw: string): Library {
  const parsed = librarySchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    const where = parsed.error.issues[0]?.path.join('.') ?? '';
    throw new Error(`Library file does not match the expected shape (first problem at "${where}")`);
  }
  return parsed.data as Library;
}

/** Parses and validates a queries file's text. Error messages carry paths only, never the query text. */
export function parseQueries(raw: string): EvalQuery[] {
  const parsed = queriesSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    const where = parsed.error.issues[0]?.path.join('.') ?? '';
    throw new Error(`Queries file does not match the expected shape (first problem at "${where}")`);
  }
  return parsed.data;
}

export function loadLibrary(file = libraryPath()): Library {
  if (!fs.existsSync(file)) {
    throw new Error('Export your library to eval/local/library.json (or point EVAL_LIBRARY at another file)');
  }
  return parseLibrary(fs.readFileSync(file, 'utf8'));
}

export function loadQueries(file = queriesPath()): EvalQuery[] {
  if (!fs.existsSync(file)) throw new Error(QUERIES_MISSING_MESSAGE);
  return parseQueries(fs.readFileSync(file, 'utf8'));
}

export interface QueryCounts {
  positives: number;
  negatives: number;
  warnings: string[];
}

/** Counts positives (non-empty `expected`) and negatives, and warns outside the 40..100 positive range. */
export function checkQueryCounts(queries: EvalQuery[]): QueryCounts {
  const positives = queries.filter((q) => q.expected.length > 0).length;
  const negatives = queries.length - positives;
  const warnings: string[] = [];
  if (positives < MIN_POSITIVE_QUERIES) {
    warnings.push(`Only ${positives} positive queries: fewer than ${MIN_POSITIVE_QUERIES} is too few to trust the percentages.`);
  }
  if (positives > MAX_POSITIVE_QUERIES) {
    warnings.push(`${positives} positive queries: more than ${MAX_POSITIVE_QUERIES} is more than the plan calls for.`);
  }
  return { positives, negatives, warnings };
}
