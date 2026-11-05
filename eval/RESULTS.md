# Eval results

Numbers only. This file is committed, so it may hold dates, model keys, dtypes, counts, percentages, MRR,
milliseconds, megabytes, weights, the meaning floor and whether re-ranking was on. It must never hold a query,
an item id or any item text from a real library (D-04). `pnpm eval` appends rows through
`eval/lib/results.ts`, which refuses any field outside that list.

Rows are appended with `EVAL_WRITE=1`. A re-ranked row reports query embedding plus re-rank time (Node WASM).

| Date | Model | dtype | Positives | Negatives | top-3 | top-10 | MRR | False-positive rate | Query ms (p50) | Package MB | w keyword | w meaning | Floor | Keyword mode | Re-rank |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
