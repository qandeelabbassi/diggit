// `pnpm eval`: scores the user's local library and half-memory queries through the extension's own modules
// (QUAL-01..04, D-03). Run it with `pnpm eval run.eval` to skip the model smoke test.
//
// Inputs (gitignored, D-04): eval/local/library.json and eval/local/queries.json.
//   EVAL_MODELS=leaf-ir,bge-small,granite   candidates to score (default: all three)
//   EVAL_SELFCHECK=1                        pipeline check on the demo library; needs no queries file
// Output and logs contain counts, percentages and timings only: never a query, an item id or item text.
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import { MODELS, type ModelKey } from '@/embed/config';
import { generateLibrary } from '@/demo/generator';
import { checkQueryCounts, LOCAL_DIR, loadLibrary, loadQueries } from './lib/files';
import { makeNodeEmbedder } from './lib/node-env';
import { formatReports, runEval, selfCheck } from './lib/runner';

const log = (line: string): void => console.log(line);
const flag = (name: string): boolean => process.env[name] === '1';

function parseModels(): ModelKey[] {
  const raw = process.env.EVAL_MODELS;
  if (!raw) return Object.keys(MODELS) as ModelKey[];
  const keys = raw.split(',').map((s) => s.trim()).filter(Boolean);
  for (const key of keys) if (!(key in MODELS)) throw new Error(`EVAL_MODELS: unknown model key "${key}" (known: ${Object.keys(MODELS).join(', ')})`);
  return keys as ModelKey[];
}

describe.runIf(flag('EVAL_SELFCHECK'))('pipeline self-check (no authored queries)', () => {
  it('each sampled item is retrieved at rank 1 by its own text', async () => {
    const items = process.env.EVAL_LIBRARY ? loadLibrary().items : generateLibrary(1000, Date.UTC(2026, 10, 1));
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
  it('scores every candidate and leg', async () => {
    // Fail fast and before any model work when the user's files are missing or malformed.
    const queries = loadQueries();
    const { items } = loadLibrary();
    const counts = checkQueryCounts(queries);
    log(`queries: ${queries.length} (${counts.positives} positive, ${counts.negatives} negative); library: ${items.length} items`);
    for (const warning of counts.warnings) log(`WARNING: ${warning}`);
    const models = parseModels();
    const reports = await runEval({ items, queries, embedderFactory: makeNodeEmbedder, models, cacheDir: LOCAL_DIR, log });
    log(formatReports(reports));
    expect(reports.length).toBe(models.length);
  });
});
