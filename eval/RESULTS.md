# Eval results

Numbers only. This file is committed, so it may hold dates, model keys, dtypes, counts, percentages, MRR,
milliseconds, megabytes, weights, the meaning floor and whether re-ranking was on. It must never hold a query,
an item id or any item text from a real library (D-04). `pnpm eval` appends rows through
`eval/lib/results.ts`, which refuses any field outside that list.

Rows are appended with `EVAL_WRITE=1`. A re-ranked row reports query embedding plus re-rank time (Node WASM).

Shipped configuration (plan 03-10, user-approved in 03-EVAL.md `## Decision`): the first bge-small row with floor 0.55 and re-rank off (superseded by the revision below),
wKeyword 1, wMeaning 1, floor 0.55, keyword mode AND, re-rank off (not shipped: best gain +2.3 points, below the +5
gate; WASM p50 502 to 1018 ms against 300 ms; the no-op slot stays on the live path, top 20, 300 ms budget). WebGPU fp16 and WASM q8 share one embedder space (parity 93.2% / 93.8%,
measured at floor 0.30). All rows come from a 40-item synthetic demo library with 50 Claude-authored queries (44
positive, 6 negative): indicative only, SC5's real-library test set is a follow-up. Rows are appended below the table,
so keep this note above it.

Revision after the user's real-library check (03-EVAL.md `## Decision revision`): the shipped meaning cut-off is now
absolute floor 0.60 plus a relative margin 0.08 (keep a hit only if score >= max(0.60, top - 0.08)), and keyword hits
that matched only through fuzzy edits rank after every other hit. The shipped row is therefore the LAST bge-small row
with floor 0.60 (the table has no margin column; margin 0.08 and the fuzzy-only demotion were on for that run). On the
same synthetic library it moved top-3 100.0% -> 97.7%, MRR 0.966 -> 0.943, false-positive 50.0% -> 50.0%: the demo
library has no real-data noise tail, so these rows cannot show the benefit.

| Date | Model | dtype | Positives | Negatives | top-3 | top-10 | MRR | False-positive rate | Query ms (p50) | Package MB | w keyword | w meaning | Floor | Keyword mode | Re-rank |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-11-05 | leaf-ir | q8 | 44 | 6 | 95.5% | 95.5% | 0.917 | 16.7% | 13 | 96.4 | 1.00 | 1.00 | 0.30 | and | off |
| 2026-11-05 | bge-small | q8 | 44 | 6 | 100.0% | 100.0% | 0.966 | 100.0% | 23 | 128.4 | 1.00 | 1.00 | 0.30 | and | off |
| 2026-11-05 | granite | q8 | 44 | 6 | 95.5% | 100.0% | 0.892 | 100.0% | 19 | 179.1 | 1.00 | 1.00 | 0.30 | and | off |
| 2026-11-05 | leaf-ir | q8 | 44 | 6 | 95.5% | 95.5% | 0.943 | 16.7% | 55 | 96.4 | 1.00 | 1.00 | 0.30 | and | on |
| 2026-11-05 | bge-small | q8 | 44 | 6 | 97.7% | 97.7% | 0.956 | 100.0% | 815 | 128.4 | 1.00 | 1.00 | 0.30 | and | on |
| 2026-11-05 | granite | q8 | 44 | 6 | 97.7% | 97.7% | 0.968 | 100.0% | 797 | 179.1 | 1.00 | 1.00 | 0.30 | and | on |
| 2026-11-05 | bge-small | q8 | 44 | 6 | 100.0% | 100.0% | 0.966 | 50.0% | 27 | 128.4 | 1.00 | 1.00 | 0.55 | and | off |
| 2026-11-05 | bge-small | q8 | 44 | 6 | 97.7% | 97.7% | 0.943 | 50.0% | 31 | 128.4 | 1.00 | 1.00 | 0.60 | and | off |
