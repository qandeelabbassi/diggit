# Phase 3 Spike Record (S1 - S4)

Machine: Intel Mac (x86_64, Core i7-9750H), macOS, Playwright 1.64.1 with `channel: 'chromium'`, **headless**, extension built with `pnpm build:e2e`. Model: `onnx-community/mdbr-leaf-ir-ONNX` (LEAF, 768-d, measured in 03-02), ORT-web `1.31.0-dev.20260914`, transformers.js 4.3.1. Spec: `e2e/embed-spike.spec.ts` (six tests, all pass; none skipped).

All timings below are `performance.now()` around one `embedDocs` call in the offscreen embed Worker, as returned by the non-production `embed.debug` seam. They are single-machine, few-sample numbers: use them to choose between options, not as a benchmark.

## S1 - Does inference run in a Worker inside the offscreen document, and on which backends?

**Result: yes on both backends. WebGPU fp16 works inside the Worker in headless Chromium on this machine, so no placement checkpoint was needed.**

| Check | Result |
|-------|--------|
| `navigator.gpu` from an extension page (secure context) | adapter present, `shader-f16` present (headless) |
| `device: 'webgpu'` in the embed Worker | backend `webgpu`, embedderId `leaf-ir:fp16:t1`, vectors rank relevant > irrelevant |
| `device: 'wasm'` | backend `wasm`, embedderId `leaf-ir:q8:t1`, 768-d, unit norm (dot with self within 1e-3 of 1) |
| Headed run (`E2E_HEADED=1`) | not needed: headless already has an adapter. Not run. |

Note: probing `navigator.gpu` from `about:blank` reports "missing" because it is not a secure context. The first draft of the spec did that and wrongly expected a fallback; the final spec probes from `chrome-extension://<id>/offscreen.html`.

Throughput, 32 texts per batch (the batch size the backfill plan will use for WebGPU), fresh session ("cold", includes shader/graph warm-up) versus the same session on a second identical batch ("warm"):

| Backend | cold 32 | warm 32 | single sentence |
|---------|---------|---------|-----------------|
| WASM q8, 1 thread | 788-823 ms (39-41 docs/s) | 641-665 ms (48-50 docs/s) | 20-21 ms |
| WebGPU fp16 | 290-423 ms (76-110 docs/s) | 44-59 ms (**540-731 docs/s**) | 18-113 ms (first calls on a new shape are slower) |

Reading: warm WebGPU is roughly 11-15x WASM, in line with STACK.md (about 13x). The WASM figure is somewhat above STACK.md's 30-37 docs/s for the 384-d models even though leaf-ir is 768-d, which is within run-to-run noise on this machine. A 50k backfill extrapolates to about 1.5-2 minutes on WebGPU and about 17 minutes on WASM at the warm rates (not measured end to end here). A single WASM query embedding (about 20 ms) is comfortably inside the 50 ms single-query gate.

**Placement decision: keep the Embedder in a module Worker spawned by the offscreen document** (`src/embed/embed.worker.ts`). Hosting it on the offscreen main thread (option b in the plan) is not needed.

## S2 - Does the bundle carry exactly one wasm, with no CDN reference?

First build (before any config change) **failed the expectation**: Vite emitted a second copy, `assets/ort-wasm-simd-threaded.asyncify-<hash>.wasm` (26.86 MB), because `onnxruntime-web/webgpu` resolves by default to `ort.webgpu.bundle.min.mjs`, which inlines the emscripten glue and references the wasm with `new URL(..., import.meta.url)`. Total output was 125.0 MB. This is research Pitfall 3, confirmed.

