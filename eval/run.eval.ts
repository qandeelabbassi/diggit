// `pnpm eval`: scores the user's local library and half-memory queries through the extension's own modules
// (QUAL-01..04, D-03). Run it with `pnpm eval run.eval` to skip the model smoke test.
//
// Inputs (gitignored, D-04): eval/local/library.json and eval/local/queries.json (see eval/queries.example.json).
// Flags (environment):
//   EVAL_MODELS=leaf-ir,bge-small,granite   candidates to score (default: all three)
//   EVAL_SELFCHECK=1                        pipeline check on the demo library; needs no queries file
//   EVAL_FLOOR=0.3 EVAL_W_KEYWORD=1         parameters for the scored run
//   EVAL_MARGIN=0.08                        relative meaning cut-off (default: off)
//   EVAL_TUNE=1                             grid over keyword weight and floor, train vs held-out
//   EVAL_KEYWORD_MODE=or-fallback           keyword leg retries with OR when AND finds nothing
//   EVAL_RERANK=1                           cross-encoder trial: top 20 / top 10 and 256 / 128 token caps
//   EVAL_PARITY=1                           compare Node top-10 lists with eval/local/browser-{webgpu,wasm}.json
//   EVAL_WRITE=1                            append numbers-only rows to eval/RESULTS.md
// Output and logs contain counts, percentages and timings only: never a query, an item id or item text.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import { MODELS, type ModelKey } from '@/embed/config';
import { generateLibrary } from '@/demo/generator';
import { CrossEncoderReranker, type CrossEncoderTransformers } from '@/search/cross-encoder';
import { checkQueryCounts, LOCAL_DIR, loadLibrary, loadQueries } from './lib/files';
import { makeNodeEmbedder, nodeTransformers } from './lib/node-env';
import { writeResultsRow, type ResultsRow } from './lib/results';
import {
  formatReports,
  parityOverlap,
  prepareModel,
  runEval,
  scoreRerank,
  scoreSync,
  selfCheck,
  tuneModel,
  type ModelReport,
  type Params,
} from './lib/runner';

const log = (line: string): void => console.log(line);
const today = (): string => new Date().toISOString().slice(0, 10);
const flag = (name: string): boolean => process.env[name] === '1';

function parseModels(): ModelKey[] {
  const raw = process.env.EVAL_MODELS;
  if (!raw) return Object.keys(MODELS) as ModelKey[];
  const keys = raw.split(',').map((s) => s.trim()).filter(Boolean);
  for (const key of keys) if (!(key in MODELS)) throw new Error(`EVAL_MODELS: unknown model key "${key}" (known: ${Object.keys(MODELS).join(', ')})`);
  return keys as ModelKey[];
}

function paramsFromEnv(): Partial<Params> {
  const out: Partial<Params> = {};
  if (process.env.EVAL_FLOOR) out.floor = Number(process.env.EVAL_FLOOR);
  if (process.env.EVAL_W_KEYWORD) out.wKeyword = Number(process.env.EVAL_W_KEYWORD);
  if (process.env.EVAL_MARGIN) out.margin = Number(process.env.EVAL_MARGIN);
  for (const v of Object.values(out)) if (!Number.isFinite(v)) throw new Error('EVAL_FLOOR / EVAL_W_KEYWORD / EVAL_MARGIN must be numbers');
  return out;
}

function keywordModeFromEnv(): 'and' | 'or-fallback' {
  const mode = process.env.EVAL_KEYWORD_MODE ?? 'and';
  if (mode !== 'and' && mode !== 'or-fallback') throw new Error('EVAL_KEYWORD_MODE must be "and" or "or-fallback"');
  return mode;
}

function rowFor(report: ModelReport, leg: 'hybrid' | 'hybrid+rerank', extraMs = 0): ResultsRow {
  const s = report.scores[leg];
  if (!s) throw new Error('No hybrid scores to write');
  return {
    date: today(),
    modelKey: report.modelKey,
    dtype: report.dtype,
    positives: report.positives,
    negatives: report.negatives,
    top3: s.top3,
    top10: s.top10,
    mrr: s.mrr,
    fpRate: s.falsePositiveRate,
    // For a re-ranked row this is query embedding plus re-rank time (Node WASM).
    queryMsP50: report.queryMsP50 + extraMs,
    packageMb: report.packageMb,
    wKeyword: report.params.wKeyword,
    wMeaning: report.params.wMeaning,
    floor: report.params.floor,
    keywordMode: report.keywordMode,
    rerank: leg === 'hybrid+rerank' ? 'on' : 'off',
  };
}

function readTopLists(file: string): string[][] | null {
  if (!fs.existsSync(file)) return null;
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(parsed) || !parsed.every((l) => Array.isArray(l) && l.every((id) => typeof id === 'string'))) {
    throw new Error('Browser top-10 file must be a JSON array of arrays of item ids');
  }
  return parsed as string[][];
}

