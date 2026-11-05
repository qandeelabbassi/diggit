// The eval runner (QUAL-01..04, D-03). It scores a library and a queries file through the extension's own
// modules: buildEmbedText, the Embedder (injected), HybridEngine (KeywordEngine + VectorIndex + rrf) and the
// Reranker slot. Nothing here reimplements search. Host-agnostic: no model loading happens in this file, so
// tests drive it with a fake embedder. Output carries numbers only, never query text or item ids/text.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Item } from '@/db/db';
import { MODELS, embedderIdFor, type DtypeFamily, type ModelKey } from '@/embed/config';
import { TEXT_VERSION, buildEmbedText } from '@/embed/embed-text';
import { formatMrr, formatPct, scoreRun, type RunScore } from '@/eval/metrics';
import { DEFAULT_W_KEYWORD, splitQueries, tuneGrid, type TuneResult } from '@/eval/select';
import { HybridEngine } from '@/search/engine';
import type { Reranker } from '@/search/rerank';
import type { EvalQuery } from './files';

export type Leg = 'keyword' | 'meaning' | 'hybrid' | 'hybrid+rerank';
type SyncLeg = 'keyword' | 'meaning' | 'hybrid';

/** The slice of the shared Embedder the runner uses. */
export interface EmbedderLike {
  init(): Promise<void>;
  embedDocs(texts: string[]): Promise<Float32Array[]>;
  embedQuery(text: string): Promise<Float32Array>;
  dispose(): Promise<void>;
  readonly dtypeFamily: DtypeFamily;
}

export interface Params {
  wKeyword: number;
  wMeaning: number;
  floor: number;
  /** Relative meaning cut-off (DEFAULT_MARGIN in src/search/fusion.ts). Omitted or Infinity: off. */
  margin?: number;
}

/** Placeholder floor until 03-06 tunes it per model; every report prints the floor it used. */
export const DEFAULT_FLOOR = 0.3;
export const DEFAULT_PARAMS: Params = { wKeyword: 1, wMeaning: 1, floor: DEFAULT_FLOOR };
/** Tuning floors: 0.20 to 0.60 in steps of 0.05 (D-03 / research Pattern 8). */
export const FLOOR_STEPS: number[] = Array.from({ length: 9 }, (_v, i) => Math.round((0.2 + i * 0.05) * 100) / 100);
/** Tuning objective: top-3 share minus this fraction of the false-positive rate on negative queries. */
export const DEFAULT_FP_WEIGHT = 0.5;
/** Parity gate between a browser run and the Node run (D-03). */
export const PARITY_THRESHOLD = 0.9;

const DOC_BATCH = 16;

export function p50(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] as number;
}

export interface PreparedModel {
  modelKey: ModelKey;
  dtype: DtypeFamily;
  embedderId: string;
  engine: HybridEngine;
  queries: EvalQuery[];
  queryVectors: Float32Array[];
  queryMsP50: number;
  /** The embedded text of each item that has any, for the re-rank leg. */
  textById: Map<string, string>;
  embeddedCount: number;
  cacheHit: boolean;
}

export interface PrepareOptions {
  items: Item[];
  queries: EvalQuery[];
  embedder: EmbedderLike;
  modelKey: ModelKey;
  /** Where vectors-<embedderId>.bin is cached; omit for no cache (tests). */
  cacheDir?: string;
  keywordMode?: 'and' | 'or-fallback';
  log?: (line: string) => void;
}

interface CacheMeta {
  hash: string;
  dim: number;
  ids: string[];
}

function cacheFiles(cacheDir: string, embedderId: string): { bin: string; meta: string } {
  const safe = embedderId.replace(/[^A-Za-z0-9._-]/g, '_');
  return { bin: path.join(cacheDir, `vectors-${safe}.bin`), meta: path.join(cacheDir, `vectors-${safe}.json`) };
}

function contentHash(ids: string[], texts: string[]): string {
  const hash = crypto.createHash('sha256');
  for (let i = 0; i < ids.length; i++) hash.update(`${ids[i]}\u0000${texts[i]}\u0000`);
  return hash.digest('hex');
}

function readCache(cacheDir: string, embedderId: string, ids: string[], hash: string, dim: number): Float32Array[] | null {
  const files = cacheFiles(cacheDir, embedderId);
  if (!fs.existsSync(files.bin) || !fs.existsSync(files.meta)) return null;
  try {
    const meta = JSON.parse(fs.readFileSync(files.meta, 'utf8')) as CacheMeta;
    if (meta.hash !== hash || meta.dim !== dim || meta.ids.length !== ids.length) return null;
    const buf = fs.readFileSync(files.bin);
    if (buf.byteLength !== ids.length * dim * 4) return null;
    const all = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    return ids.map((_id, i) => all.subarray(i * dim, (i + 1) * dim));
  } catch {
    return null;
  }
}

