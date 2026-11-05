---
phase: 03-half-memory-search
reviewed: 2026-11-06T00:00:00Z
depth: standard
files_reviewed: 84
files_reviewed_list:
  - .gitignore
  - e2e/embed-spike.spec.ts
  - e2e/eval-helper.spec.ts
  - e2e/eval-latency.spec.ts
  - e2e/eval-parity.spec.ts
  - e2e/fixtures.ts
  - e2e/infra.spec.ts
  - e2e/offline.spec.ts
  - e2e/perf.spec.ts
  - e2e/semantic-status.spec.ts
  - e2e/semantic.spec.ts
  - e2e/sink.spec.ts
  - eslint.config.js
  - eval/RESULTS.md
  - eval/lib/files.ts
  - eval/lib/node-env.ts
  - eval/lib/results.ts
  - eval/lib/runner.ts
  - eval/queries.example.json
  - eval/run.eval.ts
  - eval/smoke.eval.ts
  - package.json
  - scripts/assert-build.mjs
  - scripts/copy-ort.mjs
  - scripts/fetch-models.d.mts
  - scripts/fetch-models.mjs
  - scripts/verify-assets.mjs
  - src/components/result-list.tsx
  - src/components/result-row.tsx
  - src/components/semantic-status.tsx
  - src/components/status-line.tsx
  - src/db/db.ts
  - src/db/items.ts
  - src/embed/backfill.ts
  - src/embed/config.ts
  - src/embed/embed-text.ts
  - src/embed/embed.worker.ts
  - src/embed/embedder.ts
  - src/embed/env.ts
  - src/embed/failure.ts
  - src/entrypoints/app/App.tsx
  - src/entrypoints/background.ts
  - src/entrypoints/eval-helper/EvalHelper.tsx
  - src/entrypoints/eval-helper/index.html
  - src/entrypoints/eval-helper/main.tsx
  - src/entrypoints/kitchen-sink/KitchenSink.tsx
  - src/entrypoints/offscreen/main.ts
  - src/eval/metrics.ts
  - src/eval/select.ts
  - src/hooks/use-search.ts
  - src/hooks/use-semantic-status.ts
  - src/lib/semantic-copy.ts
  - src/lib/test-hooks.ts
  - src/messaging/protocol.ts
  - src/search/cross-encoder.ts
  - src/search/engine.ts
  - src/search/fusion.ts
  - src/search/rerank.ts
  - src/search/search.worker.ts
  - src/search/vector-index.ts
  - src/sync/store.ts
  - tests/approved-tuning.test.ts
  - tests/backfill.test.ts
  - tests/db.test.ts
  - tests/embed-config.test.ts
  - tests/embed-env.test.ts
  - tests/embed-text.test.ts
  - tests/engine.test.ts
  - tests/eval-metrics.test.ts
  - tests/eval-runner.test.ts
  - tests/fusion.test.ts
  - tests/hybrid-engine.test.ts
  - tests/meaning-cutoff.test.ts
  - tests/rerank.test.ts
  - tests/search-apply.test.ts
  - tests/search-bench.test.ts
  - tests/search-same-result.test.ts
  - tests/semantic-copy.test.ts
  - tests/tracked-paths.test.ts
  - tests/typo-tolerance.test.ts
  - tests/vector-index.test.ts
  - tsconfig.json
  - vitest.eval.config.ts
  - wxt.config.ts
findings:
  critical: 1
  warning: 6
  info: 5
  total: 12
status: issues_found
---

# Phase 3: Code Review Report

**Reviewed:** 2026-11-06
**Depth:** standard
**Files Reviewed:** 84
**Status:** issues_found

## Summary

Reviewed the embed Worker, offscreen bridge, search Worker, flat vector index, RRF fusion with the relative meaning cut-off and fuzzy-only demotion, typo-tolerance rules, eval runner and build assertions. Test hooks are correctly gated on `import.meta.env.MODE`, and `assert-build.mjs` scans for them. Personal-data paths are gitignored and covered by a test. `RESULTS.md` is written through a whitelist. The remote-code guards in `env.ts` and the manifest CSP hold up.

The main defect is correctness: the index and embedding staleness checks key on `sortDate` alone, while the sync store can update an item's text without changing `sortDate`. The rest are robustness and hardening gaps, mostly in the Worker restart path and the build and asset integrity checks.

## Critical Issues

### CR-01: Edited or completed item content is never re-indexed or re-embedded (staleness keyed on sortDate only)

