---
phase: 03-half-memory-search
plan: 10
subsystem: search-shipping
tags: [bge-small, tuning, reranker-slot, fuzzy-tolerance, uat]
requires: [03-09]
provides:
  - "bge-small shipped with one shared WebGPU/WASM embedder space"
  - "relative meaning cut-off (floor 0.50, margin 0.08) and fuzzy-only keyword demotion"
  - "tighter keyword typo tolerance and prefix rules"
  - "no-op re-rank slot on the live search path, with assert-build guards"
affects: []
key-files:
  created:
    - tests/approved-tuning.test.ts
    - tests/rerank.test.ts
    - tests/meaning-cutoff.test.ts
    - tests/typo-tolerance.test.ts
  modified:
    - src/embed/config.ts
    - src/embed/embed.worker.ts
    - src/search/fusion.ts
    - src/search/engine.ts
    - src/search/rerank.ts
    - src/search/search.worker.ts
    - scripts/assert-build.mjs
    - scripts/verify-assets.mjs
    - eval/lib/runner.ts
    - eval/run.eval.ts
    - eval/RESULTS.md
    - tests/embed-config.test.ts
    - tests/engine.test.ts
    - e2e/embed-spike.spec.ts
    - e2e/semantic-status.spec.ts
    - e2e/semantic.spec.ts
    - .planning/phases/03-half-memory-search/03-EVAL.md
decisions:
  - "Ship bge-small; one shared embedder space (embedderIdFor drops the dtype); re-ranker not shipped, no-op slot stays on the live path (top 20, 300 ms budget)"
  - "Meaning cut-off: absolute floor 0.50 (safety net) plus relative margin 0.08, set by the user after two real-library checks"
  - "Keyword hits that matched only through fuzzy edits rank last unless the filtered meaning set also holds them"
  - "Keyword typo tolerance: none under 5 letters, 1 edit for 5-7, 2 edits for 8+; prefix only on the last term from 3 letters"
status: complete
estimate:
  tokens: 85000
actuals:
  tokens: 16600
  tasks: 3
  commits: 4
plan_head_before: 858e97e8adccc8851c887a301331e15f54036814
plan_head_after: 8f371814afb2e24ea4f7548495b7bb225ed74011
completed: 2026-11-06
---

# Phase 3 Plan 10: Ship the approved model and tuning, confirm on a real library Summary

bge-small ships with one shared embedder space, a relative meaning cut-off (floor 0.50, margin 0.08), fuzzy-only keyword demotion and a much tighter keyword typo tolerance; the user approved the production build on their own Reddit library after two fix rounds that the synthetic-data tuning could not have predicted.

**All eval numbers in this plan come from the 40-item synthetic demo library with 50 Claude-authored queries (44 positive, 6 negative). They are indicative only. ROADMAP success criterion 5 ("measured on a real half-memory test set") is NOT met by any number here. The user's approval is a hands-on check, not a measured test set.**

`actuals.tokens` is chars/4 over the realized diff (66,474 characters), not a harness count, and is far under the 85,000 estimate because most of the cost was build, e2e and eval runs, not code. `commits: 4` is measured from the ledger at the time this file was written; the commit that adds this SUMMARY follows it.

## Tasks

| Task | Name | Commit |
| --- | --- | --- |
| 1 | Ship bge-small and the 03-09 tuning; final eval row | 030ccfb |
| 2 | Re-rank slot: no-op proven on the live path | 00b35f4 |
| 3 | User confirms half-memory search on a production build (blocking) | 600e68f, 8f37181 (fixes), then "approved" |

