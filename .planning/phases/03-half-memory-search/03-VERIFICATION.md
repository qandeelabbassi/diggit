---
phase: 03-half-memory-search
verified: 2026-11-06T02:10:00Z
status: human_needed
score: 4/5 must-haves verified
covered_files:
  - .planning/phases/03-half-memory-search/03-01-PLAN.md
  - .planning/phases/03-half-memory-search/03-01-SUMMARY.md
  - .planning/phases/03-half-memory-search/03-02-PLAN.md
  - .planning/phases/03-half-memory-search/03-02-SUMMARY.md
  - .planning/phases/03-half-memory-search/03-03-PLAN.md
  - .planning/phases/03-half-memory-search/03-03-SUMMARY.md
  - .planning/phases/03-half-memory-search/03-04-PLAN.md
  - .planning/phases/03-half-memory-search/03-04-SUMMARY.md
  - .planning/phases/03-half-memory-search/03-05-PLAN.md
  - .planning/phases/03-half-memory-search/03-05-SUMMARY.md
  - .planning/phases/03-half-memory-search/03-06-PLAN.md
  - .planning/phases/03-half-memory-search/03-06-SUMMARY.md
  - .planning/phases/03-half-memory-search/03-07-PLAN.md
  - .planning/phases/03-half-memory-search/03-07-SUMMARY.md
  - .planning/phases/03-half-memory-search/03-08-PLAN.md
  - .planning/phases/03-half-memory-search/03-08-SUMMARY.md
  - .planning/phases/03-half-memory-search/03-09-PLAN.md
  - .planning/phases/03-half-memory-search/03-09-SUMMARY.md
  - .planning/phases/03-half-memory-search/03-10-PLAN.md
  - .planning/phases/03-half-memory-search/03-10-SUMMARY.md
  - eval/RESULTS.md
  - scripts/assert-build.mjs
  - scripts/verify-assets.mjs
  - src/components/result-row.tsx
  - src/embed/backfill.ts
  - src/embed/config.ts
  - src/embed/embed-text.ts
  - src/embed/embed.worker.ts
  - src/lib/semantic-copy.ts
  - src/search/engine.ts
  - src/search/fusion.ts
  - src/search/rerank.ts
  - src/search/search.worker.ts
covered_digest: "v3:sha256:05ddbdbe3a6639207dbd1929c75eacfcefd756a2438621b3c41fa2905ad65b7b"
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "SC5: run the half-memory eval on the user's REAL library with their own 40-100 real queries (pnpm eval, eval/local, data never committed)"
    expected: "top-3, top-10 and MRR reported on real data; the shipped model (bge-small), floor 0.50, margin 0.08, AND mode and no-re-ranker choice are confirmed or revised by those numbers"
    why_human: "Every committed quality number comes from a 40-item synthetic demo library and 50 Claude-authored queries. The user explicitly chose to skip the real set (03-09 Task 1). Only a hands-on check of 'tying knots' style queries on the real Reddit library (3 rounds, approved at 03-10 Task 3) backs the real-data behaviour."
  - test: "CR-01 / WR-02 (review fix 8456587): in a production build, sync a Reddit item, edit its text server-side (or via fixture), re-sync, then search for the NEW wording by keyword and by meaning"
    expected: "The item is found by the new text; the old text no longer matches; the vector is replaced (not left stale); an item whose only real text became a placeholder loses its vector"
    why_human: "The fix touches the Dexie v4 revs table, search Worker reconcile and embed Worker plan across contexts. tests/content-rev.test.ts (7 tests) passes, but the cross-context reconcile race is not exercised end to end."
  - test: "Re-run WebGPU fp16 vs WASM q8 parity (e2e/eval-parity.spec.ts) at the SHIPPED floor 0.50 and margin 0.08"
    expected: "Mean top-10 overlap >= 0.90 so the single shared embedder space (bge-small:t1) is still justified"
    why_human: "Parity (93.2% / 93.8%) was only measured at floor 0.30 with no margin. The shared-space policy rests on that older configuration. Needs a WebGPU browser run."
  - test: "EMB-01 visual confirmation: open DevTools network tab on app.html in the production build, run a meaning search"
    expected: "No request carries item text, no model download; only bundled chrome-extension:// files load"
    why_human: "Automated evidence is strong (offline.spec.ts, pinned connect-src CSP, assert-build network scans, env fetch guard) but the e2e suite was not re-run by this verifier."
---

# Phase 3: Half-Memory Search Verification Report

**Phase Goal:** A vague half-memory finds the right saved item in the top few results. Meaning-based search runs on-device and merges with keyword results, and its quality is measured on a real half-memory test set rather than assumed.
**Verified:** 2026-11-06
**Status:** human_needed
**Re-verification:** No, initial verification

## Goal Achievement

### Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | A differently worded description finds the right item in the top few results; keyword and meaning matches in one ranked list | VERIFIED | `HybridEngine.searchMeaning` in `src/search/engine.ts` fuses keyword and meaning legs via `rrf()` (`src/search/fusion.ts`, k=60, ties by sortDate/id). Wired in `src/search/search.worker.ts` (`kind: 'semantic'` calls `searchMeaningReranked`) with `floor: DEFAULT_FLOOR[SHIPPED_MODEL]` (0.50), `margin: 0.08`, AND mode. Synthetic eval: bge-small top-3 100%, top-10 100%, MRR 0.966. User approved the production build on their real Reddit library after 3 rounds (floor 0.50, margin 0.08, fuzzy-only demotion, tighter typo tolerance). `tests/hybrid-engine.test.ts`, `meaning-cutoff.test.ts`, `typo-tolerance.test.ts`, `approved-tuning.test.ts` pass. |
| 2 | Each result shows why it matched (highlights or a "Similar in meaning" badge); placeholders like "[removed]" / "[Private video]" never surface as meaning matches | VERIFIED | `src/components/result-row.tsx:155` renders the "Similar in meaning" Badge for ids in `meaningOnly` (`computeMeaningOnly`, follows the margin-filtered set). `buildEmbedText` in `src/embed/embed-text.ts` strips whole-field placeholders and returns null when nothing real remains, so such items never get a vector (`tests/embed-text.test.ts`, `backfill.test.ts`). Placeholder-only edits drop the vector (CR-01 fix). |
| 3 | Keyword results within ~100 ms at 10k; meaning merges in shortly after (10k and 50k benchmarked); keyword works while the semantic index builds; "semantic index N / M" and model status shown | VERIFIED | `tests/search-bench.test.ts` (COUNT 10k, 50k under FULL) passes this run: 10k keyword p50 3.07 ms, scan 11.2 ms, fusion 0.17 ms. 03-EVAL.md: browser merged arrival at 10k p50 47 ms, p95 60 ms (+ query embed p95 under 100 ms total). Keyword reply is independent of the semantic stage (`semantic: 'pending' | 'off'` in the query reply). `src/lib/semantic-copy.ts` produces `Semantic index N / M`, building, ready and unavailable/Retry states (`tests/semantic-copy.test.ts`, `e2e/semantic-status.spec.ts`). |
| 4 | Meaning search runs entirely on-device with the bundled model; no item text leaves the browser and no model download | VERIFIED (automated; see human item 4) | `pnpm verify:build` passes this run: only `models/Xenova/bge-small-en-v1.5` shipped (130.2 MB of 150), ORT and model bytes hash-pinned (WR-05), "search worker and offscreen chunk contain no network calls", "embed worker contains the non-local fetch guard", no remote URLs. Production CSP is `connect-src 'self' https://www.reddit.com` (WR-06) enforced by `EXPECTED_CSP` in `scripts/assert-build.mjs`. `e2e/offline.spec.ts` covers the embed Worker canary. |
| 5 | Running the half-memory test set (40-100 real queries, data never committed) reports top-3, top-10 and MRR, and those numbers back the model, merge weights, cut-off and re-ranker choices | UNCERTAIN: infrastructure VERIFIED, real data NOT MET (user-accepted deviation) | `pnpm eval` runner (`eval/run.eval.ts`, `eval/lib/runner.ts`) reports top-3/top-10/MRR/false-positive, candidates, weights/floor grid, parity and re-ranker trial; `eval/RESULTS.md` is numbers-only (guarded by `eval/lib/results.ts`, `tests/tracked-paths.test.ts`; `git ls-files eval/local eval/models` is empty). The model, weights, floor and no-re-ranker decisions are each backed by a 03-EVAL.md table. BUT every number is from a 40-item synthetic library with 50 Claude-authored queries; the user chose "Skip my data" at 03-09 Task 1. 03-EVAL.md and the SUMMARYs themselves state SC5's real-test-set clause is not met. The final floor 0.50 / margin 0.08 / typo rules were hand-set from the user's real-library checks, not grid-tuned (the synthetic false-positive rate is 100% at the shipped floor). Classified as a known, user-accepted deviation routed to human verification, not marked met. |

**Score:** 4/5 truths verified (SC5 infrastructure present, real-data clause not met).

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `src/search/engine.ts`, `fusion.ts`, `vector-index.ts`, `rerank.ts` | VERIFIED | Substantive, wired into `search.worker.ts`; re-rank slot is the no-op by user decision, run once per semantic query (top 20, 300 ms budget) |
| `src/embed/config.ts`, `embedder.ts`, `embed.worker.ts`, `embed-text.ts`, `backfill.ts` | VERIFIED | `SHIPPED_MODEL = 'bge-small'`; one shared embedder id via `embedderIdFor`; resumable backfill planner |
| `src/components/result-row.tsx`, `src/lib/semantic-copy.ts` | VERIFIED | Badge and status line present and used |
| `scripts/assert-build.mjs`, `scripts/verify-assets.mjs` | VERIFIED | Build gate passes: CSP, hash pins, no re-ranker, no test hooks |
| `eval/` runner, `eval/RESULTS.md`, `03-EVAL.md` | VERIFIED (synthetic data) | See SC5 |

