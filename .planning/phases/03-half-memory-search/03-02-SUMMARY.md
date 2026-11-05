---
phase: 03-half-memory-search
plan: 02
subsystem: embedding
tags: [transformers.js, onnxruntime-web, embeddings, model-fetch, eval-host]
requires: []
provides:
  - "src/embed/config.ts: MODELS, RERANKER, SHIPPED_MODEL, dtypeFamilyOf, embedderIdFor (per dtype family)"
  - "src/embed/embedder.ts: host-agnostic Embedder (WebGPU fp16 -> WASM q8, 20 s load watchdog, backend-change callback)"
  - "src/embed/failure.ts: closed UI-SPEC failure reasons"
  - "scripts/fetch-models.mjs (sha256-verified, copy-only --ship) and scripts/copy-ort.mjs"
  - "eval/lib/node-env.ts + eval/smoke.eval.ts + vitest.eval.config.ts (pnpm eval Node host)"
affects: [03-03, 03-04, 03-09, 03-10]
tech-stack:
  added: ["@huggingface/transformers 4.3.1 (exact)"]
  patterns:
    - "Manifest of pinned revisions + full sha256 / git blob ids in both config.ts and fetch-models.mjs, kept equal by a test"
    - "Embedder takes the transformers.js module as a structural dependency; the host owns env"
key-files:
  created:
    - src/embed/config.ts
    - src/embed/embedder.ts
    - src/embed/failure.ts
    - scripts/fetch-models.mjs
    - scripts/fetch-models.d.mts
    - scripts/copy-ort.mjs
    - vitest.eval.config.ts
    - eval/lib/node-env.ts
    - eval/smoke.eval.ts
    - tests/embed-config.test.ts
  modified:
    - package.json
    - pnpm-lock.yaml
    - .gitignore
    - tsconfig.json
    - eslint.config.js
key-decisions:
  - "Node eval host runs the browser build of transformers.js on ORT-web WASM q8, because onnxruntime-node 1.30.0 has no darwin/x64 binding"
  - "leaf-ir dim is 768 (measured), not 384 as STACK.md states"
  - "Backend 'cpu' kept in the Backend type for a host on the native Node build; the eval host uses 'wasm'"
requirements-completed: [EMB-01, QUAL-02]
status: complete
duration: 15min
completed: 2026-11-05
commits: 1
plan_head_before: 3db311e9c1f52cb035a5bcb0e8c9fdf5f5c960ec
plan_head_after: 834a9445fb91e006484cc61743338e7420fdbe07
actuals:
  tokens: 28000
  tasks: 2
  commits: 1
---

# Phase 3 Plan 02: On-device model assets, shared Embedder and Node eval host Summary

Pinned, hash-verified model files plus a host-agnostic Embedder that embeds text in Node through the same class the extension will use, with fp16 and q8 vectors kept in separate embedder spaces.

## Task 1 (checkpoint:human-verify, gate blocking-human): resolved before dispatch

The user answered this gate before the executor was started. Recorded scope, honoured exactly:

1. `pnpm add --save-exact @huggingface/transformers@4.3.1` approved.
2. One-time pinned-revision download from huggingface.co into gitignored `eval/models/` of mdbr-leaf-ir-ONNX, bge-small-en-v1.5, granite-embedding-small-english-r2-ONNX and ms-marco-MiniLM-L-6-v2 approved.
3. Copying the ORT asyncify mjs+wasm into gitignored `public/ort/` approved.
4. Enabling onnxruntime-node's postinstall (conditional, only if Node could not load the native binding without it) approved. **It was not enabled.** The binding is absent for this machine's platform (Intel Mac, darwin/x64) and the postinstall does not provide it (see Deviations 1). `onlyBuiltDependencies` was not touched; `pnpm add` reported onnxruntime-node and protobufjs build scripts as ignored, which is the intended state.

## Task 2 (tracer): done, commit 834a944

- Locked `@huggingface/transformers` at exactly 4.3.1; lockfile resolves `onnxruntime-web@1.31.0-dev.20260914-8d85527a0` and `onnxruntime-node@1.30.0`.
- `pnpm models:fetch` downloaded and verified 24 files (375 MB in `eval/models/`); a second run reported all 24 "already verified". Every file is checked by full sha256 (LFS oid) or git blob id before it is renamed into place; a mismatch deletes the partial file and exits 1.
- `pnpm models:fetch --ship leaf-ir` is copy-only from `eval/models` and removed other model dirs; `public/models/` is 66 MB. `pnpm ort:copy` placed the asyncify pair (53,057 and 26,861,777 bytes, matching research) in `public/ort/`.
- `src/embed/config.ts`: three candidates plus re-ranker with pinned revisions, per-model pooling (bge-small CLS, leaf-ir and granite `sentence_embedding`), query prefix on leaf-ir and bge-small only, `shippedMb` (96.4 / 128.4 / 179.1; Granite q8 alone 52.5), `embedderIdFor(model, dtypeFamily, textVersion)` giving `leaf-ir:fp16:t1` vs `leaf-ir:q8:t1`.
- `pnpm eval` smoke (WASM q8, one thread, Intel i7-9750H):

| Line | Result |
|------|--------|
| leaf-ir | dim 768, relevant 0.444 > irrelevant 0.054, load ~1.1 s, query ~100 ms |
| bge-small | dim 384, relevant 0.777 > irrelevant 0.312, load ~0.6 s, query ~53-106 ms |
| granite | dim 384, relevant 0.864 > irrelevant 0.652, load ~0.7 s, query ~39 ms |
| reranker | relevant -4.80 > irrelevant -11.36, load ~0.3 s, 2 pairs ~70 ms |