**File:** `src/search/search.worker.ts:68`, `src/embed/embed.worker.ts:250`, `src/embed/backfill.ts:56`
**Issue:** `mergeItems`/`toRow` (`src/sync/store.ts:84-92`) overwrites `author`, `context`, `title`, `text` and `url` on a re-sync but explicitly keeps `sortDate` "as first written". Both staleness checks use only `sortDate`:
- The search Worker's `reconcile` treats an id as stale only if `current.get(id) !== date`, and `KeywordEngine.add` skips ids it already holds (`engine.ts:64`).
- The embed Worker's `known.get(item.id) === item.sortDate`, and `planBackfill`'s `row.srcDate === item.sortDate`.

Consequences:
- A post edited on the platform, or imported first with empty or partial text (the tab-fetch fallback) and completed later, keeps the old keyword terms and the old vector for the life of the install.
- An item whose content turns into `[removed]` or `[deleted]` stays searchable by its old text. The embed-text recipe treats these as placeholders, but the plan never sees the change.
- The comment at `search.worker.ts:66-67` ("ids whose content changed under the same id") claims coverage the code does not provide.

**Fix:** Track a content version alongside `sortDate`. For example, have `mergeItems` write a `contentHash` or `rev` field, or compare the embed text, and use that in the three checks.
```ts
// db.ts: add `rev?: number` to Item; store.ts toRow: bump when title/text/context/author changed
// search.worker.ts
const stale = [...indexed].filter(([id, rev]) => current.get(id) !== rev).map(([id]) => id);
// embed.worker.ts / backfill.ts: store srcRev in EmbeddingRow and compare it instead of srcDate
```
Alternatively, have `mergeItems` delete the changed item's embedding row in the same transaction. The `meta.seq` bump already triggers both reconciles.

## Warnings

### WR-01: `restartEmbedOnWasm()` from the unsolicited `restart` event is an unhandled rejection and leaves status stuck

**File:** `src/entrypoints/offscreen/main.ts:199-202`
**Issue:** `void restartEmbedOnWasm()` has no `.catch`. If the replacement Worker's init times out (60 s) or crashes, the promise rejects with nothing handling it. `latest` is also never moved to `unavailable`, because the new Worker's `progress` events are the only source and none arrive after a crash or timeout. The page then shows "building" forever, and `embed.retry` is refused only while `restarting` is set.
**Fix:**
```ts
void restartEmbedOnWasm().catch(() => markUnavailable('other'));
```
Also call `markUnavailable` in the `embedCall` path if `restartEmbedOnWasm()` rejects.

### WR-02: Stale-id removal in the search Worker can drop a vector that is already current