### Key Link Verification

| From | To | Status | Details |
|------|----|--------|---------|
| search.worker `semantic` message | `HybridEngine.searchMeaningReranked` | WIRED | Vector accepted only when `embedderId === activeEmbedderId` and length equals DIM |
| `DEFAULT_FLOOR/MARGIN/KEYWORD_MODE` | `new HybridEngine(...)` | WIRED | `search.worker.ts:24-29` |
| `meaningOnly` | `ResultRow` badge | WIRED | `result-list.tsx` / `result-row.tsx` |
| `buildEmbedText` null | no vector / `drop` | WIRED | `backfill.ts`, `embed.worker.ts` |

### Behavioral Spot-Checks (run by this verifier)

| Check | Result | Status |
|-------|--------|--------|
| `pnpm lint` | no output errors | PASS |
| `pnpm typecheck` | clean | PASS |
| `pnpm exec vitest run --maxWorkers=3` | 41 files, 554 tests pass (including search-bench and content-rev; no load flake this run) | PASS |
| `pnpm verify:build` | "assert-build passed", 130.2 MB, no network calls in search Worker / offscreen chunk | PASS |
| Playwright e2e | NOT re-run by this verifier (needs `pnpm build:e2e`, WebGPU browser); executors and the review-fix report record 20 of 21 passing, the one failure being the known `semantic.spec.ts` "swap" flake that also occurs on the pre-fix baseline | SKIPPED, see human items |

### Requirements Coverage

IDs declared across all 10 PLAN `requirements:` fields: EMB-01, QUAL-01, QUAL-02, QUAL-03, QUAL-04, QUAL-05, SRCH-02, SRCH-03, SRCH-04, SRCH-05, SRCH-07. These match the ROADMAP Phase 3 list exactly; none orphaned, none missing.

| Requirement | Status | Evidence |
|-------------|--------|----------|
| SRCH-02 meaning search | SATISFIED | SC1; user-confirmed on a real library |
| SRCH-03 one ranked list | SATISFIED | `rrf` fusion, SC1 |
| SRCH-04 latency, 10k and 50k bench | SATISFIED | search-bench, merged p50 47 / p95 60 ms at 10k |
| SRCH-05 keyword works while indexing; progress + model status | SATISFIED | `semantic-copy.ts`, semantic-status e2e |
| SRCH-07 why-matched badge/highlights | SATISFIED | `result-row.tsx` |
| EMB-01 on-device, bundled model, no remote | SATISFIED | verify:build, CSP, offline spec (human visual check listed) |
| QUAL-01..QUAL-04 (eval harness, metrics, model/weights/floor/re-ranker decided by numbers) | SATISFIED for the harness and decision rules; numbers are synthetic | 03-EVAL.md, `eval/RESULTS.md`, `tests/eval-*.test.ts` |
| QUAL-05 (test set of real queries, data never committed) | PARTIAL: privacy guards verified; real queries NOT used | See SC5. Not marked satisfied. |

Note: `.planning/REQUIREMENTS.md` still shows all Phase 3 IDs as "Pending" with unchecked boxes; the orchestrator should update checkboxes/traceability for the satisfied IDs and decide on QUAL-05.

### Anti-Patterns Found

No TBD/FIXME/XXX debt markers or stubs surfaced in the verified files; SUMMARY "Known Stubs: None" is consistent. Known weaknesses recorded honestly by executors, not blockers: (1) synthetic false-positive rate is 100% at floor 0.50 (a nonsense query can show weak meaning results; the relative margin cannot empty a list whose top hit is itself weak); (2) prefix matching now needs 3+ letters on the last term only, so 1-2 letter typing shows only exact short-term matches; (3) `public/models/onnx-community` is an empty leftover dir (untracked, harmless).

### Code Review

03-REVIEW.md (1 critical, 6 warnings) all fixed per 03-REVIEW-FIX.md (commits 8456587, 4b1c9b0, 31c5d0d, 4b5750b, d621cf0), all present in `git log`. Fix effects confirmed in code/gates: pinned CSP and hash checks pass `verify:build`; `tests/content-rev.test.ts` passes. CR-01 and WR-02 cross-context behaviour remains a human item.

### Human Verification Required

See the `human_verification` frontmatter: (1) real-library eval for SC5/QUAL-05, (2) CR-01/WR-02 re-sync behaviour, (3) parity at the shipped floor and margin, (4) DevTools network check for EMB-01.

### Gaps Summary

No code-level gaps: criteria 1-4 are implemented, wired and gated, and lint, typecheck, 554 unit tests and the production build gate pass. The single unmet clause is SC5's "real half-memory test set", which is a documented, user-approved deviation (synthetic demo library; the user instead validated by hand on their real Reddit library). It is recorded as a human/accepted item rather than a gap, since closure needs the user's own data and cannot be done by a code plan; the user may later accept it via an `overrides:` entry or run the real-library eval as a follow-up.

---

_Verified: 2026-11-06_
_Verifier: Claude (gsd-verifier)_
