# Phase 3 Evaluation: model, parity, tuning, re-ranker (plan 03-09)

Numbers only. No query text, item id or item text appears in this file (D-04).

## READ FIRST: user-approved deviation, and what these numbers are

**Every quality number in this file comes from a 40-item synthetic demo library with 50 Claude-authored queries
(44 positive, 6 negative). It is indicative only.**

- The user chose "Skip my data, tune on the demo library" instead of exporting their real Reddit library and writing
  their own queries (Task 1 of 03-09, D-01, D-02).
- `eval/local/library.json` is a copy of the 40-item synthetic demo library. `eval/local/queries.json` was written by
  Claude (the orchestrator) at the user's request; the executor did not edit it.
- ROADMAP success criterion 5 asks for quality "measured on a real half-memory test set". **That is not met by this
  run.** A re-run on the user's real library and their own queries is a required follow-up before the quality numbers
  are treated as evidence about real use.
- Small-sample caveats: one query is 2.3 points of top-3 (44 positives); the false-positive rate rests on 6 negative
  queries (one query is 16.7 points); the tuning held-out set is 15 queries.
- The synthetic corpus has little vocabulary overlap with the queries: the keyword leg under AND matching finds 0.0% of
  them, so hybrid equals the meaning leg in the AND tables below. Real saved items will behave differently.

Environment: macOS, Intel laptop, Chromium (Playwright channel `chromium`), headless. A WebGPU adapter with
`shader-f16` was available headless, so no headed run was needed. Browser numbers come from the e2e build
(`pnpm build:e2e`), which had all three candidates and the re-ranker in `public/models` for the trial.
At the end `leaf-ir` alone was re-shipped (`pnpm models:fetch --ship leaf-ir`), so the tree matches
`SHIPPED_MODEL = 'leaf-ir'`.

Settings for the candidate tables: keyword mode AND, wKeyword 1, wMeaning 1, floor 0.30 (the interim defaults), q8 in
Node. 44 positive queries, 6 negative queries.

## Candidates (D-05, D-06)

