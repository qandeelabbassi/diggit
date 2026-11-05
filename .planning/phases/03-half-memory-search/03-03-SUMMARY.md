---
phase: 03-half-memory-search
plan: 03
subsystem: embedding
tags: [transformers.js, onnxruntime-web, webgpu, offscreen-document, csp, build-assertions]
requires:
  - phase: 03-half-memory-search/03-02
    provides: Embedder, MODELS/SHIPPED_MODEL config, failure kinds, public/ort and public/models assets
provides:
  - "src/embed/env.ts: configureTransformersEnv, the only env writer, with the non-extension fetch guard"
  - "src/embed/embed.worker.ts: module Worker hosting the Embedder (init / embedQuery / embedDocs, ready / failed / space events)"
  - "offscreen makeBridge + embedCall: shared rid bridge for both Workers and Worker-restart recovery after a lost GPU device"
  - "embed.debug (non-production) message and diggitTestHooks.embedDebug"
  - "scripts/verify-assets.mjs and the extended scripts/assert-build.mjs"
  - "03-SPIKE.md: S1-S4 outcomes with measured numbers"
affects: [03-05, 03-06, 03-07, 03-09, 03-10]
tech-stack:
  added: []
  patterns:
    - "Vite resolve condition onnxruntime-web-use-extern-wasm selects ORT's external-wasm build (one wasm in the package)"
    - "A run that started on WebGPU and failed is recovered by replacing the Worker, not by an in-Worker fallback"
key-files:
  created:
    - src/embed/env.ts
    - src/embed/embed.worker.ts
    - tests/embed-env.test.ts
    - e2e/embed-spike.spec.ts
    - scripts/verify-assets.mjs
    - .planning/phases/03-half-memory-search/03-SPIKE.md
  modified:
    - wxt.config.ts
    - package.json
    - scripts/assert-build.mjs
    - src/entrypoints/offscreen/main.ts
    - src/entrypoints/background.ts
    - src/messaging/protocol.ts
key-decisions:
  - "Embedder stays in a Worker inside the offscreen document: WebGPU fp16 works there in headless Chromium (spike S1), so no main-thread hosting"
  - "After a destroyed WebGPU device the whole ORT runtime in that Worker is unusable, so recovery restarts the Worker on WASM q8 and announces the q8 embedder space (spike S4)"
  - "Hard-code Vite's default client conditions plus onnxruntime-web-use-extern-wasm in wxt.config.ts because vite is not a direct dependency under pnpm"
requirements-completed: [EMB-01]
status: complete
duration: 55min
completed: 2026-11-05
commits: 2
plan_head_before: d973ba6a67ecfca247a583b4d0c5f5a4c9b4cb8a
plan_head_after: 6bb292d11416a7b9e1ffb20fabb013c50ff8eecd
actuals:
  tokens: 14200
  tasks: 2
  commits: 2
---

# Phase 3 Plan 03: On-device embedding in the offscreen document Summary

The bundled leaf-ir model now embeds text inside a module Worker in the offscreen document from `chrome-extension://` files only, WebGPU fp16 first and WASM q8 as a proven fallback that switches embedder space, with the production build asserted local-only, single-wasm and hook-free.

## Task 1 (tracer): done, commit 470a065

- `env.ts` sets allowLocalModels true, allowRemoteModels false, `localModelPath` and `wasmPaths` on the extension origin, `useBrowserCache`/`useWasmCache` false, one ORT thread, no proxy, and wraps `env.fetch` so any URL outside the extension origin throws `Blocked non-local fetch`. The origin is built as `protocol//host` by hand because `URL.origin` is `"null"` for `chrome-extension://` URLs in Node. 10 unit tests (every flag, wasm paths, huggingface.co / cdn.jsdelivr.net / another extension id / localhost / data: blocked, own origin and relative URLs allowed). `grep -rl "env.allowRemoteModels" src` lists only `src/embed/env.ts`.
- `embed.worker.ts` answers rid-tagged `init`, `embedQuery`, `embedDocs`; posts unsolicited `ready`, `failed` (closed FailureKind only) and `space`. Raw errors never leave the Worker.
- Offscreen `main.ts`: pending/call/timeout/crash code factored into `makeBridge(worker, options)` used by the search Worker (10 s) and the embed Worker (init 60 s, query 5 s, docs 30 s). Existing search behaviour and error texts unchanged (440 tests, 30 files pass).
- `embed.debug` is registered only when `MODE !== 'production'`, calls `assertOwn(sender)`, validates (at most 32 texts, each capped at MAX_CHARS, device/model/flags typed). `background.ts` justification updated; `embedDebug` added to `diggitTestHooks`.
- CSP `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'` in every mode.

E2E (`e2e/embed-spike.spec.ts`, headless Chromium, all six pass):

| Probe | Result |
|-------|--------|
| WASM q8 | backend wasm, `leaf-ir:q8:t1`, 768-d, unit norm, relevant > irrelevant |
| WebGPU | adapter with shader-f16 present headless; backend webgpu, `leaf-ir:fp16:t1` |
| Warm 32-doc batch | WebGPU 44-59 ms (540-731 docs/s), WASM 641-665 ms (48-50 docs/s) |
| Lost device | backend wasm, `leaf-ir:q8:t1`, space change announced |
| Offline | WASM probe succeeds |
| Unshipped model | closed kind `load` in about 0.4 s |

## Task 2 (auto): done, commit 6bb292d