Fix (no new dependency): `wxt.config.ts` adds the resolve condition `onnxruntime-web-use-extern-wasm` (declared in onnxruntime-web's own `exports`), which selects `ort.webgpu.min.mjs`, the build that loads its runtime from `wasmPaths`. A custom `resolve.conditions` replaces Vite's defaults, so `module`, `browser` and `development|production` are listed explicitly.

After the fix, production build (`pnpm verify:build`):

| Item | Value |
|------|-------|
| `.wasm` files in output | 1 (`ort/ort-wasm-simd-threaded.asyncify.wasm`) |
| `assets/embed.worker-*.js` | 1 (about 539 kB) |
| `ort/` | asyncify `.mjs` (53 kB) + `.wasm` (26.9 MB) |
| `models/` | only `onnx-community/mdbr-leaf-ir-ONNX`, 7 allow-listed files (q8 23 MB, fp16 46 MB, tokenizer, configs) |
| Total output | 98.1 MB (budget 150 MB, asserted) |
| CSP | exactly `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`, asserted |
| `web_accessible_resources` | absent, asserted |
| Embed worker chunk | contains `Blocked non-local fetch`, asserted; exempt from the network-call regex |
| `embed.debug` / `debug.loseDevice` / `diggitTestHooks` | absent from every built script, asserted (HOOK_STRINGS) |

## S3 - Node eval host numbers (from 03-02, WASM q8, one thread, same machine)

Recorded here for the placement/latency comparison; these are Node numbers, not the gate. Source: 03-02-SUMMARY.md.

| Model | dim | load | query | cosine relevant / irrelevant |
|-------|-----|------|-------|------------------------------|
| leaf-ir | 768 | about 1.1 s | about 100 ms (includes warm-up) | 0.444 / 0.054 |
| bge-small | 384 | about 0.6 s | about 53-106 ms | 0.777 / 0.312 |
| granite | 384 | about 0.7 s | about 39 ms | 0.864 / 0.652 |
| reranker | n/a | about 0.3 s | 2 pairs about 70 ms | -4.80 / -11.36 |

The Node host runs the browser build of transformers.js on ORT-web WASM (onnxruntime-node has no darwin/x64 binding), so its vectors should equal the extension's WASM q8 vectors. Browser WASM single-query latency measured here (about 20 ms warm) is lower than the Node first-call figures because those include warm-up.

The cross-backend parity question (fp16 WebGPU versus q8 WASM, same space or not) is 03-10's. This plan keeps them as separate embedder spaces (`leaf-ir:fp16:t1` versus `leaf-ir:q8:t1`) as 03-02 set up.

## S4 - Backend order, fallback and device loss

| Scenario | Observed |
|----------|----------|
| Init order | WebGPU fp16 first when an adapter with `shader-f16` exists, otherwise WASM q8 (`Embedder.init`). With `device: 'webgpu'` and no adapter the init falls back to WASM. The no-adapter branch is covered by the Embedder logic and was not exercised end to end here because this machine has an adapter. |
| Forced device loss (`device.destroy()` on `env.backends.onnx.webgpu.device` after a WebGPU session exists) | The next `session.run` throws `failed to call OrtRun() ... webgpu ... BufferManager::Download ... The Device was lost before mapping was resolved`. |
| Recovery inside the same Worker | **Does not work.** The Embedder's own fallback loads a WASM session, but any run then fails with the same WebGPU error, and so does a fresh `init({ device: 'wasm' })`. After a destroyed device the ORT runtime in that Worker is unusable even for WASM sessions. A plain webgpu-to-wasm switch without a loss is fine (checked: webgpu, then wasm, both succeed in one Worker). |
| Fix adopted | The Worker marks a failed run that started on WebGPU with `restart: true`. The offscreen main thread (`embedCall`) terminates that Worker, starts a fresh one, initialises it on WASM q8, announces the new embedder space, and re-runs the call once. |
| After the fix | `loseDevice: true` returns backend `wasm`, embedderId `leaf-ir:q8:t1`, `spaceChanges` contains `leaf-ir:q8:t1`, vectors 768-d. |
| Missing local model (`model: 'bge-small'`, not bundled) | closed failure kind `load` after about 0.3-0.5 s (well inside the 20 s watchdog); no fallback loop; nothing downloaded (`allowRemoteModels` false plus the origin guard). |
| Offline (`context.setOffline(true)`) | the WASM probe still succeeds (about 0.2-0.3 s). |

Limits of this evidence, stated plainly:

- The loss is **simulated** with `device.destroy()`. A real GPU process crash or driver reset was not reproduced; it should surface through the same `OrtRun` failure path, but that is an inference.
- The spec records requests to non-extension URLs through `context.on('request')`. I did not verify that Playwright reports requests made by the offscreen document or its Worker, so "no request left the extension" is enforced by the unit-tested `env.fetch` origin guard, `allowRemoteModels = false`, the extension CSP and the successful offline run, not by that recorder alone.
- After a restart the replacement Worker stays on WASM q8 for the rest of the offscreen document's life; retrying WebGPU later is a later-plan policy choice.

## S5 - Query-embed latency while a WASM backfill runs (measured in 03-05)

`e2e/semantic.spec.ts` "spike S5": the 10,000-item demo library, an embed Worker forced onto WASM q8 through `embed.debug` (its init starts the backfill, batch size 8, shrinking to 4 for 1.5 s after each query), then 24 distinct 3+ character queries typed 800 ms apart through the search field while the backfill keeps running. The latency is the embed Worker's time from receiving `embedQuery` to posting the vector (the Worker reports `backfilling: running` with each timing; only samples taken during a backfill are counted).

| Run | n | p50 | p95 | max |
|-----|---|-----|-----|-----|
| 1 (machine load average about 10) | 24 | 14 ms | 14 ms | 15 ms |
| 2 (machine load average about 45, other agents running) | 24 | 22 ms | 29 ms | 44 ms |

Both p95 values are far below the 150 ms threshold in 03-RESEARCH Pattern 2, so the remedy (a second, query-only embed Worker) is NOT needed for the shipped design: queries wait for at most the batch in flight, and the backfill starts no new batch while a query is pending. Limits: 24 samples per run on one machine, a query vector only (the search and fusion legs are measured by 03-01 and 03-08); a heavier text length mix than the synthetic demo library could lengthen a WASM batch.

## Decisions carried forward

1. Embed Worker lives in the offscreen document (S1).
2. Size vector memory from `MODELS[key].dim` (768 for leaf-ir), never a literal (03-02).
3. The offscreen main thread must route every embed call through `embedCall` so a lost device is recovered by a Worker restart plus a space change (S4). Later plans that store vectors must use the `embedderId` carried on each reply, not a cached one.
4. A WebGPU backfill is fast enough (hundreds of docs/s warm) that WASM fallback speed (about 50 docs/s) is the case to design progress UI and query priority around (spike S5 in 03-RESEARCH, not part of this plan).