describe.runIf(flag('EVAL_SELFCHECK'))('pipeline self-check (no authored queries)', () => {
  it('each sampled item is retrieved at rank 1 by its own text', async () => {
    const items = process.env.EVAL_LIBRARY
      ? loadLibrary().items
      : generateLibrary(1000, Date.UTC(2026, 10, 1));
    log(`self-check library: ${items.length} items${process.env.EVAL_LIBRARY ? '' : ' (generated demo library)'}`);
    for (const modelKey of parseModels()) {
      const embedder = makeNodeEmbedder(modelKey);
      try {
        const report = await selfCheck({ items, embedder, modelKey, n: 50, cacheDir: LOCAL_DIR, log });
        log(`self-check rank-1 ${modelKey}: ${report.rate.toFixed(3)} (${report.rank1}/${report.total})`);
        expect(report.total).toBeGreaterThan(0);
        expect(report.rate).toBeGreaterThanOrEqual(0.95);
      } finally {
        await embedder.dispose();
      }
    }
  });
});

describe.skipIf(flag('EVAL_SELFCHECK'))('half-memory eval on the local library', () => {
  it('scores every candidate, leg and mode that was asked for', async () => {
    // Fail fast and before any model work when the user's files are missing or malformed.
    const queries = loadQueries();
    const { items } = loadLibrary();
    const counts = checkQueryCounts(queries);
    log(`queries: ${queries.length} (${counts.positives} positive, ${counts.negatives} negative); library: ${items.length} items`);
    for (const warning of counts.warnings) log(`WARNING: ${warning}`);

    const models = parseModels();
    const keywordMode = keywordModeFromEnv();
    const params = paramsFromEnv();
    const reports = await runEval({
      items,
      queries,
      embedderFactory: makeNodeEmbedder,
      models,
      params,
      keywordMode,
      cacheDir: LOCAL_DIR,
      log,
    });
    log(formatReports(reports));
    const rows: ResultsRow[] = reports.map((r) => rowFor(r, 'hybrid'));

    // Tuning, re-ranker trial and parity each re-use one prepared model per candidate.
    if (flag('EVAL_TUNE') || flag('EVAL_RERANK') || flag('EVAL_PARITY')) {
      for (const report of reports) {
        const embedder = makeNodeEmbedder(report.modelKey);
        try {
          const prepared = await prepareModel({ items, queries, embedder, modelKey: report.modelKey, cacheDir: LOCAL_DIR, keywordMode, log });
          if (flag('EVAL_TUNE')) {
            const tuned = tuneModel(prepared);
            if (tuned) {
              log(
                `tune ${report.modelKey}: best wKeyword=${tuned.best.wKeyword} floor=${tuned.best.floor.toFixed(2)} plateau=${tuned.plateau.length} points ` +
                  `train=${tuned.trainScore.toFixed(3)} held-out=${tuned.heldOutScore === null ? 'n/a' : tuned.heldOutScore.toFixed(3)} ` +
                  `top-3 at best=${(tuned.atBest.top3 * 100).toFixed(1)}% false-positive=${(tuned.atBest.falsePositiveRate * 100).toFixed(1)}%`,
              );
            }
          }
          if (flag('EVAL_RERANK')) {
            const reranker = new CrossEncoderReranker({ transformers: nodeTransformers() as unknown as CrossEncoderTransformers });
            const base = scoreSync(prepared, 'hybrid', report.params);
            for (const depth of [20, 10]) {
              for (const cap of [256, 128]) {
                reranker.maxLength = cap;
                const r = await scoreRerank(prepared, reranker, report.params, depth);
                const gain = (r.score.top3 - base.top3) * 100;
                log(
                  `rerank ${report.modelKey} depth=${depth} cap=${cap}: top-3 ${(r.score.top3 * 100).toFixed(1)}% (gain ${gain >= 0 ? '+' : ''}${gain.toFixed(1)} pts) ` +
                    `MRR ${r.score.mrr.toFixed(3)} node-ms-p50=${r.msP50.toFixed(0)}`,
                );
                if (depth === 20 && cap === 256) {
                  report.scores['hybrid+rerank'] = r.score;
                  report.rerankMsP50 = r.msP50;
                }
              }
            }
            if (report.scores['hybrid+rerank']) rows.push(rowFor(report, 'hybrid+rerank', report.rerankMsP50 ?? 0));
          }
        } finally {
          await embedder.dispose();
        }
      }
    }

    if (flag('EVAL_PARITY')) {
      const nodeLists = reports[0]?.top10 ?? [];
      if (reports.length !== 1) log('parity: run with a single model in EVAL_MODELS; comparing the first');
      for (const name of ['webgpu', 'wasm']) {
        const lists = readTopLists(path.join(LOCAL_DIR, `browser-${name}.json`));
        if (!lists) {
          log(`parity ${name}: eval/local/browser-${name}.json not found (written by the browser run in 03-09)`);
          continue;
        }
        const p = parityOverlap(nodeLists, lists);
        log(`parity ${name} vs node q8: mean top-10 overlap ${(p.mean * 100).toFixed(1)}% ${p.pass ? 'PASS' : 'FAIL'} (threshold 90%)`);
      }
    }

    if (flag('EVAL_WRITE')) {
      for (const row of rows) writeResultsRow(row);
      log(`wrote ${rows.length} numbers-only row(s) to eval/RESULTS.md`);
    }
    expect(reports.length).toBe(models.length);
  });
});
