/** Reciprocal-rank fusion of the keyword and meaning legs. Pure: no browser, Dexie or Worker globals. */
import type { ModelKey } from '@/embed/config';

export interface FuseOptions {
  k: number;
  wKeyword: number;
  wMeaning: number;
  keywordDepth: number;
  meaningDepth: number;
}

/** k is fixed at 60 (D-11). wKeyword 1 and wMeaning 1 are the user-approved values from 03-EVAL.md `## Decision`. */
export const DEFAULT_FUSE: FuseOptions = { k: 60, wKeyword: 1, wMeaning: 1, keywordDepth: 100, meaningDepth: 50 };

/**
 * Absolute floor on the cosine of a meaning hit, per model (D-11). bge-small: 0.50, a safety net only; the relative
 * margin below does the real filtering (03-EVAL.md `## Decision revision`: 0.55 was tuned on synthetic data, 0.60
 * removed a correct real-library hit scoring 0.55 to 0.60). The other two are the AND-grid plateau centres recorded in
 * 03-EVAL.md for the models that do not ship.
 */
export const DEFAULT_FLOOR: Record<ModelKey, number> = { 'leaf-ir': 0.3, 'bge-small': 0.5, granite: 0.4 };

/**
 * Relative cut-off on the meaning leg: a hit is kept only if score >= max(floor, topMeaningScore - margin), so a
 * strong top match drops the weak tail that merely clears the absolute floor. 0.08 for bge-small is the
 * user-approved value; leaf-ir and granite do not ship and reuse it untuned.
 */
export const DEFAULT_MARGIN: Record<ModelKey, number> = { 'leaf-ir': 0.08, 'bge-small': 0.08, granite: 0.08 };

/** The cosine a meaning hit needs given the top score; pure so the engine and the eval runner agree. */
export function meaningCutoff(topScore: number, floor: number, margin: number): number {
  return Math.max(floor, topScore - margin);
}

/** Keyword matching mode (user-approved: AND). 'or-fallback' stays available in the engine but is not the default. */
export const DEFAULT_KEYWORD_MODE = 'and' as const;

/**
 * Fuse two ranked legs into one id list. An id found by both legs appears once with the summed score.
 * Ties break by sortDate desc, then id asc, so the same inputs always give the same order.
 */
export function rrf(
  keywordIds: string[],
  meaning: { id: string }[],
  sortDateOf: (id: string) => number,
  o: FuseOptions = DEFAULT_FUSE,
): string[] {
  const score = new Map<string, number>();
  const kw = keywordIds.slice(0, o.keywordDepth);
  for (let r = 0; r < kw.length; r++) {
    const id = kw[r] as string;
    score.set(id, (score.get(id) ?? 0) + o.wKeyword / (o.k + r + 1));
  }
  const mn = meaning.slice(0, o.meaningDepth);
  for (let r = 0; r < mn.length; r++) {
    const id = (mn[r] as { id: string }).id;
    score.set(id, (score.get(id) ?? 0) + o.wMeaning / (o.k + r + 1));
  }
  const dates = new Map<string, number>();
  const dateOf = (id: string): number => {
    let d = dates.get(id);
    if (d === undefined) {
      d = sortDateOf(id);
      dates.set(id, d);
    }
    return d;
  };
  return [...score.keys()].sort(
    (a, b) =>
      (score.get(b) as number) - (score.get(a) as number) ||
      dateOf(b) - dateOf(a) ||
      (a < b ? -1 : a > b ? 1 : 0),
  );
}

/** Ids in meaning order that are absent from the FULL keyword id set (not just the top-N fed to rrf). */
export function computeMeaningOnly(meaning: { id: string }[], fullKeywordIdSet: ReadonlySet<string>): string[] {
  return meaning.filter((m) => !fullKeywordIdSet.has(m.id)).map((m) => m.id);
}