### Task 1 and 2 as planned
- `SHIPPED_MODEL = 'bge-small'`, shipped by `pnpm models:fetch --ship bge-small` (copy only). Package 130.2 MB of the 150 MB budget; `assert-build` allows only that model's five files.
- One shared space: `embedderIdFor(model, textVersion)` gives `bge-small:t1` for WebGPU fp16 and WASM q8 (03-09 parity 93.2% / 93.8%, measured at floor 0.30, not at the shipped floor).
- `DEFAULT_FLOOR`, `DEFAULT_MARGIN`, `DEFAULT_KEYWORD_MODE` (AND) and `DEFAULT_FUSE` (wKeyword 1, wMeaning 1) feed the search Worker; `MEANING_CEILING_MS` stays 3000. `tests/approved-tuning.test.ts` pins them.
- Re-ranker not shipped. `searchMeaningReranked` runs the configured Reranker (the no-op) once per semantic query on the top 20 fused ids with a 300 ms budget; a timeout or throw keeps the fused order. `assert-build` rejects re-ranker model files and cross-encoder code. `tests/rerank.test.ts` covers call count, timeout, throw, no-op and live-path wiring.

## Deviations from Plan

### User-directed (Task 3 findings on the user's real Reddit library)

**1. [User decision, round 1] Relative meaning cut-off and fuzzy-only demotion** (commit 600e68f)
- **Found during:** Task 3, first real-library check of the query "tying knots".
- **Finding:** the right hit was #1, but a keyword-only post that matched on "not" through fuzzy edits ranked #2 (RRF gave the top keyword hit about the same score as the top meaning hit), followed by unrelated meaning hits (a haircut technique, E2E key exchange, surface tension, a horsehair worm, an r/oddlysatisfying post). bge-small scores unrelated short or title-only posts 0.55 to 0.65 on real data, so the 0.55 floor tuned on synthetic data was too low.
- **Change:** a meaning hit is kept only if `score >= max(floor, top - margin)`, with floor 0.60 and margin 0.08; the meaning-only badge set follows the filtered set; the eval runner applies the same rule (`EVAL_MARGIN`). A keyword hit whose matched terms are all fuzzy (no matched document term equals or starts with a query term) and that is not in the filtered meaning set ranks after everything else, still shown.
- **Side effect:** the e2e demo paraphrase scored 0.578 against 0.60, so it was temporarily replaced; it was restored in round 2.

**2. [User decision, round 2] Floor 0.50 and tighter keyword typo tolerance** (commit 8f37181)
- **Found during:** Task 3, second real-library check.
- **Finding:** "tying knots" returned exactly one result, the typo-style post. The correct hit scored between 0.55 and 0.60 and the 0.60 floor removed it, leaving only the fuzzy keyword hit.
- **Why "knots" matched unrelated words:** the query term is the stem "knot" (4 letters); the old fuzzy setting gave it one edit, so it matched the index terms "not" (delete k) and "know" (substitute t for w; "know" is the stemmed form of "knows" and "knowing"). Prefix and fuzzy are separate in MiniSearch, and "known" itself is two edits away and not matched (probed directly). I could not reproduce from the engine alone why a token "known" was highlighted in the user's post. Highlight terms are a union across results, so this was not changed beyond the tighter matching below.
- **Change:** absolute floor 0.50 (safety net only), margin 0.08 kept; keyword fuzzy is none under 5 letters, 1 edit for 5 to 7, 2 edits for 8+ (stemmed query term); prefix matching only on the last query term and only from 3 letters. "knots" no longer matches "not", "know" or "known"; "pricng" and "retainr" style typos still match. Fuzzy-only demotion kept.
- **Behaviour change to remember (1-2 letter queries):** because prefix needs 3 or more letters, typing "p" or "pr" no longer shows prefix matches, only exact one- and two-letter terms. `tests/engine.test.ts` asserts this. If it feels poor while typing, a small exception for the first word is a one-line change.
- **E2E:** `e2e/semantic.spec.ts` PARAPHRASE is back to the original weak half-memory; it needs the 0.50 floor (rank 3 of 5).

### Auto-fixed

