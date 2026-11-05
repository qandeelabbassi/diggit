# Eval results

Numbers only. This file is committed, so it may hold dates, model keys, dtypes, counts, percentages, MRR,
milliseconds, megabytes, weights, the meaning floor and whether re-ranking was on. It must never hold a query,
an item id or any item text from a real library (D-04). `pnpm eval` appends rows through
`eval/lib/results.ts`, which refuses any field outside that list.

Rows are appended with `EVAL_WRITE=1`. A re-ranked row reports query embedding plus re-rank time (Node WASM).

| Date | Model | dtype | Positives | Negatives | top-3 | top-10 | MRR | False-positive rate | Query ms (p50) | Package MB | w keyword | w meaning | Floor | Keyword mode | Re-rank |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-11-05 | leaf-ir | q8 | 44 | 6 | 95.5% | 95.5% | 0.917 | 16.7% | 13 | 96.4 | 1.00 | 1.00 | 0.30 | and | off |
| 2026-11-05 | bge-small | q8 | 44 | 6 | 100.0% | 100.0% | 0.966 | 100.0% | 23 | 128.4 | 1.00 | 1.00 | 0.30 | and | off |
| 2026-11-05 | granite | q8 | 44 | 6 | 95.5% | 100.0% | 0.892 | 100.0% | 19 | 179.1 | 1.00 | 1.00 | 0.30 | and | off |
| 2026-11-05 | leaf-ir | q8 | 44 | 6 | 95.5% | 95.5% | 0.943 | 16.7% | 55 | 96.4 | 1.00 | 1.00 | 0.30 | and | on |
| 2026-11-05 | bge-small | q8 | 44 | 6 | 97.7% | 97.7% | 0.956 | 100.0% | 815 | 128.4 | 1.00 | 1.00 | 0.30 | and | on |
| 2026-11-05 | granite | q8 | 44 | 6 | 97.7% | 97.7% | 0.968 | 100.0% | 797 | 179.1 | 1.00 | 1.00 | 0.30 | and | on |
