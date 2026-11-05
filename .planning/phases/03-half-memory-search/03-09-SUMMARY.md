---
phase: 03-half-memory-search
plan: 09
subsystem: search-evaluation
tags: [eval, parity, latency, reranker, model-selection]
requires: [03-06, 03-08]
provides:
  - "03-EVAL.md decision table and user-approved decisions"
  - "rerankTrial debug hook, browser parity and latency specs"
affects: [03-10]
key-files:
  created:
    - e2e/eval-parity.spec.ts
    - e2e/eval-latency.spec.ts
    - .planning/phases/03-half-memory-search/03-EVAL.md
  modified:
    - src/embed/embed.worker.ts
    - src/entrypoints/offscreen/main.ts
    - src/entrypoints/background.ts
    - src/messaging/protocol.ts
    - eval/RESULTS.md
decisions:
  - "Model bge-small (D-06 rule winner on the AND baseline), no Granite waiver needed"
  - "Re-ranker not shipped (rerankVerdict no-ship, best gain +2.3 points)"
  - "One shared embedder space across WebGPU fp16 and WASM q8 (bge-small parity 0.932 / 0.938 at floor 0.30)"
  - "Keyword mode AND; wKeyword 1, wMeaning 1; floor 0.55; meaning ceiling 3000 ms"
status: complete
actuals:
  tokens: 40000
  tasks: 3
  commits: 3
plan_head_before: d2947f6fc31cf292a0983b5b1811d9d77051a139
plan_head_after: 18b324f74833385d79ce1f617f40e18487ac624f
completed: 2026-11-05
---

# Phase 3 Plan 09: Measured model, parity, tuning and re-ranker decisions Summary

Browser parity and latency specs plus a non-production re-ranker trial hook produced every number for the model, floor and re-ranker decisions; the user chose bge-small, no re-ranker, a shared embedder space, AND matching, floor 0.55 and a 3000 ms ceiling.

**All quality numbers come from a 40-item synthetic demo library with 50 Claude-authored queries (44 positive, 6 negative). They are indicative only. SC5's "real half-memory test set" is NOT met; a re-run on the user's real library and their own queries is a follow-up.**

## Results (details in 03-EVAL.md)

| Candidate | top-3 | top-10 | MRR | WASM ms p50 | WebGPU ms p50 | Package MB |
| --- | --- | --- | --- | --- | --- | --- |
| leaf-ir | 95.5% | 95.5% | 0.917 | 14.6 / 14.4 | 18.6 / 19.5 | 96.4 |
| bge-small | 100.0% | 100.0% | 0.966 | 26.9 / 28.1 | 31.7 / 31.6 | 128.4 |
| granite | 95.5% | 100.0% | 0.892 | 24.4 / 22.7 | 20.4 / 20.2 | 179.1 |

- Parity vs Node q8 (threshold 90%): leaf-ir WebGPU 0.639 FAIL, WASM 0.930 PASS; bge-small WebGPU 0.932 PASS, WASM 0.938 PASS (measured at floor 0.30, not the chosen 0.55).
- Grid (AND, bge-small): wKeyword 1, floor 0.55, plateau 4 points, train 0.750, held-out 0.750.
- Re-ranker: best top-3 gain +2.3 points (granite), WASM merged + re-ranked p50 502 to 1018 ms at 10k, WebGPU 75 to 142 ms; verdict `no-ship`.
- Merged arrival at 10k without re-rank: p50 47 ms, p95 60 ms.

## Tasks

| Task | Name | Commit |
| --- | --- | --- |
| 1 | Real-data export (substituted, see Deviations) | n/a |
| 2 | Measurement: hook, specs, Node and browser runs, 03-EVAL.md, RESULTS rows | 4eb27b1, bca3a0d |
| 3 | User decisions recorded in 03-EVAL.md | 18b324f |

## Deviations from Plan

1. **Task 1 (user-approved substitution):** the user chose "Skip my data, tune on the demo library". `eval/local/library.json` is a copy of the 40-item synthetic demo library; `eval/local/queries.json` (44 positive, 6 negative) was written by the orchestrator at the user's request and was not edited by the executor. Recorded at the top of 03-EVAL.md.
2. **[Rule 1 - Bug] Parity mode:** browser parity lists use `search.semantic` mode `hybrid`, not `meaning` as the plan text says, because the Node runner's `top10` is the hybrid result.
3. **[Rule 3 - Blocking] Extra fields and hooks:** `rerankTrial` has an optional `device` field (WASM and WebGPU re-ranker measurement); SW test hooks `searchSemantic`, `embedStatus`, `searchDebug` were added to background.ts; the parity spec polls until the offscreen document answers.
4. **Candidate builds:** `--with-reranker` already existed in fetch-models. One trial build held leaf-ir plus re-ranker (shipped via the script) and bge-small and granite (copied from `eval/models` with the script's `verifyFile`), instead of one rebuild per candidate.
5. **Opt-in latency spec:** `eval-latency.spec.ts` is gated by `EVAL_LATENCY=1`; `eval-parity.spec.ts` skips when the `eval/local` files are absent.
6. **Worktree symlinks:** `eval/models` and `eval/local` were symlinks to the main checkout and `public/ort` a copy. `tests/tracked-paths.test.ts` fails with symlinks present (git refuses paths beyond a symlink), so they were removed for `pnpm check`. Parity and latency specs wrote gitignored files into the main checkout's `eval/local`, including `*.leaf-ir.json` and `*.bge-small.json` copies.
7. **bge-small parity:** measured by temporarily setting `SHIPPED_MODEL` to bge-small (reverted, not committed) at floor 0.30; parity at floor 0.55 was not run.
8. **Commit trailer:** `Co-Authored-By: Claude Sonnet 5.5` (harness attribution) instead of the Opus trailer named in the task text.
9. **Re-ship:** `public/models` holds leaf-ir only and `SHIPPED_MODEL` is still `leaf-ir`; changing it is plan 03-10.

`commits: 3` is measured from the ledger at the time this file was written; the commit that adds this SUMMARY follows it.

## Known Stubs

None.

## Threat Flags

None. The `rerankTrial` / `debug.rerank` paths and the new SW hooks exist only under `MODE !== 'production'`; `pnpm verify:build` passed ("no test hooks … in any built script"). No query text or item id is in any committed file (scan: 0 matches).

## Self-Check: PASSED

- e2e/eval-parity.spec.ts, e2e/eval-latency.spec.ts, 03-EVAL.md exist.
- Commits 4eb27b1, bca3a0d, 18b324f are ancestors of HEAD.
- `pnpm check` passes; `git ls-files eval/local` is empty.
