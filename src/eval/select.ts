/** Decision rules for the eval (D-06 model selection, D-12 re-ranker verdict, tuning). Pure: no I/O, no browser globals. */

export interface Candidate {
  key: string;
  /** Top-3 hit rate in percentage points (0..100). */
  top3: number;
  /** Single-query embedding latency on WASM, in ms. */
  wasmQueryMs: number;
  packageMb: number;
}

/** Remove float noise (60.1 - 57.1 is not exactly 3.0) before comparing against a margin. */
const gap = (a: number, b: number): number => Math.round((a - b) * 1e6) / 1e6;

/**
 * D-06: the top-3 leader ships unless a smaller or faster candidate is within fewer than `marginPts`
 * points (exactly the margin keeps the leader). Candidates over `maxQueryMs` WASM latency are ineligible.
 * Equal top-3 prefers the smaller package, then the faster. Null when no candidate is eligible.
 */
export function selectModel(cands: Candidate[], marginPts = 3, maxQueryMs = 50): Candidate | null {
  const eligible = cands
    .filter((c) => c.wasmQueryMs <= maxQueryMs)
    .sort(
      (a, b) =>
        b.top3 - a.top3 ||
        a.packageMb - b.packageMb ||
        a.wasmQueryMs - b.wasmQueryMs ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
  const leader = eligible[0];
  if (!leader) return null;
  const challenger = eligible
    .slice(1)
    .find(
      (c) =>
        // Equal top-3 is already settled by the sort (smaller package, then faster).
        gap(leader.top3, c.top3) > 0 &&
        (c.packageMb < leader.packageMb || c.wasmQueryMs < leader.wasmQueryMs) &&
        gap(leader.top3, c.top3) < marginPts,
    );
  return challenger ?? leader;
}

/**
 * D-12: ship the re-ranker at >= +5 points top-3 and <= 300 ms (browser WASM p50 at 10k items for the full
 * merged + re-ranked list); ask the user when it clears the gain but not the latency; otherwise no-ship.
 */
export function rerankVerdict(top3GainPts: number, wasmP50MergedRerankedMs10k: number): 'ship' | 'ask-user' | 'no-ship' {
  if (gap(top3GainPts, 5) < 0) return 'no-ship';
  return wasmP50MergedRerankedMs10k <= 300 ? 'ship' : 'ask-user';
}

/** Small seeded PRNG so the train/held-out split is the same on every run. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function splitQueries<T>(queries: T[], seed: number, trainShare = 0.7): { train: T[]; heldOut: T[] } {
  const rand = mulberry32(seed);
  const shuffled = [...queries];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j] as T, shuffled[i] as T];
  }
  const cut = Math.round(shuffled.length * trainShare);
  return { train: shuffled.slice(0, cut), heldOut: shuffled.slice(cut) };
}

export interface TunePoint {
  wKeyword: number;
  wMeaning: 1;
  floor: number;
}

export const DEFAULT_W_KEYWORD = [0.5, 1, 1.5, 2];

export interface TuneInput<Q> {
  queries: Q[];
  /** Score (higher is better, e.g. top-3 share) for a parameter point over a set of queries. */
  evaluate: (p: { wKeyword: number; floor: number }, queries: Q[]) => number;
  /** Floor steps for the model being tuned, ascending. */
  floors: number[];
  wKeywords?: number[];
  seed?: number;
}

export interface TuneResult {
  best: TunePoint;
  /** The connected region of grid points tied at the best train score that `best` is the centre of. */
  plateau: TunePoint[];
  trainScore: number;
  heldOutScore: number | null;
}

/**
 * Grid search on a seeded 70% train split. Returns the centre of the best plateau (not a lone peak), with
 * ties toward wKeyword = 1 and then the lower floor, plus the held-out score so over-fitting is visible.
 * Null when there are no queries or no grid.
 */
export function tuneGrid<Q>(input: TuneInput<Q>): TuneResult | null {
  const wKeywords = input.wKeywords ?? DEFAULT_W_KEYWORD;
  const { floors } = input;
  if (input.queries.length === 0 || floors.length === 0 || wKeywords.length === 0) return null;
  const { train, heldOut } = splitQueries(input.queries, input.seed ?? 1);
  const trainSet = train.length > 0 ? train : input.queries;

  const scores: number[][] = wKeywords.map((w) => floors.map((f) => input.evaluate({ wKeyword: w, floor: f }, trainSet)));
  let top = -Infinity;
  for (const row of scores) for (const s of row) if (s > top) top = s;
  const tied = (wi: number, fi: number): boolean => Math.abs((scores[wi] as number[])[fi]! - top) < 1e-9;

  // Connected components (4-neighbour) of grid points tied at the best score.
  const seen = new Set<number>();
  const key = (wi: number, fi: number): number => wi * floors.length + fi;
  const components: [number, number][][] = [];
  for (let wi = 0; wi < wKeywords.length; wi++) {
    for (let fi = 0; fi < floors.length; fi++) {
      if (!tied(wi, fi) || seen.has(key(wi, fi))) continue;
      const comp: [number, number][] = [];
      const stack: [number, number][] = [[wi, fi]];
      seen.add(key(wi, fi));
      while (stack.length > 0) {
        const [a, b] = stack.pop() as [number, number];
        comp.push([a, b]);
        for (const [da, db] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const na = a + da;
          const nb = b + db;
          if (na < 0 || nb < 0 || na >= wKeywords.length || nb >= floors.length) continue;
          if (!tied(na, nb) || seen.has(key(na, nb))) continue;
          seen.add(key(na, nb));
          stack.push([na, nb]);
        }
      }
      components.push(comp);
    }
  }

  // Tie preference: wKeyword 1 first, then the lower floor.
  const prefer = (a: [number, number], b: [number, number]): number =>
    Math.abs((wKeywords[a[0]] as number) - 1) - Math.abs((wKeywords[b[0]] as number) - 1) ||
    (floors[a[1]] as number) - (floors[b[1]] as number);

  const plateau = components.sort((a, b) => b.length - a.length || prefer(a.slice().sort(prefer)[0]!, b.slice().sort(prefer)[0]!))[0]!;
  const cw = plateau.reduce((s, p) => s + p[0], 0) / plateau.length;
  const cf = plateau.reduce((s, p) => s + p[1], 0) / plateau.length;
  const dist = (p: [number, number]): number => Math.round(((p[0] - cw) ** 2 + (p[1] - cf) ** 2) * 1e9) / 1e9;
  const centre = [...plateau].sort((a, b) => dist(a) - dist(b) || prefer(a, b))[0]!;

  const best: TunePoint = { wKeyword: wKeywords[centre[0]] as number, wMeaning: 1, floor: floors[centre[1]] as number };
  return {
    best,
    plateau: plateau.map(([wi, fi]) => ({ wKeyword: wKeywords[wi] as number, wMeaning: 1, floor: floors[fi] as number })),
    trainScore: (scores[centre[0]] as number[])[centre[1]]!,
    heldOutScore: heldOut.length > 0 ? input.evaluate({ wKeyword: best.wKeyword, floor: best.floor }, heldOut) : null,
  };
}