function writeCache(cacheDir: string, embedderId: string, ids: string[], hash: string, dim: number, rows: Float32Array[]): void {
  fs.mkdirSync(cacheDir, { recursive: true });
  const files = cacheFiles(cacheDir, embedderId);
  const all = new Float32Array(rows.length * dim);
  rows.forEach((row, i) => all.set(row, i * dim));
  fs.writeFileSync(files.bin, new Uint8Array(all.buffer));
  fs.writeFileSync(files.meta, JSON.stringify({ hash, dim, ids } satisfies CacheMeta));
}

/** Embeds the documents (shortest first so padding stays small), caching to disk when asked. */
async function embedAll(
  embedder: EmbedderLike,
  ids: string[],
  texts: string[],
  log: (line: string) => void,
): Promise<Float32Array[]> {
  const order = ids.map((_id, i) => i).sort((a, b) => (texts[a] as string).length - (texts[b] as string).length);
  const rows = new Array<Float32Array>(ids.length);
  const started = performance.now();
  for (let start = 0; start < order.length; start += DOC_BATCH) {
    const slice = order.slice(start, start + DOC_BATCH);
    const out = await embedder.embedDocs(slice.map((i) => texts[i] as string));
    slice.forEach((original, k) => {
      rows[original] = out[k] as Float32Array;
    });
    if ((start / DOC_BATCH) % 10 === 9) log(`  embedded ${Math.min(start + DOC_BATCH, order.length)}/${order.length}`);
  }
  log(`  embedded ${order.length} documents in ${((performance.now() - started) / 1000).toFixed(1)}s`);
  return rows;
}

/** Builds the engine for one model: documents embedded (or read from cache), queries embedded and timed. */
export async function prepareModel(o: PrepareOptions): Promise<PreparedModel> {
  const log = o.log ?? (() => undefined);
  const { embedder, modelKey } = o;
  const dim = MODELS[modelKey].dim;
  await embedder.init();
  const dtype = embedder.dtypeFamily;
  // The shipped id has no dtype (one shared space); the Node runner only runs q8, and its vector cache is the
  // q8 reference the parity check compares against, so the cache key keeps the dtype.
  const embedderId = `${embedderIdFor(modelKey, TEXT_VERSION)}:${dtype}`;

  const engine = new HybridEngine(dim, { keywordMode: o.keywordMode ?? 'and' });
  engine.add(o.items);

  const ids: string[] = [];
  const texts: string[] = [];
  const textById = new Map<string, string>();
  for (const item of o.items) {
    const text = buildEmbedText(item);
    if (text === null) continue;
    ids.push(item.id);
    texts.push(text);
    textById.set(item.id, text);
  }

  const hash = contentHash(ids, texts);
  let rows = o.cacheDir ? readCache(o.cacheDir, embedderId, ids, hash, dim) : null;
  const cacheHit = rows !== null;
  if (rows === null) {
    rows = await embedAll(embedder, ids, texts, log);
    if (o.cacheDir) writeCache(o.cacheDir, embedderId, ids, hash, dim, rows);
  } else {
    log(`  vectors read from cache (${ids.length})`);
  }
  ids.forEach((id, i) => engine.upsertVector(id, rows[i] as Float32Array));

  const queryVectors: Float32Array[] = [];
  const queryMs: number[] = [];
  for (const q of o.queries) {
    const t0 = performance.now();
    queryVectors.push(await embedder.embedQuery(q.query));
    queryMs.push(performance.now() - t0);
  }

  return {
    modelKey,
    dtype,
    embedderId,
    engine,
    queries: o.queries,
    queryVectors,
    queryMsP50: p50(queryMs),
    textById,
    embeddedCount: ids.length,
    cacheHit,
  };
}

function applyParams(p: PreparedModel, params: Params): void {
  p.engine.floor = params.floor;
  p.engine.margin = params.margin ?? Infinity;
  p.engine.fuse = { ...p.engine.fuse, wKeyword: params.wKeyword, wMeaning: params.wMeaning };
}

/** The ranked ids one query gets from one leg. */
export function rankSync(p: PreparedModel, queryIndex: number, leg: SyncLeg, params: Params): string[] {
  applyParams(p, params);
  const keyword = p.engine.searchKeyword((p.queries[queryIndex] as EvalQuery).query);
  return p.engine.searchMeaning(p.queryVectors[queryIndex] as Float32Array, keyword, { mode: leg }).ids;
}