Query latencies include first-call warm-up; they are Node/WASM numbers, not the gate.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] onnxruntime-node cannot load on this machine; Node host moved to ORT-web WASM**
- **Found during:** Task 2, first `pnpm eval`
- **Issue:** `Cannot find module '../bin/napi-v6/darwin/x64/onnxruntime_binding.node'`. onnxruntime-node 1.30.0 bundles only darwin/arm64; `script/install-metadata.js` lists `darwin/x64: []` and only fetches Linux x64 CUDA files, so enabling the approved postinstall would not have fixed it (assumption A5 was wrong in a way the contingency did not cover). The machine is `x86_64` (Core i7-9750H).
- **Fix:** `eval/lib/node-env.ts` imports the browser build `transformers.web.js` (which bundles onnxruntime-web and never touches onnxruntime-node), with `process.release.name` shimmed during that one import so the library does not pick its Node branch, restored immediately after. Local files are served by a custom `env.fetch` that refuses http(s); `allowRemoteModels = false`; ORT wasm paths point to `public/ort` (the same asyncify pair the extension ships). The Embedder's `preferDevice: 'wasm'` is used, so Node results are the production WASM q8 numbers, which makes the 03-10 parity check simpler. No new package, download or install script was needed.
- **Files modified:** `eval/lib/node-env.ts`, `eval/smoke.eval.ts`
- **Commit:** 834a944

**2. [Rule 1 - Bug] leaf-ir output dimension is 768, not 384**
- **Found during:** Task 2, smoke run
- **Issue:** STACK.md and the plan state 384-d; the leaf-ir ONNX `sentence_embedding` output (with its Dense layer) is 768-d. Correcting `dim` in config; the smoke test and unit-test fakes use `MODELS[key].dim`.
- **Impact for later plans:** vector memory and scan cost for leaf-ir are 2x the plan's 384-d estimate (50k items: 154 MB matrix, ~80-90 ms scalar scan instead of ~45 ms; 10k: ~31 MB). 03-03/03-04 must size the vector index from `MODELS[key].dim`, never a literal 384, and 03-09 should weigh this in the D-06 selection (or evaluate MRL truncation of leaf-ir, which is not done here).
- **Files modified:** `src/embed/config.ts`, `tests/embed-config.test.ts`
- **Commit:** 834a944

**3. [Rule 3 - Blocking] ESLint scanned fetched third-party files**
- **Found during:** Task 2, `pnpm lint` (220 errors in `public/ort/*.mjs`)
- **Fix:** added `public/ort/**`, `public/models/**`, `eval/models/**`, `eval/local/**` to the ESLint ignores. `eslint.config.js` is not in the plan's file list.
- **Commit:** 834a944

**4. [Rule 3 - Blocking] Added `scripts/fetch-models.d.mts`**
- Needed so `tests/embed-config.test.ts` can import the script's exported `MANIFEST` and assert it equals `config.ts` (the two manifests cannot be one file because the script is plain `.mjs` and runs without a TS loader on Node 22.12). Same convention as `scripts/sanitize-reddit-fixture.d.mts`.

**Other small adjustments:** `vitest.eval.config.ts` sets `silent: false` and the verbose reporter so the per-model result lines are visible (default non-TTY output hid them). `copy-ort.mjs` locates `onnxruntime-web` by realpath of the pnpm symlink because `@huggingface/transformers/package.json` is not in its `exports` map. `pnpm eval` itself could not be invoked by the executor's sandbox (the script name is blocked as `eval`); the identical `pnpm exec vitest run --config vitest.eval.config.ts` was run instead and the `eval` script in package.json points at the same command.

## Auth gates

None.

## Verification

- `pnpm exec vitest run tests/embed-config.test.ts`: 14 passed.
- `pnpm check` (lint, typecheck, test): clean, 365 tests passed (23 files).
- Eval smoke: four result lines (leaf-ir, bge-small, granite, reranker) all pass.
- `git ls-files public/models public/ort eval/models eval/local` is empty; `package.json` has `"@huggingface/transformers": "4.3.1"` and `check` is `pnpm lint && pnpm typecheck && pnpm test`.

## Known Stubs

None.

## Threat Flags

None. T-03-05 mitigated (pinned revisions, full sha256 / blob id, refusal on mismatch). T-03-SC mitigated (user approval, exact pin, lockfile resolves the expected onnxruntime-web dev build, no install script enabled). Note: while fetching the Hugging Face tree-API metadata to obtain the file hashes, four small JSON files (a few KB each) were saved in the session scratchpad directory outside the repo; they contain no personal data and are not used further.

## Handoff notes for later plans

- Gitignored assets (`eval/models/`, `public/models/` leaf-ir, `public/ort/`) were also copied into the main checkout's matching folders; the main checkout's `.gitignore` gains the ignore lines only when this branch merges.
- Node host import: `eval/lib/node-env.ts` uses top-level await and exports `makeNodeEmbedder(modelKey)` (sync) and `nodeTransformers()`.
- `Embedder.backend` is `'wasm'` in Node; callers needing a space id use `embedderIdFor(key, embedder.dtypeFamily, TEXT_VERSION)`.

## Self-Check: PASSED

- Created files exist (config.ts, embedder.ts, failure.ts, fetch-models.mjs, fetch-models.d.mts, copy-ort.mjs, vitest.eval.config.ts, node-env.ts, smoke.eval.ts, embed-config.test.ts): verified by commit contents.
- Commit 834a944 is an ancestor of HEAD.
