import fs from 'node:fs';
import path from 'node:path';
import { expect, loadLibrary, openApp, test } from './fixtures';

// Browser latency for the 03-09 decisions (D-06 query-embed gate, D-12 re-ranker verdict). Opt-in:
//   EVAL_LATENCY=1 pnpm exec playwright test e2e/eval-latency.spec.ts [--headed]
// It needs a trial build that holds every candidate and the re-ranker in public/models/ (setup notes below), so it
// is skipped otherwise. Results are printed as numbers and written to the gitignored eval/local/latency-*.json.
// Nothing here prints a query, an id or an item text.
//
// Setup (run by the executor, 03-09):
//   pnpm models:fetch --ship leaf-ir --with-reranker    # verified copy from eval/models into public/models
//   copy bge-small and granite from eval/models the same way (verifyFile of scripts/fetch-models.mjs)
//   pnpm build:e2e
// Afterwards re-ship the chosen candidate alone: pnpm models:fetch --ship <key>.
const LOCAL = path.resolve(import.meta.dirname, '..', 'eval', 'local');
const QUERIES = path.join(LOCAL, 'queries.json');

type Backend = 'webgpu' | 'wasm';
type ModelKey = 'leaf-ir' | 'bge-small' | 'granite';
interface Hooks {
  diggitTestHooks: {
    embedDebug(d: unknown): Promise<{ backend: Backend | null; failure?: string; queryTimings: { ms: number; backfilling: boolean }[] }>;
    searchStatus(): Promise<{ indexed: number; vectors: number }>;
    searchSemantic(query: string, mode: 'hybrid' | 'keyword' | 'meaning'): Promise<{ ids: string[] }>;
    searchDebug(d: unknown): Promise<unknown>;
  };
}
interface PageHooks {
  diggitPageHooks: { seedVectors(count: number): Promise<number> };
}

const QUERY_WORDS = [
  'agency pricing', 'retainer budget', 'invoice client', 'proposal scope', 'deadline roadmap', 'sprint backlog',
  'launch feature', 'rollback deploy', 'pipeline cluster', 'database index', 'schema migration', 'cache latency',
  'queue worker', 'memory cursor', 'socket packet', 'gateway router', 'token session', 'webhook endpoint',
  'vendor supplier', 'margin revenue',
];

const quantile = (values: number[], q: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
};
/** Same p50 definition as the Node runner (lower median). */
const p50 = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? 0 : sorted[Math.floor((sorted.length - 1) / 2)]!;
};

function writeResult(name: string, data: unknown): void {
  fs.mkdirSync(LOCAL, { recursive: true });
  fs.writeFileSync(path.join(LOCAL, `latency-${name}.json`), JSON.stringify(data, null, 2));
}

test.skip(process.env.EVAL_LATENCY !== '1', 'opt-in: set EVAL_LATENCY=1 (needs the trial build with every candidate and the re-ranker)');
test.describe.configure({ mode: 'serial' });

test('latency: single-query embed per candidate on WASM q8 and WebGPU fp16', async ({ sw }) => {
  test.setTimeout(900_000);
  const texts: string[] = fs.existsSync(QUERIES)
    ? (JSON.parse(fs.readFileSync(QUERIES, 'utf8')) as { query: string }[]).map((q) => q.query)
    : QUERY_WORDS;
  const probes = Array.from({ length: 23 }, (_v, i) => texts[i % texts.length]!);
  const results: Record<string, { backend: Backend | null; n: number; p50: number; p95: number; max: number }> = {};

  for (const model of ['leaf-ir', 'bge-small', 'granite'] as ModelKey[]) {
    for (const device of ['wasm', 'webgpu'] as Backend[]) {
      const init = await sw.evaluate(
        (d) => (globalThis as unknown as Hooks).diggitTestHooks.embedDebug(d),
        { texts: ['warm up'], device, model },
      );
      const label = `${model}/${device}`;
      if (init.failure || init.backend !== device) {
        console.log(`latency query-embed ${label}: not measured (ran on ${String(init.backend)}${init.failure ? `, failure ${init.failure}` : ''})`);
        results[label] = { backend: init.backend, n: 0, p50: 0, p95: 0, max: 0 };
        continue;
      }
      for (const query of probes) {
        await sw.evaluate((q) => (globalThis as unknown as Hooks).diggitTestHooks.searchSemantic(q, 'meaning'), query);
      }
      const timings = (
        await sw.evaluate(
          (d) => (globalThis as unknown as Hooks).diggitTestHooks.embedDebug(d),
          { texts: ['x'], device, model, keep: true },
        )
      ).queryTimings;
      // The first three of the 23 calls are warm-up (session creation, shader compile); score the last 20.
      const ms = timings.slice(-20).map((t) => t.ms);
      results[label] = { backend: init.backend, n: ms.length, p50: p50(ms), p95: quantile(ms, 0.95), max: quantile(ms, 1) };
      console.log(
        `latency query-embed ${label}: p50 ${results[label]!.p50.toFixed(1)} ms p95 ${results[label]!.p95.toFixed(1)} ms max ${results[label]!.max.toFixed(1)} ms (n=${ms.length})`,
      );
      expect(ms.length).toBe(20);
    }
  }
  writeResult('candidates', results);
});