export function scoreSync(p: PreparedModel, leg: SyncLeg, params: Params, indices?: number[]): RunScore {
  const which = indices ?? p.queries.map((_q, i) => i);
  return scoreRun(
    which.map((i) => ({ ranked: rankSync(p, i, leg, params), expected: (p.queries[i] as EvalQuery).expected })),
  );
}

export interface RerankReport {
  score: RunScore;
  msP50: number;
  /** Hybrid top-10 after re-ranking, one list per query. */
  top10: string[][];
}

/** Hybrid + re-rank over the first `depth` merged results, timing each re-rank call. */
export async function scoreRerank(
  p: PreparedModel,
  reranker: Reranker,
  params: Params,
  depth = 20,
): Promise<RerankReport> {
  applyParams(p, params);
  p.engine.reranker = reranker;
  const results: { ranked: string[]; expected: string[] }[] = [];
  const top10: string[][] = [];
  const ms: number[] = [];
  const textOf = (id: string): string => p.textById.get(id) ?? '';
  for (let i = 0; i < p.queries.length; i++) {
    const q = p.queries[i] as EvalQuery;
    const merged = rankSync(p, i, 'hybrid', params);
    const t0 = performance.now();
    const ranked = await p.engine.rerankTop(q.query, merged, textOf, depth);
    ms.push(performance.now() - t0);
    results.push({ ranked, expected: q.expected });
    top10.push(ranked.slice(0, 10));
  }
  return { score: scoreRun(results), msP50: p50(ms), top10 };
}

export interface ModelReport {
  modelKey: ModelKey;
  dtype: DtypeFamily;
  embedderId: string;
  positives: number;
  negatives: number;
  scores: Partial<Record<Leg, RunScore>>;
  queryMsP50: number;
  rerankMsP50?: number;
  packageMb: number;
  params: Params;
  keywordMode: 'and' | 'or-fallback';
  /** Hybrid (no re-rank) top-10 per query: the lists the browser parity check compares against. */
  top10: string[][];
}

export interface RunEvalOptions {
  items: Item[];
  queries: EvalQuery[];
  embedderFactory: (modelKey: ModelKey) => EmbedderLike;
  models: ModelKey[];
  legs?: Leg[];
  params?: Partial<Params> | ((modelKey: ModelKey) => Partial<Params>);
  keywordMode?: 'and' | 'or-fallback';
  reranker?: Reranker;
  rerankDepth?: number;
  cacheDir?: string;
  log?: (line: string) => void;
}

/** Scores every requested leg for every candidate model. Embedders are disposed after use. */
export async function runEval(o: RunEvalOptions): Promise<ModelReport[]> {
  const log = o.log ?? (() => undefined);
  const legs = o.legs ?? (['keyword', 'meaning', 'hybrid', ...(o.reranker ? ['hybrid+rerank' as const] : [])] as Leg[]);
  const reports: ModelReport[] = [];
  for (const modelKey of o.models) {
    log(`model ${modelKey}`);
    const embedder = o.embedderFactory(modelKey);
    try {
      const prepared = await prepareModel({
        items: o.items,
        queries: o.queries,
        embedder,
        modelKey,
        cacheDir: o.cacheDir,
        keywordMode: o.keywordMode,
        log,
      });
      const override = typeof o.params === 'function' ? o.params(modelKey) : (o.params ?? {});
      const params: Params = { ...DEFAULT_PARAMS, ...override };
      const scores: Partial<Record<Leg, RunScore>> = {};
      for (const leg of legs) {
        if (leg !== 'hybrid+rerank') scores[leg] = scoreSync(prepared, leg, params);
      }
      let rerankMsP50: number | undefined;
      if (legs.includes('hybrid+rerank') && o.reranker) {
        const rerank = await scoreRerank(prepared, o.reranker, params, o.rerankDepth ?? 20);
        scores['hybrid+rerank'] = rerank.score;
        rerankMsP50 = rerank.msP50;
      }
      const counts = scoreRun(prepared.queries.map((q) => ({ ranked: [], expected: q.expected })));
      const top10 = prepared.queries.map((_q, i) => rankSync(prepared, i, 'hybrid', params).slice(0, 10));
      reports.push({
        modelKey,
        dtype: prepared.dtype,
        embedderId: prepared.embedderId,
        positives: counts.positives,
        negatives: counts.negatives,
        scores,
        queryMsP50: prepared.queryMsP50,
        rerankMsP50,
        packageMb: MODELS[modelKey].shippedMb,
        params,
        keywordMode: o.keywordMode ?? 'and',
        top10,
      });
    } finally {
      await embedder.dispose();
    }
  }
  return reports;
}

export interface TuneReport extends TuneResult {
  /** Score on all queries at the chosen point (train and held-out together). */
  atBest: RunScore;
}