| Candidate | top-3 | top-10 | MRR | WASM query ms p50 (browser) | WebGPU query ms p50 (browser) | Package MB | Eligible (WASM <= 50 ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| leaf-ir | 95.5% | 95.5% | 0.917 | 14.6 / 14.4 | 18.6 / 19.5 | 96.4 | yes |
| bge-small | 100.0% | 100.0% | 0.966 | 26.9 / 28.1 | 31.7 / 31.6 | 128.4 | yes |
| granite | 95.5% | 100.0% | 0.892 | 24.4 / 22.7 | 20.4 / 20.2 | 179.1 | yes (package over the 150 MB budget) |

Latency cells are two separate browser runs (run 1 / run 2): 20 timed queries after 3 warm-up queries, measured inside
the embed Worker of a real offscreen document. p95 (n=20, equals the maximum): leaf-ir WASM 17.9 / 17.3 ms, WebGPU
46.6 / 78.1 ms; bge-small WASM 30.9 / 36.1 ms, WebGPU 178.2 / 38.8 ms; granite WASM 29.6 / 27.3 ms, WebGPU 50.6 / 24.4 ms.
Node WASM query ms p50, for reference: leaf-ir 13, bge-small 23, granite 19.

Per leg (keyword mode AND, same settings):

| Candidate | Leg | top-3 | top-10 | MRR | False-positive rate (6 negatives) |
| --- | --- | --- | --- | --- | --- |
| all three | keyword | 0.0% | 0.0% | 0.000 | 0.0% |
| leaf-ir | meaning | 95.5% | 95.5% | 0.917 | 16.7% |
| leaf-ir | hybrid | 95.5% | 95.5% | 0.917 | 16.7% |
| bge-small | meaning | 100.0% | 100.0% | 0.966 | 100.0% |
| bge-small | hybrid | 100.0% | 100.0% | 0.966 | 100.0% |
| granite | meaning | 95.5% | 100.0% | 0.892 | 100.0% |
| granite | hybrid | 95.5% | 100.0% | 0.892 | 100.0% |

Selection rule output (`selectModel`, margin 3 points, 50 ms WASM gate, run-1 latencies; run 2 gives the same result):

- Hybrid, AND, floor 0.30: `bge-small` (top-3 leader at 100.0%; leaf-ir and granite are 4.5 points behind, outside the
  3-point margin, so no smaller or faster challenger replaces the leader).
- Hybrid, OR-fallback, floor 0.30 (top-3: leaf-ir 100.0%, bge-small 95.5%, granite 95.5%): `leaf-ir`.
- Meaning leg only: `bge-small`.

The rule winner depends on the keyword mode. The gap between candidates is two queries out of 44 in every comparison.

## Parity (D-03, D-08): browser WebGPU fp16 and browser WASM q8 against Node q8

Mean top-10 overlap, threshold 90%, 50 queries, hybrid mode, keyword AND, floor 0.30, wKeyword 1. Browser lists come
from `e2e/eval-parity.spec.ts` (real pipeline, each backend forced through `embed.debug`, waiting until every vector of
that backend's embedder space was held). Both backends ran on their real backend (`ran on webgpu`, `ran on wasm`).

leaf-ir (the current `SHIPPED_MODEL`), mean list length 2.4 (WebGPU, 9 empty lists) and 2.56 (WASM, 6 empty lists):

```
parity-overlap webgpu: 0.639
parity-overlap wasm: 0.930
```

Result: WebGPU fp16 vs Node q8 **FAIL** (63.9%), WASM q8 vs Node q8 PASS (93.0%). leaf-ir cosines are low, so few items
clear the 0.30 floor and the lists are short; a small score shift moves an item across the floor, which dominates this
number. The floor was not tuned for fp16.

bge-small (the rule winner, measured by temporarily setting `SHIPPED_MODEL` to bge-small, shipping and rebuilding; the
config change was reverted and is not committed), mean list length 10.0 on both backends (no empty lists):

```
parity-overlap-bge-small webgpu: 0.932
parity-overlap-bge-small wasm: 0.938
```

Result: both PASS (93.2% WebGPU fp16, 93.8% WASM q8). granite parity was not measured (it is over the size budget and not
the rule winner). Parity for any model other than leaf-ir and bge-small, and parity at the final tuned floor, would need
another run.

## Weights and floor (D-11): grid, plateau, train vs held-out

Grid: wKeyword in {0.5, 1, 1.5, 2} x floor 0.20 to 0.60 in steps of 0.05 (36 points), wMeaning 1. Objective: top-3 share
minus 0.5 x false-positive rate. Seeded 70/30 split (35 train / 15 held-out queries). `best` is the centre of the
largest connected plateau of grid points tied at the best train score.

### Keyword mode AND

| Candidate | Best wKeyword | Best floor | Plateau points | Train score | Held-out score | top-3 at best (all 44) | False-positive at best |
| --- | --- | --- | --- | --- | --- | --- | --- |
| leaf-ir | 1 | 0.30 | 4 | 0.843 | 0.923 | 95.5% | 16.7% |
| bge-small | 1 | 0.55 | 4 | 0.750 | 0.750 | 100.0% | 50.0% |
| granite | 1 | 0.40 | 36 | 0.435 | 0.500 | 95.5% | 100.0% |

### Keyword mode OR-fallback (OR retried only when AND finds nothing)

| Candidate | Best wKeyword | Best floor | Plateau points | Train score | Held-out score | top-3 at best (all 44) | False-positive at best |
| --- | --- | --- | --- | --- | --- | --- | --- |
| leaf-ir | 1 | 0.25 | 6 | 0.500 | 0.500 | 100.0% | 100.0% |
| bge-small | 0.5 | 0.40 | 9 | 0.500 | 0.500 | 100.0% | 100.0% |
| granite | 1 | 0.40 | 9 | 0.468 | 0.423 | 95.5% | 100.0% |

Read-outs: the granite AND plateau covers the whole grid (36 of 36 points), so the grid does not constrain it; the
interim floor range tops out at 0.60 while granite's irrelevant-pair cosine in the smoke test is 0.65, so a floor
above 0.60 was not tried. The held-out set is only 15 queries.

## AND vs OR-fallback (research open question 4), same set, default params (floor 0.30, wKeyword 1)

| Candidate | AND hybrid top-3 | OR-fallback hybrid top-3 | AND hybrid MRR | OR-fallback hybrid MRR | AND false-positive | OR-fallback false-positive |
| --- | --- | --- | --- | --- | --- | --- |
| leaf-ir | 95.5% | 100.0% | 0.917 | 0.951 | 16.7% | 83.3% |
| bge-small | 100.0% | 95.5% | 0.966 | 0.902 | 100.0% | 100.0% |
| granite | 95.5% | 95.5% | 0.892 | 0.896 | 100.0% | 100.0% |

Keyword leg alone: AND 0.0% top-3, 0.0% top-10; OR-fallback 79.5% top-3, 93.2% top-10, MRR 0.752, false-positive 83.3%.
OR-fallback helps leaf-ir (+4.5 points top-3, +0.034 MRR), hurts bge-small (-4.5 points, -0.064 MRR) and is flat for
granite, and it raises leaf-ir's false-positive rate on the negative queries from 16.7% to 83.3%. It also changes which
words are highlighted.

## Re-ranker trial (D-12): ms-marco MiniLM cross-encoder, 6 layers

### Quality (Node, hybrid AND, default params, re-rank applied to the first N merged results)

| Candidate | Base top-3 | Depth | Cap | top-3 after | Gain (points) | MRR after (base MRR) |
| --- | --- | --- | --- | --- | --- | --- |
| leaf-ir | 95.5% | 20 | 256 | 95.5% | +0.0 | 0.943 (0.917) |
| leaf-ir | 95.5% | 20 | 128 | 95.5% | +0.0 | 0.943 |
| leaf-ir | 95.5% | 10 | 256 | 95.5% | +0.0 | 0.943 |
| leaf-ir | 95.5% | 10 | 128 | 95.5% | +0.0 | 0.943 |
| bge-small | 100.0% | 20 | 256 | 97.7% | -2.3 | 0.956 (0.966) |
| bge-small | 100.0% | 20 | 128 | 97.7% | -2.3 | 0.956 |
| bge-small | 100.0% | 10 | 256 | 97.7% | -2.3 | 0.958 |
| bge-small | 100.0% | 10 | 128 | 97.7% | -2.3 | 0.958 |
| granite | 95.5% | 20 | 256 | 97.7% | +2.3 | 0.968 (0.892) |
| granite | 95.5% | 20 | 128 | 97.7% | +2.3 | 0.968 |
| granite | 95.5% | 10 | 256 | 97.7% | +2.3 | 0.969 |
| granite | 95.5% | 10 | 128 | 97.7% | +2.3 | 0.969 |

The best gain is +2.3 points (one query), on granite. No candidate reaches the +5-point gate.

### Latency (browser, 10,000 items, real pipeline: page to offscreen to search Worker, typing to merged reply)

Instrument: the same `diggit:merged` mark as the 10k perf spec; 20 queries per cell after 2 warm-up queries (the first
loads the cross-encoder). The meaning leg uses seeded vectors and a synthetic query vector, so these cells exclude the
query embedding; add the WASM query-embed p50 of the candidate (14.6 ms leaf-ir, 26.9 ms bge-small, 24.4 ms granite).

| Variant | Re-ranker backend | Top N | Token cap | p50 ms | p95 ms |
| --- | --- | --- | --- | --- | --- |
| merged, no re-rank | n/a | n/a | n/a | 47 | 60 |
| merged + re-rank | WASM q8 | 20 | 256 | 980 | 1329 |
| merged + re-rank | WASM q8 | 20 | 128 | 1018 | 1439 |
| merged + re-rank | WASM q8 | 10 | 256 | 528 | 888 |
| merged + re-rank | WASM q8 | 10 | 128 | 502 | 688 |
| merged + re-rank | WebGPU fp16 | 20 | 256 | 129 | 244 |
| merged + re-rank | WebGPU fp16 | 20 | 128 | 142 | 365 |
| merged + re-rank | WebGPU fp16 | 10 | 256 | 90 | 147 |
| merged + re-rank | WebGPU fp16 | 10 | 128 | 75 | 94 |

The 128-token cap did not lower the WASM p50 materially on this generated 10k library (the WASM top-20 cell was not faster with the smaller cap).

`rerankVerdict(top3GainPts, browser WASM p50 at 10k, merged + re-ranked + query embed)` outputs:

- leaf-ir: gain 0.0, WASM p50 994.6 ms (top 20, cap 256): `no-ship`
- bge-small: gain -2.3, WASM p50 1006.9 ms: `no-ship`
- granite: gain +2.3, WASM p50 1004.4 ms: `no-ship`
- For reference only (gain not reached by any candidate): at a gain of 5.0 points the verdict would be `ask-user` for the fastest WASM
  variant (top 10, cap 128, 516.6 ms) and `ship` for the fastest WebGPU variant (top 10, cap 128, 93.6 ms).

D-12 outcome on this data: **no-ship**, because the quality gain is below 5 points for every candidate (the latency
condition is also not met on WASM: 502 to 1018 ms against 300 ms). Planning does not stop for a latency conversation,
since the gain condition is not reached.

## Ceiling for the meaning stage

Hybrid merged arrival at 10k (no re-ranker): p50 47 ms, p95 60 ms. Adding the query embed p95 on WASM (17.9 / 17.3 ms
leaf-ir, 30.9 / 36.1 ms bge-small) gives a total p95 under 100 ms. With the re-ranker on WASM the p95 would be 688 to
1439 ms.

Recommended ceiling: **3000 ms** (unchanged default). It only guards a cold start (model load plus first inference
measured at about 0.6 to 1.9 s in earlier spikes) and a stuck Worker; the measured steady-state p95 is far below it.

## Recommendation per the locked rules (NOT a decision; the user decides at the Task 3 checkpoint)

| Item | Recommendation | Basis |
| --- | --- | --- |
| Model | `bge-small` | D-06 rule output on the AND baseline: top-3 100.0%, WASM 26.9 ms (gate 50 ms), 128.4 MB (under 150 MB). Caveats: under OR-fallback the rule picks `leaf-ir`; a 2-query gap on 44 positives; only synthetic data. |
| Granite size | do not waive | Rule does not select it; 179.1 MB exceeds the 150 MB budget. |
| Re-ranker | do not ship | `rerankVerdict` = `no-ship` for every candidate (best gain +2.3 points, below +5). |
| Embedder space | per dtype (default) for leaf-ir; a shared space is allowed for bge-small | leaf-ir WebGPU parity FAIL (63.9%); bge-small parity PASS on both backends (93.2% WebGPU, 93.8% WASM). The choice follows the model chosen. |
| Keyword mode | AND (current) | OR-fallback gains only for leaf-ir and loses for bge-small; it raises false positives on negatives. |
| wKeyword / wMeaning | 1 / 1 | Best on every AND plateau. |
| Floor | bge-small: 0.55 (held-out 0.750, false-positive 50.0% at best); leaf-ir: 0.30; granite: 0.40 | Plateau centres from the AND grid; the plateau is narrow (4 points) for the first two. |
| Ceiling | 3000 ms | See above. |

Open follow-ups: (1) re-run this plan on the user's real library and their own queries; (2) bge-small parity was measured
at floor 0.30, not at the tuned floor 0.55; (3) the follow-up plan 03-10 must change `SHIPPED_MODEL` (one line in
`src/embed/config.ts`) and re-ship if a model other than leaf-ir is chosen.

Raw measurement logs stay local (gitignored): `eval/local/latency-candidates.json`, `eval/local/latency-rerank-10k.json`,
`eval/local/browser-*.json`.

## Decision

Recorded from the user's own replies at the 03-09 Task 3 checkpoint ("use the recommendations"). Each value below is user-approved and appears in the tables above. These are decisions on a 40-item synthetic corpus with Claude-authored queries (see READ FIRST); a re-run on the user's real library is still a follow-up.

| Item | Decision | User-approved | Where the number is in this file |
| --- | --- | --- | --- |
| Model key | `bge-small` (the D-06 rule winner on the AND baseline; no override) | yes | Candidates table: top-3 100.0%, WASM 26.9 / 28.1 ms, 128.4 MB |
| Granite size waiver | not needed (the user said Granite's size would have been acceptable, and chose bge-small after comparing) | yes | Candidates table: 179.1 MB |
| Re-ranker | do not ship | yes | `rerankVerdict` = `no-ship`; best gain +2.3 points, below 5 |
| Embedder-space policy | one shared space across WebGPU fp16 and WASM q8 | yes | `parity-overlap-bge-small webgpu: 0.932`, `parity-overlap-bge-small wasm: 0.938` (both >= 0.900, PASS) |
| Keyword mode | AND (current) | yes | AND vs OR-fallback table |
| wKeyword | 1 | yes | Grid table (AND), bge-small best wKeyword 1 |
| wMeaning | 1 | yes | Grid (wMeaning fixed at 1) |
| Floor | 0.55 | yes | Grid table (AND), bge-small best floor 0.55: train 0.750, held-out 0.750, top-3 100.0%, false-positive 50.0% |
| Meaning ceiling | 3000 ms | yes | Ceiling section: merged p95 60 ms |

Caveat: the bge-small parity PASS was measured at floor 0.30, not at the chosen floor 0.55. The shared-space policy rests on that measurement. Parity at floor 0.55 was not run.

Implementation of these values (`SHIPPED_MODEL`, shared embedder id, floor, weights) is plan 03-10; `src/embed/config.ts` is unchanged by 03-09.

## Decision revision (user-approved)

Made by the user after two checks of the shipped build on their real Reddit library (03-10 Task 3), which the
synthetic-data tuning above could not predict. The query "tying knots" showed three problems, fixed in two rounds.

Round 1 (after the first real-library check): the right hit was #1, but a typo-style keyword hit ranked second (RRF
gave the top keyword hit about the same score as the top meaning hit), followed by unrelated meaning hits that cleared
the 0.55 floor (bge-small scores unrelated short or title-only posts 0.55 to 0.65 on real data). The user chose a
relative meaning cut-off and demotion of fuzzy-only keyword hits.

Round 2 (after the second check): with the absolute floor raised to 0.60, the correct hit (scoring between 0.55 and
0.60) was removed and only the typo-style keyword hit remained. The user chose floor 0.50 as a safety net only (the
relative margin does the filtering) and a much tighter keyword typo tolerance.

| Item | Was (03-09 decision) | Now | Where it applies |
| --- | --- | --- | --- |
| Absolute meaning floor (bge-small) | 0.55 | **0.50** (0.60 was tried in round 1 and removed a correct hit) | `DEFAULT_FLOOR` in `src/search/fusion.ts` |
| Relative meaning margin (bge-small) | none | 0.08: keep a hit only if score >= max(0.50, top meaning score - 0.08) | `DEFAULT_MARGIN`, `HybridEngine.searchMeaning`, the eval runner (`EVAL_MARGIN`) |
| Meaning-only badge set | all hits above the floor | follows the filtered meaning set | `searchMeaning` |
| Fuzzy-only keyword hits | normal RRF | rank after every exact/prefix keyword hit and every meaning hit when the item is not also in the filtered meaning set; still shown | `KeywordEngine.search` (`fuzzyOnly`), `searchMeaning` |
| Keyword typo tolerance | fuzzy 0.2 from 4 letters (1 edit at 4 letters), prefix on every term | none under 5 letters; at most 1 edit for 5 to 7 letters; at most 2 edits for 8+ letters (length of the stemmed query term) | `fuzzyEdits` in `src/search/engine.ts` |
| Keyword prefix matching | every term, from 1 letter | last query term only, and only from 3 letters | `prefixAllowed` in `src/search/engine.ts` |

Why "knots" matched unrelated words: the query term is the stem "knot" (4 letters), and the old fuzzy setting gave one
edit at that length, so it matched the index terms "not" (delete k) and "know" (substitute t for w; "know" is the
stemmed index form of "knows" and "knowing"). Prefix and fuzzy are computed separately by MiniSearch, not combined, and
"known" itself is two edits away, so it is not matched (checked directly). With the new rule "knot" is exact-only.

A keyword hit is fuzzy-only when no matched document term equals a query term or starts with one. A fuzzy-only hit that
is also in the filtered meaning set keeps normal RRF. Everything else in `## Decision` is unchanged (bge-small, no
re-ranker, one shared space, AND, wKeyword 1, wMeaning 1, ceiling 3000 ms).

Same 40-item synthetic library, 44 positive and 6 negative queries, q8 in Node (numbers only; synthetic, indicative):

| Row | top-3 | top-10 | MRR | False-positive rate |
| --- | --- | --- | --- | --- |
| before round 1: floor 0.55, no margin, no demotion | 100.0% | 100.0% | 0.966 | 50.0% |
| round 1: floor 0.60, margin 0.08, fuzzy-only demotion | 97.7% | 97.7% | 0.943 | 50.0% |
| round 2 (shipped): floor 0.50, margin 0.08, fuzzy-only demotion, tighter typo tolerance | 100.0% | 100.0% | 0.966 | 100.0% |

The synthetic library has no noisy real-data tail and the keyword leg finds nothing under AND on these queries, so
these numbers cannot show the benefit; the decision rests on the user's real-library checks, not on this table. 0.50 and
0.08 were not grid-tuned: they are the user's values. Round 2 brings the false-positive rate on the 6 negative
queries back to 100.0% (every negative still returns something above a 0.50 floor); the margin only trims a tail
below a strong top hit and cannot empty a list whose top hit is itself weak. Parity (WebGPU vs WASM q8) was measured at floor 0.30 and has not
been re-run at 0.50 with the margin.