test('latency: 10k merged and merged + re-ranked arrival on WASM and WebGPU (topN 20/10, cap 256/128)', async ({ sw, context }) => {
  test.setTimeout(1_800_000);
  const page = await openApp(sw, context);
  await loadLibrary(page, 'large');
  await expect
    .poll(async () => (await sw.evaluate(() => (globalThis as unknown as Hooks).diggitTestHooks.searchStatus())).indexed, {
      timeout: 120_000,
    })
    .toBeGreaterThanOrEqual(10_000);
  expect(await page.evaluate(() => (globalThis as unknown as PageHooks).diggitPageHooks.seedVectors(10_000))).toBe(10_000);

  // Typing to merged-reply arrival through the real pipeline (the same instrument as the 10k perf spec).
  const measure = (queries: string[]) =>
    page.evaluate(async (list) => {
      const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      const type = (text: string) => {
        setter.call(input, text);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const merged: number[] = [];
      for (const query of list) {
        type('');
        await new Promise((resolve) => setTimeout(resolve, 200));
        const t0 = performance.now();
        type(query);
        let at: number | undefined;
        for (let i = 0; i < 4000 && at === undefined; i++) {
          const mark = performance.getEntriesByName('diggit:merged').find((e) => (e as PerformanceMark).detail === query && e.startTime >= t0);
          if (mark) at = mark.startTime - t0;
          else await new Promise((resolve) => setTimeout(resolve, 5));
        }
        merged.push(at ?? Number.NaN);
      }
      return merged;
    }, queries);

  const set = (trial: unknown) => sw.evaluate((t) => (globalThis as unknown as Hooks).diggitTestHooks.searchDebug({ rerankTrial: t }), trial);
  const summarise = (label: string, values: number[]) => {
    const ok = values.filter((v) => Number.isFinite(v));
    const row = ok.length < 10 ? null : { n: ok.length, p50: p50(ok), p95: quantile(ok, 0.95) };
    console.log(
      row
        ? `latency 10k ${label}: p50 ${row.p50.toFixed(0)} ms p95 ${row.p95.toFixed(0)} ms (n=${row.n})`
        : `latency 10k ${label}: not measured (${ok.length} of ${values.length} replies arrived)`,
    );
    return row;
  };

  const results: Record<string, { n: number; p50: number; p95: number } | null> = {};
  // Baseline: no re-ranker. The first query warms the paths.
  await measure(QUERY_WORDS.slice(0, 2));
  results['merged'] = summarise('merged (no re-rank)', await measure(QUERY_WORDS));

  for (const device of ['wasm', 'webgpu'] as Backend[]) {
    for (const topN of [20, 10] as const) {
      for (const maxLength of [256, 128] as const) {
        const label = `merged+rerank ${device} top${topN} cap${maxLength}`;
        await set({ enabled: true, topN, maxLength, device });
        // Two throwaway queries: the first one loads the cross-encoder and compiles its sessions.
        await measure(QUERY_WORDS.slice(0, 2));
        results[label] = summarise(label, await measure(QUERY_WORDS));
      }
    }
  }
  await set({ enabled: false, topN: 20, maxLength: 256 });
  writeResult('rerank-10k', results);
  expect(results['merged']).not.toBeNull();
});