**File:** `src/search/search.worker.ts:68-75`
**Issue:** `engine.remove(stale)` removes keyword and vector entries together. The embed Worker only re-posts a vector when its `known` map is out of date. If the embed Worker finishes a batch for the new `sortDate` and posts `vectors` before this reconcile runs (a held or slow reconcile, which `sweepVectors`'s own comment says happens), `applyVectors` inserts the vector and the stale branch then deletes it. The row is already marked current in Dexie and `known`, so nothing re-sends it. The item has no meaning match until the vector index is reloaded.
**Fix:** In the stale branch, remove only the keyword entry (`engine.keyword.remove`) and keep the vector. Re-upsert vectors from Dexie for the re-added ids if `srcDate` matches the item's `sortDate`.

### WR-03: `lastKeyword` cache is invalidated after the awaits, not at each index mutation

**File:** `src/search/search.worker.ts:70-83`
**Issue:** `engine.remove` and `engine.add` run before `await sweepVectors(...)` and the DB reads. `lastKeyword = null` only runs at the end. A `query` or `semantic` message handled in that window returns the cached pre-mutation result, which can include ids that were just removed or omit ids just added. The reply carries the stale `seq`, so the page cannot tell.
**Fix:** Set `lastKeyword = null` immediately after each `engine.remove(...)` and `engine.add(...)`, or key the cache on a mutation counter.

### WR-04: `fetch-models.mjs --ship` crashes on any stray file in `public/models`

**File:** `scripts/fetch-models.mjs:138-141`
**Issue:** The cleanup loop calls `fs.readdirSync(path.join(SHIP_DIR, org))` for every entry of `public/models`. A `.DS_Store` (common on this macOS dev machine) or any other non-directory throws `ENOTDIR`. The ship step fails before copying anything, and the cleanup of other models may have partly run.
**Fix:**
```js
for (const org of fs.readdirSync(SHIP_DIR, { withFileTypes: true })) {
  if (!org.isDirectory()) continue;
  ...
}
```

### WR-05: Shipped runtime code and model weights are never integrity-checked at build time

**File:** `scripts/verify-assets.mjs:28-45`, `scripts/assert-build.mjs:88-104`
**Issue:** The ORT asyncify `.mjs` is executable code loaded into extension pages under `wasm-unsafe-eval`, and the `.wasm` is compiled code. The build gate checks only existence and byte size. `copy-ort.mjs` verifies the package version but not file contents, and nothing re-verifies after copying. A stale or tampered `public/ort/*` or `public/models/*` of identical size passes `verify-assets`, `build` and `verify:build`. Only `--ship` hashes model files, and only at copy time.
**Fix:** Record sha256 for the two ORT files (next to `ORT_WEB_VERSION` in `copy-ort.mjs`, or in the manifest). Have `assert-build.mjs` hash the built `ort/*` and `models/<id>/*` against the manifest. The one-time cost is about 100 MB of hashing in the verify step, not in every `build`.

### WR-06: No network restriction beyond a JS wrapper; the embed Worker is exempt from the build's network scan

**File:** `wxt.config.ts:39`, `scripts/assert-build.mjs:141-148`
**Issue:** The privacy guarantee for the model Worker rests on `env.fetch` being wrapped (`env.ts:39-50`) plus `allowRemoteModels = false`. ORT loads its `.mjs` and `.wasm` itself from `wasmPaths`, bypassing that wrapper. `assert-build` exempts the embed Worker from the `fetch(`/XHR scan because transformers.js contains them, and checks only that the guard string is present. The extension-page CSP has no `connect-src`, so a regression that reaches the default CDN or Hugging Face URL is not blocked at the platform level. Only the e2e offline spec would catch it.
**Fix:** Add a `connect-src` to the production CSP. The service worker needs Reddit, so allow `'self' https://www.reddit.com`, and let the e2e mode add localhost. Update `EXPECTED_CSP` in `assert-build.mjs` to match. Failing that, extend the build scan to flag `cdn.jsdelivr.net` and `huggingface.co` string literals reachable from non-vendor code paths.

## Info

### IN-01: Fuzzy-only demotion only applies once a meaning leg runs

**File:** `src/search/engine.ts:196-208`
**Issue:** `searchMeaning` returns `keyword.ids` unchanged when `queryVector === null` or `mode === 'keyword'`. That covers the model being unavailable, a failed or timed-out query embed, and the 0-vectors-yet case (`semanticState` is `off`). In those states the typo-only hits ("knot" matching "not") rank at their BM25 position, the opposite of the behaviour the user approved. The keyword-first reply on the page also shows them high until the merged reply swaps in.
**Fix:** Demote `fuzzyOnly` ids in `searchKeyword` as well, using an empty meaning set. Or document that the demotion is a hybrid-only feature.

### IN-02: `isFuzzyOnly` treats a document as non-fuzzy if any one query term matched exactly

**File:** `src/search/engine.ts:36-39`
**Issue:** With AND over several terms, one exact term and one typo-matched term makes the whole hit "non-fuzzy". The comment says "every match was fuzzy" but the check is across all term pairs, not per query term. The `startsWith` test also lets a fuzzy match on a non-final term (prefix is disabled there) count as exact when the document term merely begins with the query term.
**Fix:** Evaluate per query term: a result is fuzzy-only if at least one query term has no exact or prefix-allowed document match. Decide whether that is the intended rule, and pin it with a test.

### IN-03: Re-embedding after a space change deletes all old vectors first

**File:** `src/embed/embed.worker.ts:253-269`, `src/embed/backfill.ts:44-45`
**Issue:** Rows from another embedder space are orphans and are deleted at the first plan after a `TEXT_VERSION` or model change. Semantic search is then off until the backfill rebuilds, which the project's own estimate puts at 25-45 min for 50k items on WASM. If the new model fails to load, there is no previous space to fall back to.
**Fix:** Acceptable for the "never mix spaces" rule, but consider deleting foreign rows only per batch as each replacement vector is written (the row is keyed by item id, so `bulkPut` already replaces it). The old vectors keep serving until then.

### IN-04: Embedder load timeout does not cancel the load

**File:** `src/embed/embedder.ts:53-59,135-136`
**Issue:** `withTimeout` rejects but the underlying `from_pretrained` keeps running. On a slow machine the late-resolving tokenizer or model session is dropped without `dispose()`, holding tens of MB of ORT memory in the Worker. The `retryEmbed` terminate path hides this in the common case.
**Fix:** If the promise later resolves after the timeout fired, dispose the model, or keep the pending promise and reuse it on the next `load`.

### IN-05: Wall-clock performance assertions run inside `pnpm check`

**File:** `tests/search-bench.test.ts:91-94`
**Issue:** The 120/100/30 ms p50 thresholds depend on the machine and its load. They are part of `pnpm check` (`vitest run`), so they can fail on a busy CI runner or laptop with no code change. `eval/RESULTS.md` also records a 100% false-positive rate on negative queries for the shipped floor (0.50), so the synthetic suite cannot confirm "Nothing matches" behaviour.
**Fix:** Move the timing test to a separate script, or gate it on an env flag, and keep the correctness assertions (ordering, determinism) in `check`.

---

_Reviewed: 2026-11-06_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