**3. [Rule 1 - Bug] Dropping the dtype from the embedder id broke callers** (030ccfb)
- `eval/lib/runner.ts` and the spike and status e2e assertions assumed the old id and the LEAF label. Fixed; the Node runner keeps `:q8` in its vector-cache key because that cache is the q8 reference for parity.

**4. [Rule 1 - Bug] The not-bundled-model spike test used bge-small as the missing model** (030ccfb)
- Switched to `leaf-ir`.

**5. [Rule 3] The plan's final eval command omitted the floor**
- The runner defaults to floor 0.30, so a row would not describe the shipped config. Runs pass `EVAL_FLOOR` (and `EVAL_MARGIN` from round 1).

**6. [Rule 3] Worktree symlinks** — `eval/models` and `eval/local` are symlinks that `tests/tracked-paths.test.ts` rejects. They were created only for e2e/eval runs and removed before every `pnpm check`; none was committed. `public/ort` is a copy.

## Eval rows (synthetic library; indicative only)

| Row | top-3 | top-10 | MRR | False-positive (6 negatives) |
| --- | --- | --- | --- | --- |
| Task 1: floor 0.55, no margin | 100.0% | 100.0% | 0.966 | 50.0% |
| Round 1: floor 0.60, margin 0.08, demotion | 97.7% | 97.7% | 0.943 | 50.0% |
| Round 2 (shipped): floor 0.50, margin 0.08, demotion, tighter typos | 100.0% | 100.0% | 0.966 | **100.0%** |

- **At the shipped floor 0.50 every one of the 6 synthetic negative queries still returns something.** The margin only trims a tail below a strong top hit; it cannot empty a list whose top hit is itself weak. This is accepted by the user (their real-library check passed) but is a known weakness: a nonsense query can show low-quality meaning results.
- The `RESULTS.md` table has no margin column; a note above it records that margin 0.08, the demotion and the typo rules were on for the later rows. `03-EVAL.md` has `## Decision revision (user-approved)` covering both rounds.
- 03-09's parity PASS was measured at floor 0.30 and was not re-run at 0.50 with the margin.

## Verification
- `pnpm check`: 40 test files, 547 tests pass. `pnpm verify:build`: "assert-build passed" (130.2 MB, only `models/Xenova`, no re-ranker, no test hooks, no network calls in the search Worker or offscreen chunk).
- E2E (semantic, semantic-status, search, results): 20 of 20 pass on the final build. Earlier in the plan the `swap … selection follows its item` test flaked twice in serial runs and passed alone (a timing race in the test, not touched); one `perf.spec.ts` 10k-scroll run saw an 89 ms long task at the end of a long batch and passed alone; `lint-rule` and `search-bench` hit load timeouts once and passed on rerun.
- User UAT (Task 3): approved on the production build with floor 0.50, margin 0.08, tighter typo tolerance and fuzzy-only demotion, on their real Reddit library.

## Open follow-ups
1. **Re-run the eval on the user's real library and their own queries.** Every quality number here is synthetic, so SC5's real half-memory test set is still unmet. Floor 0.50, margin 0.08 and the typo rules were set by hand from two real-library checks, not by a grid.
2. Re-run the WebGPU/WASM parity check at the shipped floor and margin.
3. Consider an exception to the 3-letter prefix rule for the first word while typing, if short-prefix typing feels poor.
4. The 100% synthetic false-positive rate at floor 0.50: revisit if real nonsense queries return noise.

## Known Stubs

None.

## Threat Flags

None. No new network surface; `assert-build` now also rejects re-ranker files and cross-encoder code, and the existing network-call and test-hook scans pass. No query text or item id is in any committed file.

## Self-Check: PASSED

- 03-10-SUMMARY.md written at `.planning/phases/03-half-memory-search/`.
- Commits 030ccfb, 00b35f4, 600e68f and 8f37181 are ancestors of HEAD (`git rev-list --count 858e97e..HEAD` was 4).
- `pnpm check` and `pnpm verify:build` pass; `git ls-files eval/local eval/models` is empty.