- `verify-assets.mjs` (prefixes `build`, `build:e2e`, `verify:build`) fails with `Run pnpm models:fetch --ship leaf-ir && pnpm ort:copy`; it reads `SHIPPED_MODEL` from `config.ts` so 03-09's one-line change needs no edit here. Checked failing by moving `public/ort` aside.
- `assert-build.mjs` gains: exact CSP, ORT asyncify pair, exactly one `.wasm`, exactly one `assets/embed.worker-*.js`, `models/` limited to the shipped model's allow-listed files, total output size printed and capped at 150 MB (98.1 MB now), the `Blocked non-local fetch` guard required in the embed worker chunk (which stays out of the network-call regex), and `embed.debug` plus `debug.loseDevice` in HOOK_STRINGS. `pnpm verify:build` passes with no FAIL line.
- `03-SPIKE.md` records S1-S4 with the numbers above, the placement decision and the limits of the evidence.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Bundler emitted a second 27 MB wasm (research Pitfall 3 confirmed)**
- **Found during:** Task 1, first `pnpm build:e2e` (output 125.0 MB, `assets/ort-wasm-simd-threaded.asyncify-*.wasm` next to `ort/`).
- **Fix:** Vite resolve condition `onnxruntime-web-use-extern-wasm` in `wxt.config.ts`, which selects onnxruntime-web's external-wasm build. Output is 98.1 MB with one wasm. The condition list repeats Vite's defaults (`module`, `browser`, `development|production`) because a custom list replaces them and `vite` is not importable from the repo root under pnpm.
- **Files modified:** `wxt.config.ts`. **Commit:** 470a065.

**2. [Rule 1 - Bug] The Embedder's in-Worker WebGPU-to-WASM fallback cannot recover from a lost device**
- **Found during:** Task 1, the `loseDevice` probe. After `device.destroy()` the WASM retry fails with the WebGPU `Device was lost` error, and so does a fresh `init({ device: 'wasm' })` in the same Worker; webgpu-then-wasm without a loss works.
- **Fix:** the Worker flags a failed run that started on WebGPU with `restart: true`; the offscreen `embedCall` terminates the Worker, starts a new one on WASM q8, announces the new space and re-runs the call once. `src/embed/embedder.ts` (03-02) was not modified.
- **Files modified:** `src/embed/embed.worker.ts`, `src/entrypoints/offscreen/main.ts`. **Commit:** 470a065.

**3. [Plan extension, non-production seam only] `embed.debug` gained optional `model`, `keep`, and result fields `failure`, `spaceChanges`, `deviceDestroyed`**
- Needed to test the "missing local model" edge without deleting built files (`model: 'bge-small'` is not bundled), to read warm timings without re-initialising (`keep`), and to observe the space change. All are absent from production builds (asserted).

**4. [Spec correction] Vector size is 768, not 384**
- The plan's truth says "384-d"; leaf-ir is 768-d (03-02). The spec asserts `MODELS[SHIPPED_MODEL].dim`.

**5. Spike S1 branch not taken.** The plan's rule (WebGPU works on the offscreen main thread but not in the Worker, then STOP) did not trigger: it works in the Worker. No checkpoint was needed, and headed mode (`E2E_HEADED=1`) was supported but not required.

## Auth gates

None.

## Verification

- `pnpm exec vitest run tests/embed-env.test.ts`: 10 passed.
- `pnpm check`: lint, typecheck and 440 tests (30 files) pass.
- `pnpm build:e2e && pnpm exec playwright test e2e/embed-spike.spec.ts`: 6 passed, 0 skipped; output includes `backend: wasm ...`.
- `pnpm verify:build`: all asserts pass (CSP, one wasm, one embed worker, allow-listed models, 98.1 MB, no hook strings).
- `grep -c "wasm-unsafe-eval" .output/chrome-mv3-e2e/manifest.json` prints 1.
- Not run: the rest of the e2e suite (not touched by this plan); the previous suite still ran clean in `pnpm check` (unit level only).

## Known Stubs

None. The embed Worker is spawned at offscreen start but is initialised only by the non-production `embed.debug` seam in this plan; production wiring (backfill, query embedding) belongs to later plans, per the plan scope.

## Threat Flags

None new. T-03-04 and T-03-06 mitigated (env guard unit-tested, local wasmPaths, CSP and single-wasm asserted, offline e2e). T-03-07 mitigated (`assertOwn`, non-production registration, HOOK_STRINGS). T-03-08 mitigated (closed FailureKind only crosses the Worker boundary). T-03-SC: no package installed. Caveat recorded in 03-SPIKE.md: the e2e request recorder may not see offscreen-document traffic, so isolation rests on the guard, config, CSP and offline run.

## Handoff notes for later plans

- Route every vector-producing call through `embedCall` and store vectors under the `embedderId` on the reply; a lost device replaces the Worker and changes space mid-run.
- `makeBridge` is local to `src/entrypoints/offscreen/main.ts`; a later plan that needs it elsewhere should move it.
- Spike S5 (query latency during WASM backfill) is still open.

## Self-Check: PASSED

- Created files exist: `src/embed/env.ts`, `src/embed/embed.worker.ts`, `tests/embed-env.test.ts`, `e2e/embed-spike.spec.ts`, `scripts/verify-assets.mjs`, `03-SPIKE.md` (all in the two task commits).
- Commits 470a065 and 6bb292d are ancestors of HEAD.
