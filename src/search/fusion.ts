/** Reciprocal-rank fusion of the keyword and meaning legs. Pure: no browser, Dexie or Worker globals. */
export interface FuseOptions {
  k: number;
  wKeyword: number;
  wMeaning: number;
  keywordDepth: number;
  meaningDepth: number;
}

/** k is fixed at 60 (D-11); weights and the meaning floor are tuned in plan 03-06 and changed only there. */
export const DEFAULT_FUSE: FuseOptions = { k: 60, wKeyword: 1, wMeaning: 1, keywordDepth: 100, meaningDepth: 50 };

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