/** Grid search over keyword weight and meaning floor on a seeded 70/30 split; null with no queries. */
export function tuneModel(
  p: PreparedModel,
  o: { floors?: number[]; wKeywords?: number[]; seed?: number; fpWeight?: number } = {},
): TuneReport | null {
  const fpWeight = o.fpWeight ?? DEFAULT_FP_WEIGHT;
  const result = tuneGrid<number>({
    queries: p.queries.map((_q, i) => i),
    floors: o.floors ?? FLOOR_STEPS,
    wKeywords: o.wKeywords ?? DEFAULT_W_KEYWORD,
    seed: o.seed ?? 1,
    evaluate: (point, indices) => {
      const s = scoreSync(p, 'hybrid', { wKeyword: point.wKeyword, wMeaning: 1, floor: point.floor }, indices);
      return s.top3 - fpWeight * s.falsePositiveRate;
    },
  });
  if (!result) return null;
  return { ...result, atBest: scoreSync(p, 'hybrid', result.best) };
}

export interface SelfCheckReport {
  total: number;
  rank1: number;
  rate: number;
}

/**
 * Pipeline check that needs no authored query: each sampled item's own embedded text is the probe, and the
 * item must come back at rank 1 of the meaning leg. An identical-text duplicate at rank 1 counts as a hit.
 * Reported as a pipeline check, never as a QUAL-01 number.
 */
export async function selfCheck(o: {
  items: Item[];
  embedder: EmbedderLike;
  modelKey: ModelKey;
  n?: number;
  seed?: number;
  cacheDir?: string;
  log?: (line: string) => void;
}): Promise<SelfCheckReport> {
  const prepared = await prepareModel({
    items: o.items,
    queries: [],
    embedder: o.embedder,
    modelKey: o.modelKey,
    cacheDir: o.cacheDir,
    log: o.log,
  });
  const withText = [...prepared.textById.keys()];
  const n = Math.min(o.n ?? 50, withText.length);
  if (n === 0) return { total: 0, rank1: 0, rate: 0 };
  const sample = splitQueries(withText, o.seed ?? 1, n / withText.length).train.slice(0, n);
  let rank1 = 0;
  for (let start = 0; start < sample.length; start += DOC_BATCH) {
    const batch = sample.slice(start, start + DOC_BATCH);
    const probes = await o.embedder.embedDocs(batch.map((id) => prepared.textById.get(id) as string));
    batch.forEach((id, k) => {
      const top = prepared.engine.vectors.search(probes[k] as Float32Array, 1, -1)[0];
      if (top && (top.id === id || prepared.textById.get(top.id) === prepared.textById.get(id))) rank1 += 1;
    });
  }
  return { total: sample.length, rank1, rate: rank1 / sample.length };
}

export interface ParityReport {
  perQuery: number[];
  mean: number;
  pass: boolean;
}

/** Mean top-10 overlap between two runs' ranked lists (D-03): |A and B| / max(|A|, |B|), per query. */
export function parityOverlap(a: string[][], b: string[][], threshold = PARITY_THRESHOLD): ParityReport {
  if (a.length !== b.length) throw new Error(`Parity needs the same number of queries (${a.length} vs ${b.length})`);
  const perQuery = a.map((list, i) => {
    const other = new Set((b[i] as string[]).slice(0, 10));
    const mine = list.slice(0, 10);
    const size = Math.max(mine.length, other.size);
    if (size === 0) return 1;
    return mine.filter((id) => other.has(id)).length / size;
  });
  const mean = perQuery.length === 0 ? 0 : perQuery.reduce((s, v) => s + v, 0) / perQuery.length;
  return { perQuery, mean, pass: perQuery.length > 0 && mean >= threshold };
}

/** Console table for reports: model, leg, percentages, MRR and the settings used. No query text or ids. */
export function formatReports(reports: ModelReport[]): string {
  const lines: string[] = [];
  for (const r of reports) {
    lines.push(
      `${r.modelKey} (${r.dtype}) positives=${r.positives} negatives=${r.negatives} floor=${r.params.floor.toFixed(2)} margin=${r.params.margin === undefined || !Number.isFinite(r.params.margin) ? 'off' : r.params.margin.toFixed(2)} wKeyword=${r.params.wKeyword} keywordMode=${r.keywordMode} queryMs=${r.queryMsP50.toFixed(0)}`,
    );
    for (const [leg, s] of Object.entries(r.scores) as [Leg, RunScore][]) {
      lines.push(
        `  ${leg.padEnd(14)} top-3 ${formatPct(s.top3).padStart(6)}  top-10 ${formatPct(s.top10).padStart(6)}  MRR ${formatMrr(s.mrr)}  false-positive ${formatPct(s.falsePositiveRate)}`,
      );
    }
  }
  return lines.join('\n');
}
