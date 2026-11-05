---
phase: 03-half-memory-search
plan: 01
subsystem: search
tags: [rrf, flat-vector-scan, minisearch, eval-metrics, vitest]
status: complete

requires:
  - phase: 01-foundation
    provides: KeywordEngine, deterministic 10k/50k generator, Item shape
provides:
  - buildEmbedText with TEXT_VERSION and placeholder handling
  - VectorIndex (flat Float32Array, floor, bounded-heap top-k)
  - rrf, DEFAULT_FUSE, computeMeaningOnly
  - Reranker slot (noopReranker, withTimeout) and HybridEngine.rerankTop
  - HybridEngine composing KeywordEngine + VectorIndex + rrf (modes, or-fallback keyword option)
  - Eval metrics and decision rules (scoreRun, selectModel, rerankVerdict, splitQueries, tuneGrid)
  - SRCH-04 latency benchmark (10k gated, 50k via BENCH_50K=1)
affects: [03-02, 03-03, 03-04, 03-06, 03-07]

plan_head_before: 3db311e9c1f52cb035a5bcb0e8c9fdf5f5c960ec
plan_head_after: 8083c94fe34ac4f04f72457fafa7fa2391956f06
actuals:
  tokens: 13300
  tasks: 3
  commits: 3

tech-stack:
  added: []
  patterns:
    - "Pure host-agnostic search core (no browser, Dexie or Worker globals) shared by the extension and the Node eval"
    - "Two-stage search: synchronous keyword leg, then meaning leg fused by rank (RRF k=60)"

key-files:
  created:
    - src/embed/embed-text.ts
    - src/search/vector-index.ts
    - src/search/fusion.ts
    - src/search/rerank.ts
    - src/eval/metrics.ts
    - src/eval/select.ts
    - tests/embed-text.test.ts
    - tests/vector-index.test.ts
    - tests/fusion.test.ts
    - tests/hybrid-engine.test.ts
    - tests/eval-metrics.test.ts
    - tests/search-bench.test.ts
  modified:
    - src/search/engine.ts

key-decisions:
  - "Keyword hits beyond the fusion depth (100) are appended after the fused head so no keyword result is lost"
  - "selectModel: on exactly equal top-3 the sort (smaller package, then faster) decides; the within-margin challenger rule applies only to strictly lower top-3"
  - "tuneGrid takes {queries, evaluate, floors, wKeywords?, seed?} and returns the centre of the largest connected best-score plateau"
  - "Benchmark table is written with process.stdout.write because vitest hides console output of passing tests"

requirements-completed: [SRCH-02, SRCH-03, SRCH-04, SRCH-07, QUAL-01, QUAL-02, QUAL-03, QUAL-04, QUAL-05]

duration: 12min
completed: 2026-11-05
---

# Phase 3 Plan 01: Hybrid search core Summary

Pure search core: embed-text construction, a flat exact vector index, RRF fusion with a meaning-only set, a re-rank slot, and tested eval scoring and decision rules, all runnable in plain Node with no new dependency.

## Accomplishments

- `buildEmbedText` emits context line, title, body; strips `r/` and `u/`; drops whole-field placeholders; returns null for placeholder-only items and body-less comments; pre-truncates to 1,500 UTF-16 units without splitting a surrogate pair.
- `VectorIndex`: contiguous Float32Array, normalise on write, swap-remove, capacity doubling, 4-way unrolled dot product, bounded min-heap top-k, floor kept at equality. Throws on wrong length or non-finite input.
- `rrf` / `computeMeaningOnly`: ties break by sortDate desc then id asc; meaningOnly is computed against the full keyword id set.
- `HybridEngine`: `searchKeyword` (stage 1, includes the browse list for blank queries), `searchMeaning` (hybrid / keyword / meaning modes), `keywordMode: 'and' | 'or-fallback'` (default `'and'`), `rerankTop`. `KeywordEngine` behaviour is unchanged (`tests/engine.test.ts` untouched); it gained an optional `combineWith` argument on `search` and a `sortDateOf` accessor.
- Eval: `hitAt`, `reciprocalRank`, `scoreRun` (negatives separate, false-positive rate), `formatPct`/`formatMrr`, `selectModel` (D-06), `rerankVerdict` (D-12), seeded `splitQueries`, `tuneGrid`.

## Latency (SRCH-04), Node, 384-d random unit vectors, 30 warm queries

| Items | Leg | p50 | p95 |
|-------|-----|-----|-----|
| 10,000 | keyword | 3.21 ms | 14.27 ms |
| 10,000 | vector scan | 12.60 ms | 16.33 ms |
| 10,000 | fusion + meaningOnly | 0.17 ms | 0.40 ms |
| 10,000 | scan + fusion | 12.71 ms | 16.50 ms |
| 50,000 | keyword | 14.69 ms | 32.65 ms |
| 50,000 | vector scan | 54.05 ms | 80.65 ms |
| 50,000 | fusion + meaningOnly | 0.17 ms | 0.29 ms |
| 50,000 | scan + fusion | 54.12 ms | 80.85 ms |

10k gates (keyword <= 100 ms, scan + fusion <= 30 ms) pass with wide margin. The 50k scan p50 (54 ms) is slightly above the STACK.md figure of 40-46 ms (different machine; the gate is 120 ms). Keyword legs here exclude the browser; browser WASM measurements belong to 03-09.

## Deviations from Plan

None in scope. Two notes:

- Task 2 is `tdd="true"`: the test file and implementation were written before the first run and committed together (single feat commit), not as separate RED and GREEN commits. The first run did have one failing test (see below), fixed in the same task.
- During Task 2 the equal-top-3 test exposed that the "smaller or faster within margin" rule would let a faster-but-bigger candidate displace an equal-top-3 smaller one, contradicting "equal top-3 prefers smaller package then faster". Fixed (key-decisions above) [Rule 1 - Bug].

## Known Stubs

None.

## Threat Flags

None. T-03-01 (1,500-unit pre-truncation, tested with a 10,000-char item), T-03-02 (length validation and normalisation in `VectorIndex.upsert`, tested) and T-03-03 (eval functions are pure numbers) are mitigated as planned.

## Verification

`pnpm check` passes (lint, typecheck, 28 test files, 416 tests). `BENCH_50K=1 pnpm exec vitest run tests/search-bench.test.ts` prints the 50000 row. `package.json` and `tests/engine.test.ts` are unchanged.

## Self-Check: PASSED

All created files exist and commits 7456885, e2c88ad, 8083c94 are on the branch.
