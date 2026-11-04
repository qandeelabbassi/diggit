# Phase 3: Half-Memory Search - Research

**Researched:** 2026-11-05
**Domain:** On-device embeddings (transformers.js 4 + ONNX Runtime Web in an MV3 offscreen document), hybrid keyword + vector search, Node-side retrieval evaluation
**Confidence:** MEDIUM. Model repos, file sizes, pooling and the existing code are verified. The embed-Worker-inside-offscreen runtime path is NOT verified in this session (a coordinator rule forbade installing or running anything), so it is gated behind a Wave 0 spike with explicit pass criteria.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Half-memory test set (QUAL-01)
- Corpus: the user's real Reddit library, exported via a dev-only "export library" test hook (guarded like other test hooks, never in production) into a gitignored `eval/local/` folder. Item data is never committed.
- Queries: the user writes 40-100 queries from memory in a local JSON file (`query` -> expected item id(s)). A dev-only helper lists items so the user can copy ids. Claude does NOT draft queries (drafted queries mirror item wording and inflate scores).
- Runner: a Node script `pnpm eval` that uses the same tokenizer, fusion code and model files as the extension (WASM q8 path). It reports top-3 hit rate, top-10 hit rate and MRR. It includes a one-time parity check that browser WebGPU fp16 results overlap Node results by at least 90% top-10.
- Cadence: run by hand on every search change. Not part of `pnpm check` (local-only data). Results go to a committed summary table: numbers only, no item text or queries.

#### Model choice and packaging (QUAL-02, EMB-01)
- Candidates: `onnx-community/mdbr-leaf-ir-ONNX` (23 MB q8), `Xenova/bge-small-en-v1.5` (34 MB q8), and `granite-embedding-small-english-r2` (52 MB q8) as the larger model. All three are bundleable.
- Selection rule: highest top-3 hit rate wins, unless it beats a smaller or faster model by fewer than 3 points, in which case the smaller one ships. Single-query embedding latency must be <=50 ms on WASM.
- Ship only the winner: q8 (WASM) + fp16 (WebGPU) + the ORT asyncify mjs/wasm runtime in `public/`. `allowRemoteModels = false`, local `wasmPaths`, `wasm-unsafe-eval` in the extension_pages CSP. Nothing downloaded at runtime.
- WebGPU first. On init failure or device loss, fall back to WASM q8 and keep going. Every vector is tagged with `embedderId` (model + dtype family). Spaces are never mixed in one scan. Re-embed on a backend switch only if the eval overlap check shows fp16 and q8 spaces differ meaningfully; otherwise both dtypes share one embedderId space.

#### Semantic indexing and fusion (QUAL-03, QUAL-04, QUAL-05, SRCH-03, SRCH-04)
- Embedded text: a context line `Reddit · r/{subreddit} · u/{author}`, then title, then body, truncated to the model's 256-token window. Placeholders (`[removed]`, `[deleted]`, `[Private video]`, `[Deleted video]`, empty) are stripped. An item with no real text left gets no vector, so it can never be a meaning match.
- Layout: a separate embed Worker inside the offscreen document (so embedding batches never block queries). The flat Float32Array vector scan lives in the existing search Worker. Vectors are stored in a new Dexie `embeddings` table (item id, embedderId, Float32Array) via a version upgrade. Backfill runs newest first, in length-bucketed batches, is resumable, and pauses or shrinks batches while the user is typing (query embedding gets priority).
- Fusion: own RRF (k=60) with keyword/meaning weights and a semantic similarity floor tuned on the test set. Keyword results return first (<=100 ms at 10k). Meaning results merge in with one re-render when they arrive. 1-2 character queries stay keyword-only.
- Re-ranker trial: a cross-encoder `ms-marco-MiniLM-L-6-v2` (~23 MB q8) re-ranks the top 20. It ships if top-3 hit rate improves >=5 points AND the full merged + re-ranked list arrives within 300 ms p50 at 10k items on WASM (a total budget, not an add-on cap). **If it clearly improves results but exceeds 300 ms, do not drop it silently: stop and present the quality and latency numbers to the user to decide.** The pipeline keeps a re-rank slot (no-op when not shipped) either way.

#### Search page (SRCH-05, SRCH-07)
- Meaning-only matches get a small shadcn `Badge` (secondary) "Similar in meaning" in the row's meta line next to the platform. Keyword matches keep their highlights and get no badge.
- Progress lives in the existing status line under the search field: "Semantic index 340 / 1,200 · on-device (WebGPU)". It is shown only while building or on error. When done, the line collapses to the normal count line, and model status moves to a tooltip on an info icon.
- Model load failure: keyword search keeps working; the status line says "Meaning search unavailable: {reason}" with a Retry button. Covered by tests.
- When meaning results arrive: a single swap with no animation, scroll stays at top, keyboard focus stays on the same item id if it is still present, and nothing re-renders if the merged order is unchanged.

### Claude's Discretion
- Dexie schema details for `embeddings` (chunked vs per-item rows), message names, worker file layout, batch sizes, the eval file format, and how the benchmark scripts measure 10k/50k latency (synthetic generator from Phase 1).

### Deferred Ideas (OUT OF SCOPE)
- Chunked embeddings for long items (consider if eval shows long-post recall problems).
- Larger or multilingual models (EmbeddingGemma, multilingual-e5) as an optional download in a later version.
- User API-key embeddings and provider switching (Phase 6, EMB-02/03).
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| SRCH-02 | Find an item by describing it in different words (meaning search) | Embedder module, bundled model, flat scan, query-prefix rules per model (Standard Stack, Patterns 1-3) |
| SRCH-03 | Keyword and meaning matches in one ranked list | RRF fusion with weights + floor (Pattern 4); `meaningOnly` set in the response (Pattern 5) |
| SRCH-04 | Keyword ~100 ms at 10k, meaning merges shortly after; benchmarked at 10k and 50k | Two-stage protocol (Pattern 5); Node microbench + Playwright run with synthetic vectors (Validation) |
| SRCH-05 | Keyword works while indexing; "semantic index N / M" + model status | Resumable backfill, status protocol, `m` excludes placeholders (Patterns 2, 6) |
| SRCH-07 | Why-matched: highlights or "similar in meaning" badge | `meaningOnly` = in meaning results and not in the full keyword id set (Pattern 5) |
| EMB-01 | Embeddings on device, bundled model, nothing downloaded | Model fetch-at-build script, local paths, CSP, env guards, assert-build, offline test (Patterns 1, 7; Security) |
| QUAL-01 | 40-100 real queries, top-3 / top-10 / MRR, data never committed | Vitest-based `pnpm eval` runner, local file formats, parity check (Pattern 8) |
| QUAL-02 | Choose default model among 2-3 candidates | Candidate table with verified sizes, pooling, prefixes; selection function (Standard Stack, Pattern 8) |
| QUAL-03 | Tune merge weights and similarity floor on the test set | Grid sweep with held-out split, negative queries (Pattern 8) |
| QUAL-04 | Trial an on-device re-ranker; re-rank slot either way | Cross-encoder facts, latency estimate, `Reranker` slot interface (Pattern 9) |
| QUAL-05 | Embedded text includes context; skips placeholders | `buildEmbedText` pure function, placeholder set, field-shape differences between real and demo items (Pattern 3) |
</phase_requirements>

## Summary

The phase is four pieces of engineering and one measurement exercise. Engineering: (1) an `Embedder` module around `@huggingface/transformers` that runs in a module Worker inside the existing offscreen document, loads the model and ORT runtime only from extension-local files, prefers WebGPU fp16 and falls back to WASM q8; (2) a backfill loop that reconciles Dexie items against a new `embeddings` table and posts vectors on to the search Worker; (3) a flat `Float32Array` vector index plus RRF fusion inside the existing search Worker, behind the existing `SearchEngine` seam, with a two-request protocol (keyword first, merged second); (4) the UI pieces already specified in 03-UI-SPEC.md. Measurement: a Vitest-driven `pnpm eval` that runs the SAME `buildEmbedText`, tokenizer, `KeywordEngine`, vector index and fusion modules in Node against the user's exported library.

The riskiest part is not the search maths, which is small and measured in the prior stack research (flat scan 8 ms at 10k, 40-46 ms at 50k [CITED: STACK.md first-party spike]). It is the runtime plumbing: STACK.md verified transformers.js 4.3.1 inside a real MV3 offscreen document, but only on the offscreen main thread, and explicitly lists "Worker placement" as the first thing to confirm. This session could not install or run anything, so the Worker placement, WebGPU-in-Worker, the Vite/rolldown handling of onnxruntime-web, and Node `onnxruntime-node` under Vitest are all written up as a Wave 0 spike with pass/fail criteria. The Embedder is designed to be host-agnostic (Worker or offscreen main thread) so a failed spike degrades one file, not the architecture.

Four findings the planner must act on: (a) in a Worker, transformers.js 4.3.1 defaults to `allowLocalModels=false` and, unless `env.useWasmCache=false`, turns the ORT `.mjs` into a `blob:` URL that the MV3 CSP will block; (b) the Xenova bge-small model card says `pooling: 'mean'` but the model's own sentence-transformers config says CLS pooling, so use CLS; (c) leaf-ir and Granite ship ONNX with external-data `_data` files and a built-in `sentence_embedding` output (pooling and the Dense layer are inside the graph), so use `AutoModel` + `AutoTokenizer`, not the `feature-extraction` pipeline; (d) the cross-encoder re-ranker will very likely miss the 300 ms budget on WASM (20 pairs at the measured 30-37 docs/s is about 0.55-0.65 s), so plan for the "stop and ask the user" branch, with the numbers pre-computed by the eval script.

**Primary recommendation:** Spike the embed Worker first (Wave 0, one plan, hard pass/fail), build pure modules (`embed-text`, `vector-index`, `fusion`, `eval-metrics`) test-first in Node in parallel, wire the runtime second, and run the model/weights/floor/re-ranker decisions only after the user supplies the query file (a blocking human task the plan must schedule explicitly).

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Embedding inference (docs + query) | Offscreen document → embed Worker | — | Only context with Workers/WebGPU/WASM and no 30 s lifetime; SW cannot host ORT (STACK.md) |
| Backfill scheduling, resume | Embed Worker (reads/writes Dexie) | Offscreen main (relay, activity hints) | Dexie is shared across contexts; the Worker already hosts the search index the same way |
| Vector store (durable) | IndexedDB via Dexie `embeddings` | — | Source of truth; search structures are derived and rebuilt |
| Vector scan + RRF fusion + meaning-only set | Search Worker (offscreen) | — | Already owns the keyword index; keeps scan off the main thread |
| Two-stage response orchestration | Offscreen main thread (relay) | Page (`useSearch`) | Page needs two replies per query; `@webext-core/messaging` is request/reply, so two requests |
| Model / ORT file hosting | Extension package (`public/models`, `public/ort`) | Fetch script at dev/CI time | No runtime download; same files used by Node eval |
| Why-matched badge, status line | Page (React) | — | Presentational per 03-UI-SPEC |
| Eval runner | Node (Vitest, `onnxruntime-node`) | Playwright (parity check only) | Real data never leaves the machine; shares source modules |
| Library export / import for eval | Page test hooks (non-production) | — | Page has Dexie access; hook guarded by `MODE !== 'production'` |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| @huggingface/transformers | 4.3.1 (exact pin) | Tokenizer + model session in browser and Node | Chosen and spiked in STACK.md; `latest` is 4.3.2 (see below) [VERIFIED: npm registry, `npm view` this session] |
| onnxruntime-web | 1.31.0-dev.20260914-8d85527a0 (transitive; same in 4.3.1 and 4.3.2) | WASM + WebGPU runtime | Pulled by transformers.js; do not float [VERIFIED: npm registry, `npm view @huggingface/transformers dependencies`] |
| onnxruntime-node | 1.30.0 (transitive) | Node-side inference for `pnpm eval` | Pulled by transformers.js [VERIFIED: npm registry] |
| minisearch, dexie, zod, @webext-core/messaging | existing pins | Keyword leg, storage, validation, messaging | Already in `package.json` [VERIFIED: package.json] |
| vitest | 5.0.5 (existing) | Also hosts `pnpm eval` (second config) | Gives `@/` aliases and TS with zero new dependency (see Pattern 8) |

No other new npm dependency is needed: own vector index, own RRF, own metrics, Vitest as the eval runner, `node:fs`/`fetch` in a plain `.mjs` script for model download.

**transformers.js 4.3.1 vs 4.3.2.** 4.3.2 (released 28 Oct) lists one relevant fix: "external data download failure no longer hangs from_pretrained" (#1804), plus `getSupportedDevices()` exposed under `env.backends.onnx` [CITED: github.com/huggingface/transformers.js/releases]. Both depend on the identical onnxruntime-web build. Recommendation: pin **4.3.1** (the spike-verified version) and wrap every `from_pretrained` in a 20 s watchdog (`Promise.race`) so a hang becomes the "model didn't load" state; treat the 4.3.2 bump as an optional follow-up after the Wave 0 spike passes on 4.3.1.

### Embedding model candidates (verified file layouts)

All three were read from the Hugging Face tree API this session. Bytes are verbatim from the API. [VERIFIED: huggingface.co/api/models/<repo>/tree/main?recursive=true]

| Property | `onnx-community/mdbr-leaf-ir-ONNX` | `Xenova/bge-small-en-v1.5` | `onnx-community/granite-embedding-small-english-r2-ONNX` |
|----------|-----------------------------------|----------------------------|-----------------------------------------------------------|
| Pinned revision (repo sha) | `c3b74d66ba58329ddf06bfa8f807c4076702f2e9` | `ea104dacec62c0de699686887e3f920caeb4f3e3` | `1dc7835ba0cb9c76a3618d0bf0c427c97671b3c8` |
| q8 file(s) (`dtype: 'q8'`) | `onnx/model_quantized.onnx` 220597 + `onnx/model_quantized.onnx_data` 22954752 | `onnx/model_quantized.onnx` 34014426 | `onnx/model_quantized.onnx` 598902 + `onnx/model_quantized.onnx_data` 51885568 |
| fp16 file(s) | `onnx/model_fp16.onnx` 100962 + `onnx/model_fp16.onnx_data` 45679104 | `onnx/model_fp16.onnx` 66749212 | `onnx/model_fp16.onnx` 200792 + `onnx/model_fp16.onnx_data` 97402880 |
| Tokenizer / config | `tokenizer.json` 533808, `tokenizer_config.json` 1463, `config.json` 828 | `tokenizer.json` 711396, `tokenizer_config.json` 366, `config.json` 683 | `tokenizer.json` 2128614, `tokenizer_config.json` 20839, `config.json` 1526 |
| External data | yes (`config.json` has `transformers.js_config.use_external_data_format` for `model.onnx`, `model_fp16.onnx`, `model_quantized.onnx`, `model_q4.onnx`, `model_q4f16.onnx`, each `1`) | no | yes (same block) |
| Architecture | BERT, 6 layers, 384-d, 512 positions | BERT (MiniLM-class, 384-d), 512 | ModernBERT, 12 layers, 384-d, 8192 positions, 47M params |
| Pooling (source model) | mean + Dense + Normalize (`modules.json`: Pooling, Dense, Normalize) | **CLS** + Normalize | **CLS**, no Normalize module |
| ONNX output to use | `sentence_embedding` (README uses `const { sentence_embedding } = await model(inputs)`) | only `last_hidden_state`: take token 0, then L2-normalize in code | `sentence_embedding`, then normalize (README calls `.normalize()`) |
| Query prefix | `Represent this sentence for searching relevant passages: ` (docs unprefixed) | same string (docs unprefixed) | none shown in README |
| Ship size (q8+fp16+tokenizer+config) | about 69.5 MB; with ORT asyncify (26.9 MB) about **96.4 MB** | about 101.5 MB; with ORT about **128.4 MB** | about 152.2 MB; with ORT about **179.1 MB** |
| Reported BEIR nDCG@10 | 53.55 (vendor) [CITED: huggingface.co/MongoDB/mdbr-leaf-ir] | 51.65 [CITED: same page] | 50.9 [CITED: granite README table] |

Evidence for the pooling row: `MongoDB/mdbr-leaf-ir/modules.json` lists Transformer, Pooling (`1_Pooling`), Dense (`2_Dense`), Normalize; its `1_Pooling/config.json` has `"pooling_mode_mean_tokens": true`. `BAAI/bge-small-en-v1.5/1_Pooling/config.json` has `"pooling_mode_cls_token": true` and `modules.json` includes `sentence_transformers.models.Normalize`. `ibm-granite/granite-embedding-small-english-r2/1_Pooling/config.json` has `"pooling_mode_cls_token": true`. [VERIFIED: raw files fetched from huggingface.co this session.]

**Trap:** the `Xenova/bge-small-en-v1.5` model card example uses `pooling: 'mean'`. The base model is CLS-pooled. Use CLS; a wrong pooling still "works" and silently loses quality, which would unfairly sink bge-small in the eval. Put pooling in a per-model config constant and unit-test it against the table above.

**Package-size note.** STACK.md says keep the package under about 150 MB (the Web Store limit itself was never verified). Granite (about 179 MB) exceeds that budget regardless of quality, and ModernBERT with fp16 on WebGPU is an untested path in ORT-web [ASSUMED]. If Granite wins on quality by 3+ points, the user should decide knowingly; surface the size in the results table.

Tokenizer length: `max_seq_length` is 512 for leaf-ir (`sentence_bert_config.json`) and for bge-small, 8192 for Granite. CONTEXT locks 256 tokens; apply `truncation: true, max_length: 256` to every model so comparisons are fair and speed is bounded.

### Re-ranker candidate
| Property | `Xenova/ms-marco-MiniLM-L-6-v2` |
|----------|--------------------------------|
| Revision | `a09144355adeed5f58c8ed011d209bf8ee5a1fec` |
| Files | `onnx/model_quantized.onnx` 23143499 (q8), `onnx/model_fp16.onnx` 45609313, `tokenizer.json` 711396, `config.json` 824 (`BertForSequenceClassification`, single label `LABEL_0`) |
| Usage | `AutoModelForSequenceClassification` + `AutoTokenizer`, `tokenizer([query,...], { text_pair: [doc,...], padding: true, truncation: true })`, score = output logits (higher is more relevant) [CITED: huggingface.co/Xenova/ms-marco-MiniLM-L-6-v2 README] |
| Caveat | Trained on MS MARCO web-search passages, not Reddit chatter; gain on this corpus is unknown until measured |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Vitest as eval runner | `tsx` / `node --experimental-strip-types` | Needs a new dependency (tsx) or fails on the `@/` alias and extensionless imports; engines allows Node 22.12 where type stripping is not unflagged |
| `AutoModel` + `AutoTokenizer` | `pipeline('feature-extraction')` | Pipeline pools `last_hidden_state` itself and cannot apply leaf-ir's Dense layer; fine for bge-small only |
| Per-item `embeddings` rows | 1000-vector chunk rows | Chunks read 3x faster (0.29 s vs 0.9 s at 50k) [CITED: STACK.md]; start per-item (simple deletes/resume), revisit only if cold start misses budget |

**Installation (executor, after the SUS checkpoint below):**
```bash
pnpm add --save-exact @huggingface/transformers@4.3.1
```
Models and ORT files are NOT npm packages; they come from `scripts/fetch-models.mjs` and `scripts/copy-ort.mjs` (Pattern 7).

**Version verification.** `npm view @huggingface/transformers version` returned `4.3.2` as `latest` (modified 2026-10-30) with dist-tag `next: 4.4.0-next.0`; `npm view @huggingface/transformers@4.3.2 dependencies` shows `onnxruntime-web 1.31.0-dev.20260914-8d85527a0`, `onnxruntime-node 1.30.0`, `sharp ^0.35.4`, `@huggingface/jinja ^0.5.10`, `@huggingface/tokenizers ^0.2.0`. [VERIFIED: npm registry, this session]

## Package Legitimacy Audit

Run: `gsd_run query package-legitimacy check --ecosystem npm @huggingface/transformers onnxruntime-node`.

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| @huggingface/transformers | npm | years (latest published 2026-10-27) | about 5.06M/wk | github.com/huggingface/transformers.js | SUS (reason `too-new`: the check keys on the latest version's publish date) | Flagged: well-known package, signal is only the recent patch release; planner adds `checkpoint:human-verify` before install and pins 4.3.1 |
| onnxruntime-node (transitive) | npm | years (latest 2026-10-26) | about 9.64M/wk | github.com/Microsoft/onnxruntime | SUS (`too-new`); has `postinstall: node ./script/install` | Flagged: transitive only, never bundled into the extension; see pnpm note |
| onnxruntime-web (transitive, dev build) | npm | — | — | github.com/microsoft/onnxruntime | not checked individually | Version is fixed by transformers.js; verify the lockfile resolves exactly `1.31.0-dev.20260914-8d85527a0` |

**Packages removed due to SLOP verdict:** none.
**Packages flagged as suspicious [SUS]:** `@huggingface/transformers`, `onnxruntime-node`. The planner inserts a `checkpoint:human-verify` before the install task. The package name came from CONTEXT/STACK (user-confirmed decision), not from search, so the name itself is not in doubt; the checkpoint is for the recency flag.

**pnpm lifecycle scripts:** pnpm 10 does not run dependency install scripts unless approved. `onnxruntime-node` declares `postinstall: node ./script/install` [VERIFIED: `npm view onnxruntime-node@1.30.0 scripts.postinstall`]. Its unpacked size is 301,068,136 bytes, which suggests prebuilt binaries ship inside the tarball (so the script is likely a no-op or an optional CUDA download) [ASSUMED]. Do not add it to `onlyBuiltDependencies` unless Wave 0 shows `pnpm eval` cannot load the native binding. Disk note: this machine shows about 12 GiB free; node_modules plus candidate models (about 330 MB under `eval/models/`) fit.

## Architecture Patterns

### System Architecture Diagram

```
                        ┌──────────────────────── app.html (page) ────────────────────────┐
 keystroke ───────────► │ useSearch: sendMessage('search.query')   ──(1) keyword reply────►│ render list
                        │            sendMessage('search.semantic') ─(2) merged reply─────►│ one swap (if changed)
                        │ useSemanticStatus ◄── 'embed.status' poll / liveQuery             │
                        └────────────┬───────────────────────▲─────────────────────────────┘
                                     │ chrome.runtime msgs   │
                  ┌──────────────────▼───────────────────────┴───────────────────────────┐
                  │ offscreen document main thread (owns chrome.runtime; relay only)     │
                  │   search.query ───────────────► search Worker  (keyword, cached)     │
                  │   search.semantic ─► embed Worker (embedQuery, HIGH priority) ─┐     │
                  │                         ▲                                      │vec  │
                  │            activity hint│(typing → shrink/pause backfill)      ▼     │
                  │   vectors (transfer) ◄──┴── embed Worker ──────────► search Worker   │
                  └──────┬───────────────────────────┬────────────────────────┬──────────┘
                         │                           │                        │
        ┌────────────────▼──────────┐   ┌────────────▼───────────┐   ┌────────▼─────────────────┐
        │ embed Worker              │   │ Dexie (IndexedDB)       │   │ search Worker            │
        │  Embedder: init(webgpu    │◄─►│ items, meta(seq),       │◄─►│  KeywordEngine (MiniSearch)│
        │  fp16 → wasm q8),         │   │ embeddings(id, embedderId│  │  VectorIndex (Float32Array)│
        │  backfill loop, reconcile │   │  vec, srcDate)          │   │  fuse(RRF, floor, weights)│
        │  (items vs embeddings)    │   └─────────────────────────┘   │  Reranker slot (no-op)   │
        └───────────┬───────────────┘                                  └──────────────────────────┘
                    │ local files only (chrome-extension://…/models, /ort)
        public/models/<hf-id>/…   public/ort/ort-wasm-simd-threaded.asyncify.{mjs,wasm}
```

Primary trace: a keystroke produces request (1); the search Worker answers from MiniSearch in 2-60 ms and caches `{query, allKeywordIds, terms}`. Request (2) asks the offscreen to embed the query (embed Worker, priority over backfill), scan the vector matrix, fuse with the cached keyword result and return `{ids, terms, meaningOnly}`. The page applies it only if `queryId` is still current and the id/badge/total signature differs from what is on screen.

### Recommended Project Structure
```
src/
├── embed/
│   ├── config.ts          # MODEL_ID, MODEL_LABEL, EMBEDDER_ID, DTYPE map, POOLING, QUERY_PREFIX, MAX_TOKENS, TEXT_VERSION, failure-kind → reason map
│   ├── embed-text.ts      # buildEmbedText(item): string | null  (pure, shared with eval)
│   ├── embedder.ts        # class Embedder { init(), embedDocs(), embedQuery(), dispose() }  host-agnostic (Worker or main thread)
│   ├── env.ts             # configureTransformersEnv(env, baseUrl) — the only place env.* is set (unit-testable)
│   ├── embed.worker.ts    # module Worker: message wrapper + backfill loop + reconcile
│   └── failure.ts         # classify(error) → 'load' | 'oom' | 'lost' | 'other'
├── search/
│   ├── engine.ts          # + HybridEngine composing KeywordEngine, VectorIndex, fuse, Reranker
│   ├── vector-index.ts    # flat Float32Array matrix (pure)
│   ├── fusion.ts          # rrf(), floor, weights (pure)
│   ├── rerank.ts          # Reranker interface + noopReranker
│   └── search.worker.ts   # + 'vectors', 'semantic', 'embedStatus' messages
├── db/db.ts               # + version(3) embeddings table
└── lib/test-hooks.ts      # + exportLibrary, importLibrary, failEmbed, holdSemantic, seedVectors (non-production)
scripts/
├── fetch-models.mjs       # pinned revisions + sha256 check → eval/models/ and public/models/<winner>
├── copy-ort.mjs           # asyncify mjs/wasm → public/ort/
eval/
├── run.eval.ts            # the pnpm eval entry (any *.eval.ts is picked up by vitest.eval.config.ts), see Pattern 8
├── RESULTS.md             # committed, numbers only
├── queries.example.json   # fake data showing the format
└── local/                 # gitignored: library.json, queries.json, vectors cache
vitest.eval.config.ts
```

### Pattern 1: Embedder + env configuration (the load-bearing runtime facts)

**What:** One module sets every transformers.js/ORT switch; nothing else touches `env`.

Facts read from `transformers.web.js` 4.3.1 source this session (before the no-install rule; the scratch copy has not been used since): `allowLocalModels: !(IS_BROWSER_ENV || IS_WEBWORKER_ENV || IS_DENO_WEB_RUNTIME)` so it is **false in a Worker**; `allowRemoteModels: true`, `localModelPath`, `useBrowserCache: IS_WEB_CACHE_AVAILABLE`, `useWasmCache: IS_WEB_CACHE_AVAILABLE || IS_FS_AVAILABLE`, `fetch: DEFAULT_FETCH`; and when `ONNX_ENV.wasm.wasmPaths` is unset the library assigns `https://cdn.jsdelivr.net/npm/onnxruntime-web@${version}/dist/` with the `.asyncify` suffix. With a `wasmPaths` object and `useWasmCache` true it fetches the wasm into an ArrayBuffer and, unless `IS_CHROME_AVAILABLE` (`typeof chrome.runtime.id === "string"`), turns the `.mjs` factory into a `blob:` URL. Extension Workers have no `chrome` global [ASSUMED], so in the embed Worker that blob path would be taken and `import()` of a `blob:` URL is not allowed by the MV3 `extension_pages` policy [ASSUMED]. Hence `useWasmCache = false`.

```ts
// src/embed/env.ts
// Source: transformers.web.js 4.3.1 env block (verified this session); ORT env flags per
// https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html
import type { env as TjsEnv } from '@huggingface/transformers';

export function configureTransformersEnv(env: typeof TjsEnv, baseUrl: string): void {
  const base = new URL(baseUrl); // e.g. new URL('/', self.location.href)
  env.allowLocalModels = true;
  env.allowRemoteModels = false;               // a missing local file is an error, never a download
  env.localModelPath = new URL('models/', base).href;
  env.useBrowserCache = false;                 // do not copy 46 MB of local model into Cache Storage
  env.useWasmCache = false;                    // avoid the blob: factory path (CSP)
  const ort = env.backends.onnx as { wasm: { wasmPaths: unknown; numThreads: number; proxy: boolean } };
  ort.wasm.wasmPaths = {
    mjs: new URL('ort/ort-wasm-simd-threaded.asyncify.mjs', base).href,
    wasm: new URL('ort/ort-wasm-simd-threaded.asyncify.wasm', base).href,
  };
  ort.wasm.numThreads = 1;                     // no COEP/COOP (STACK.md); threads would need blob workers
  ort.wasm.proxy = false;
  const origin = base.origin;
  const local = env.fetch;                     // documented custom-fetch hook
  env.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(origin)) throw new Error('Blocked non-local fetch'); // EMB-01 runtime guard
    return local!(input, init);
  }) as typeof env.fetch;
}
```
(The repo's ESLint bans the `fetch` global in `src/**` except two transports; this snippet only references `env.fetch`, not the global, so it is lint-clean, but check.)

Model ids: mirror the Hugging Face layout on disk (`public/models/onnx-community/mdbr-leaf-ir-ONNX/…`). The id string is then identical in the browser and in Node, and it is a valid HF id so `localModelPath` joining applies (the source has `const localPath = validModelId ? pathJoin(env.localModelPath, requestURL) : requestURL;`). The file name chosen by dtype is `DEFAULT_DTYPE_SUFFIX_MAPPING`; `q8` → `model_quantized.onnx`, `fp16` → `model_fp16.onnx` (consistent with the READMEs' `dtype` options and the file lists above; the mapping object itself was not opened) [CITED: model READMEs].

`getModelDataFiles` requests `<subfolder>/<name>.onnx_data` when `use_external_data_format` resolves to `>0` for the file; the config.json blocks above set that, so no option is needed [VERIFIED: source lines 19667-19703 read this session + config.json]. Keep `config.json` in the shipped model folder.

### Pattern 2: Backfill loop in the embed Worker

- **Reconcile** (same shape as `search.worker.ts`): read `db.items.orderBy('sortDate')` keys+dates in one read transaction; read `db.embeddings.orderBy('id')`/primaryKeys; `todo` = eligible items (`buildEmbedText(item) !== null`) with no row for the current `embedderId` or whose `srcDate` differs; `orphans` = embedding ids with no item, or with a different `embedderId` → `bulkDelete`. Trigger on boot and on `liveQuery(() => db.meta.get('seq'))`. Serialise runs on a promise chain exactly like the existing `reconcile()`.
- **Order:** newest first (`sortDate` desc), then bucket by approximate length (sort a window of ~512 todo items by text length, slice into batches).
- **Batch size:** WebGPU 32; WASM 8; shrink to 4 (WASM) or 16 (WebGPU) for 1.5 s after a query activity hint. A WASM batch blocks the Worker's event loop for its whole duration (STACK.md measured 30-37 docs/s inside the offscreen document, so 8 docs ≈ 220-270 ms), which bounds how long a query message can wait. Query embedding gets a priority queue checked between batches. **Spike S5 must measure** query-embed latency during WASM backfill; if p95 exceeds 150 ms, create a second dedicated query-embed Worker (second session, about 23 MB more memory) rather than shrinking batches further.
- **Persist per batch:** `db.embeddings.bulkPut(rows)` where a row is `{ id, embedderId, vec: Float32Array, srcDate }`; then `postMessage({kind:'vectors', ids, buffer}, [buffer])` to the offscreen main, which forwards to the search Worker (transfer). Progress is derived, not stored: `n = embeddings count for embedderId`, `m = eligible items`. Resume is free because reconcile recomputes `todo` after a restart.
- **Progress reporting:** the Worker posts `{n, m, backend, state}`; the offscreen main keeps the latest and answers `embed.status` requests (page polls or the existing 200 ms poll pattern; liveQuery on `embeddings.count()` is an alternative that needs no new message).
- **State machine:** `loading → building → ready` | `loading → unavailable(kind)`; `Retry` re-runs `init` (message `embed.retry`). No automatic retry loop (UI-SPEC).

### Pattern 3: `buildEmbedText` (QUAL-05) — shapes differ between real and demo items

Read this session: `Item` has `author: string; context?: string; title?: string; text: string; kind?: 'post' | 'comment'`. Real Reddit normalisation stores bare values: `author: d.author`, `context: d.subreddit`, placeholders already become `''` through `cleanBody` (`const PLACEHOLDER_BODIES = new Set(['[removed]', '[deleted]'])`), and a comment's `title` is `d.link_title` when non-empty. The demo generator stores prefixed values: `item.author = \`u/${handle(name)}\`` and `item.context = pick(SUBREDDITS)` where `SUBREDDITS` entries start `r/`. So normalise: strip a leading `r/` / `u/` from both, then emit `Reddit · r/${context} · u/${author}` (omit a segment that is empty). Platform label comes from a small map (`reddit: 'Reddit'`, others for Phase 5).

Rules (all unit-tested, shared with eval):
1. Remove placeholder fields: case-insensitive whole-field match on `[removed]`, `[deleted]`, `[deleted by user]`, `[removed by moderator]`, `[Private video]`, `[Deleted video]`, and empty/whitespace.
2. "Real text" = a non-placeholder title OR body. Decision needed (A2): for `kind === 'comment'`, `title` is the parent post's title, so a removed comment would otherwise embed only the thread title and could surface as a false "meaning" match for a comment whose own text is gone. Recommendation: for comments require a non-empty body.
3. If no real text remains return `null` → no vector, excluded from `m`, never a meaning match.
4. Pre-truncate the string to about 1,500 characters before tokenizing (items can hold 10,000 chars, `MAX_TEXT_CHARS = 10_000`), then rely on tokenizer `truncation: true, max_length: 256`.
5. Bump `TEXT_VERSION` (part of the stored `embedderId`) whenever this function changes, so the next boot re-embeds. During tuning this will change; it must be cheap to invalidate.

### Pattern 4: Vector index + RRF fusion (pure, in the search Worker)

```ts
// src/search/vector-index.ts — contiguous matrix, swap-with-last removal, exact dot product
export class VectorIndex {
  private data: Float32Array;
  private ids: string[] = [];
  private pos = new Map<string, number>();
  constructor(private readonly dim: number, capacity = 1024) { this.data = new Float32Array(capacity * dim); }
  size(): number { return this.ids.length; }
  upsert(id: string, v: Float32Array): void { /* grow ×2, write at pos, or replace in place */ }
  remove(id: string): void { /* copy last row into the hole, pop */ }
  /** Top `k` ids by cosine (vectors are L2-normalised), only scores >= floor. Bounded min-heap of size k. */
  search(q: Float32Array, k: number, floor: number): { id: string; score: number }[] { /* loop rows, 4-way unrolled dot */ }
}
```
Measured basis: 50k×384 scalar scan 40-46 ms, about 8 ms at 10k [CITED: STACK.md, first-party spike]. Memory 77 MB at 50k. Always L2-normalise vectors on the way in (even for models that already normalise; the operation is idempotent) so the dot product equals cosine.

```ts
// src/search/fusion.ts
export interface FuseOptions { k: number; wKeyword: number; wMeaning: number; limit: number }
export function rrf(keywordIds: string[], meaning: { id: string; score: number }[], o: FuseOptions): string[] {
  const score = new Map<string, number>();
  keywordIds.slice(0, 100).forEach((id, i) => score.set(id, (score.get(id) ?? 0) + o.wKeyword / (o.k + i + 1)));
  meaning.forEach((m, i) => score.set(m.id, (score.get(m.id) ?? 0) + o.wMeaning / (o.k + i + 1)));
  return [...score].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([id]) => id);
}
```
Notes: (a) feed RRF only the top ~100 keyword ids and top ~50 meaning ids, but compute `meaningOnly` against the FULL keyword id set (UI-SPEC: "in the meaning results and NOT in the keyword results"); keep the full set in a `Set` while the keyword result is cached. (b) Tie-break deterministically (stable `id` order) so "identical merged order → no re-render" is reliable. (c) The existing keyword leg uses `combineWith: 'AND'` [VERIFIED: engine.ts], so a natural-language half-memory ("that thread about pricing for agencies") will usually return zero keyword hits and the meaning leg carries the result; that is expected. If the eval shows a lot of misses where the keyword leg could have helped, an OR-with-BM25 fallback for the hybrid's keyword leg is a tunable lever (changes highlight semantics, so decide with the user). (d) Rank-based fusion hides score magnitude, so the floor is the only guard against garbage: apply it to raw cosine before ranking.

### Pattern 5: Two-stage protocol (extends `SearchProtocol`)

Existing, quoted verbatim from `src/messaging/protocol.ts`:
```ts
export interface SearchResponse {
  queryId: number;
  /** The meta.seq the index reflected when it answered. */
  seq: number;
  total: number;
  ids: string[];
  terms: string[];
}
export interface SearchProtocol {
  'search.query'(data: { queryId: number; query: string }): SearchResponse;
  'search.status'(): { ready: boolean; indexed: number; seq: number; failed: boolean };
  'search.debug'(data: { hold: boolean }): { held: boolean };
}
```
Recommended additions (names are discretion): `SearchResponse` gains optional `meaningOnly?: string[]` and `semantic?: 'pending' | 'off'` (keyword reply says whether a second stage will follow); new `'search.semantic'(data: { queryId: number; query: string }): SearchResponse & { meaningOnly: string[] }`; `'search.status'` gains `semantic: { state: 'off'|'loading'|'building'|'ready'|'unavailable'; n: number; m: number; backend: 'webgpu'|'wasm'|null; reason?: FailureReason }`; `'embed.retry'(): void`; and, for eval/tests only, an optional `mode?: 'hybrid' | 'keyword' | 'meaning'` on `search.semantic`. The type-level rule that message types stay disjoint per receiving context is already how the file is organised.

Why two requests, not a port: `@webext-core/messaging` is request/reply (one response per call); the existing `useSearch` already discards stale replies by `queryId`; two calls reuse that. The page fires `search.semantic` only when the query has 3+ characters, `semantic` is not `off`, and the vector index has at least one vector. The page applies the second reply through one `setResponse` that first compares `ids`, `meaningOnly` and `total` by value with the current response (UI-SPEC "nothing re-renders if unchanged").

Cache in the search Worker: `lastKeyword = { query, ids, idSet, terms }` set by `search.query`; `search.semantic` reuses it when `query` matches, else recomputes. If the semantic stage races ahead of the keyword stage for a changed query, recompute.

Test-only seam for UI-SPEC's "gated test hook to delay the meaning leg": `search.debug` already exists; extend to `{ hold: boolean; holdSemantic?: boolean; failEmbed?: FailureKind | null }` (non-production registration, already asserted absent from production by `assert-build.mjs` via the `search.debug` string check).

### Pattern 6: Dexie version 3

Existing quoted from `src/db/db.ts`: `db.version(1).stores({ items: 'id, sortDate, platform, isDemo', meta: 'key' });` and version 2 adds `syncState`. Add:
```ts
db.version(3).stores({
  items: 'id, sortDate, platform, isDemo, [platform+isDemo]',
  meta: 'key',
  syncState: 'platform',
  embeddings: 'id, embedderId', // vec: Float32Array, srcDate: number
});
```
No upgrade function (new table). Keep the existing comment: no `versionchange` handler. Vectors as typed arrays store natively (measured: 50k×384 written in 2.4 s, read in 0.9 s per-item [CITED: STACK.md]). Cold boot of the search Worker: stream `embeddings` in pages of 2,000 by primary key and `upsert` into the matrix. Item deletion paths do not need changes: the embed Worker's orphan sweep removes rows whose item is gone. Add `embeddings` to the "delete all local data" path when SET-01 lands (Phase 6) — note in the plan's deferred list.

### Pattern 7: Getting models and ORT into the package without committing them

Mechanism (prescriptive):
1. `.gitignore`: `public/models/`, `public/ort/`, `eval/models/`, `eval/local/`.
2. `scripts/fetch-models.mjs`: a manifest in the script (repo id, pinned revision sha from the table above, per-file path + size + full sha256 from the tree API `lfs.oid`; non-LFS files verified by git blob id or size). Downloads from `https://huggingface.co/<id>/resolve/<sha>/<path>` with Node's `fetch` into `eval/models/<id>/…` for ALL candidates (eval needs all three plus the re-ranker, about 330 MB), and `--ship <id>` copies the winner's allow-listed files (q8, fp16, tokenizer.json, tokenizer_config.json, config.json) into `public/models/<id>/`. Idempotent: skip when size+hash match. Never run automatically on `pnpm install`.
3. `scripts/copy-ort.mjs`: copy `ort-wasm-simd-threaded.asyncify.mjs` (53,057 bytes) and `.wasm` (26,861,777 bytes) from the `onnxruntime-web` that `@huggingface/transformers` depends on into `public/ort/`. Resolve it relative to transformers (`createRequire(require.resolve('@huggingface/transformers/package.json')).resolve('onnxruntime-web/package.json')`) because pnpm's strict layout hides transitive packages from the repo root. Sizes read from the 4.3.1 install's `onnxruntime-web/dist` this session. STACK.md measured that only the asyncify pair is needed for both EPs [CITED: STACK.md].
4. `package.json` scripts: `models:fetch`, `ort:copy`, and `prebuild`/`pretest:e2e` style guards (or a `verify:assets` script run by `build`, `build:e2e`, `verify:build`) that fail with a clear message when `public/ort` or the shipped model is missing, so a fresh clone gets an actionable error, not a runtime "model didn't load".
5. `scripts/assert-build.mjs` additions: exact CSP string; presence of the ORT pair and the shipped model files; exactly ONE `.wasm` in the output (guards the bundler duplicating ORT's wasm — see Pitfall 3); no `models/` directory other than the shipped id; `eval-helper` absent; total package size under a stated budget; the embed worker chunk is exempt from check 5's network-call regex (it contains transformers.js, whose bundle legitimately contains `fetch(`, `XMLHttpRequest` and the default `https://huggingface.co/` and jsDelivr URL strings) and instead gets a **positive** check that `env.allowRemoteModels = false` / `configureTransformersEnv` is the only entry. Runtime enforcement is the config + `env.fetch` guard + offline e2e (Validation).

Manifest CSP (WXT `manifest` function, all modes):
```ts
content_security_policy: { extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" },
```
STACK.md measured that the default CSP blocks ORT compile ("neither 'wasm-eval' nor 'unsafe-eval' is an allowed source") and that `wasm-unsafe-eval` fixes it [CITED: STACK.md]. WXT dev mode may rewrite the CSP to add its HMR origin [ASSUMED]; the e2e and production builds are what the assertions check. `assert-build.mjs` currently rejects `web_accessible_resources`; Workers and `import()` from extension pages need none, so it can stay forbidden.

Offscreen creation: update the `reasons: ['WORKERS']` justification string in `background.ts` (currently `'Run the local search index in a Worker'`) to mention on-device embedding, for store review honesty.

### Pattern 8: `pnpm eval` — Vitest-based runner (no new dependency)

- `vitest.eval.config.ts`: `plugins: [WxtVitest()]` (gives the `@/` alias exactly as `vitest.config.ts` does), `test: { include: ['eval/**/*.eval.ts'], testTimeout: 0 or 3_600_000, environment: 'node' }`. `pnpm test` keeps `include: ['tests/**/*.test.ts']` [VERIFIED: vitest.config.ts], so eval never runs in `pnpm check`. Script: `"eval": "vitest run --config vitest.eval.config.ts"`. Add `eval` to `tsconfig.json` `include` (currently `src, tests, e2e, …`).
- Node loads `@huggingface/transformers` through its `node` export (`transformers.node.mjs`, onnxruntime-node) [VERIFIED: package.json exports read this session]. In Node `allowLocalModels` defaults true (the `!(IS_BROWSER_ENV || …)` expression), so set `env.allowRemoteModels = false; env.localModelPath = <repo>/eval/models` and use the SAME HF id string as the browser. This answers "can it load the same local model files": yes, same directory layout and files; the runtime differs (native CPU EP vs WASM) but the quantised graph is identical. Numerical differences between native and WASM kernels are expected to be tiny [ASSUMED]; the parity check quantifies it.
- Same code as the extension: `buildEmbedText`, `KeywordEngine`, `VectorIndex`, `rrf` imported from `src/`. The Embedder's tokenizer/model/pooling logic is parameterised by `configureTransformersEnv`-free options so Node can pass its own env setup; keep the model-running part in `embedder.ts` and the env part in `env.ts`.
- Files (gitignored `eval/local/`): `library.json` = `{ "exportedAt": number, "items": Item[] }`; `queries.json` = `[{ "query": string, "expected": string[], "note"?: string }]`. `expected: []` marks a negative query (nothing should match) used to calibrate the similarity floor and report a false-positive rate. Ask for 5-10 negatives; this is a recommendation, QUAL-01 only requires 40-100 real queries.
- Metrics (pure, unit-tested in `tests/eval-metrics.test.ts` with synthetic lists): top-3 hit = any expected id in the first 3; top-10 likewise; MRR = mean of `1 / rank` of the best-ranked expected id, 0 when absent within the first 100. Report per leg (keyword-only, meaning-only, hybrid, hybrid+rerank) so the weight story is visible.
- Selection function (pure, unit-tested): per CONTEXT, rank candidates by top-3; the leader loses to any smaller-or-faster candidate within 3 points; must satisfy single-query latency <=50 ms on WASM (measured in the browser spike; Node latency is not the gate); also report package size so the Granite case is visible.
- Tuning: coarse grid `wKeyword ∈ {0.5,1,1.5,2}`, `wMeaning ∈ {1}` (relative), `floor ∈ [0.2…0.6]` per model (cosine ranges differ by model, e.g. leaf-ir README similarities 0.42-0.69; calibrate per model), `k` fixed 60 per CONTEXT. With 40-100 queries use a 70/30 split or leave-one-out and pick the centre of a plateau, not the argmax; log the difference between train and held-out scores.
- Output: console table plus `eval/RESULTS.md` (committed): date, model id, dtype, N queries (count only), top-3, top-10, MRR, latency, package MB, chosen weights/floor, rerank on/off. Never write queries, ids or text.
- Parity check (one-time): an optional Playwright spec `e2e/eval-parity.spec.ts`, skipped when `eval/local/` is absent, imports `library.json` via the `importLibrary` page hook into an e2e profile, forces each backend (hook), waits for the index, runs the user's queries in `mode: 'meaning'`, and writes top-10 id lists to `eval/local/browser-<backend>.json`; the Node run compares overlap (>=90% top-10 per CONTEXT). Note WebGPU availability in headless Chromium was reported by STACK.md ("WebGPU adapter available in headless") [CITED]; on this Mac it must be reconfirmed.

Dev builds for export: the e2e build sets `permissionOverride()` to `true` in mode `e2e` [VERIFIED: test-hooks.ts], which skips the real Reddit permission prompt, so the user's real library must be synced in a `development`-mode build (hooks on, real prompt): `wxt build --mode development` loaded unpacked, not `build:e2e`. Record this in the plan's user instructions.

### Pattern 9: Re-rank slot and trial

```ts
// src/search/rerank.ts
export interface Reranker { rerank(query: string, candidates: { id: string; text: string }[]): Promise<string[]> }
export const noopReranker: Reranker = { rerank: async (_q, c) => c.map((x) => x.id) };
```
The `HybridEngine.search*` path calls the slot after fusion on the top 20 with a timeout; the no-op returns the input order. In the eval, the cross-encoder is a separate Node implementation of the interface (same file contents: `AutoModelForSequenceClassification`, pairs of `(query, buildRerankText(item))`, 256-token cap). **Latency expectation for the browser decision:** STACK.md measured WASM q8 at 30-37 docs/s in the offscreen document (6-layer, 384-d) and WebGPU fp16 at 384-403 docs/s [CITED]. Re-ranking 20 pairs on WASM is therefore about 0.55-0.65 s before query embedding and fusion, i.e. about 2x the 300 ms total budget; on WebGPU about 50-60 ms. Expect the "improves but exceeds 300 ms" branch: the eval must print top-3 delta, the WASM latency for N=10/20, and the WebGPU latency, then STOP and ask the user (CONTEXT). Lower-cost variants to include in the same table: top-10 instead of top-20, 128-token pair cap. The WASM latency number must come from a browser run (Playwright with the backend forced to WASM), not Node.

### Pattern 10: Device selection, failure classification, fallback

- Probe: `navigator.gpu?.requestAdapter()`; require `adapter.features.has('shader-f16')` for fp16 (transformers.js throws `The device (webgpu) does not support fp16.` when `isWebGpuFp16Supported()` fails [VERIFIED: source line ~19730]). Order: `{device:'webgpu', dtype:'fp16'}` → on any throw `{device:'wasm', dtype:'q8'}`.
- Device loss: ORT-web does not document a loss hook ("Device lost handling: Not covered on this page" [CITED: onnxruntime.ai env-flags page]); `env.webgpu.device` is exposed after the first WebGPU session is created. Two layers: wrap each `session.run` batch in try/catch, and if `error` looks like a GPU loss (or any error while backend is webgpu) dispose the session, re-init on WASM q8, re-run the batch; and (if available) attach `device.lost.then(...)` to `env.backends.onnx.webgpu.device` [ASSUMED API shape]. Spike S4 must force a loss (`device.destroy()` from the spike) and observe what `run` throws.
- `failure.ts` maps to the closed UI-SPEC set: both-backends load failure → `the on-device model didn't load`; OOM-like (`RangeError`, `out of memory`, `Aborted(OOM)`) → `the device ran out of memory`; lost then WASM also fails → `the on-device model stopped unexpectedly`; else `something went wrong`. Raw messages never cross to the page (no item text can leak into an error string, and UI-SPEC forbids showing them).
- dtype/embedderId: store ONE `embedderId` for both dtypes until the parity check says otherwise (CONTEXT). The `EMBEDDER_ID` constant must therefore be a function of `(MODEL_KEY, TEXT_VERSION)` only; if the parity check fails the policy changes to include the dtype family and the backend switch triggers a re-embed. Build the code so that is a one-line change plus a test.

### Pattern 11: Worker bundling in WXT

The repo already spawns the search Worker from the offscreen main thread with `new Worker(new URL('../../search/search.worker.ts', import.meta.url), { type: 'module' })` and `assert-build.mjs` finds exactly one `assets/search.worker-*.js` [VERIFIED: offscreen/main.ts, assert-build.mjs]. Use the identical pattern for `embed.worker.ts`. Extend assert-build's worker check to expect exactly one `assets/embed.worker-*.js`. Type-wise the repo uses a local `WorkerScope` interface because tsconfig has no WebWorker lib [VERIFIED: search.worker.ts]; copy that approach.

### Anti-Patterns to Avoid
- **Setting `env` in several files.** One `configureTransformersEnv`, unit-tested; anything else risks a CDN default sneaking back.
- **`pipeline('feature-extraction')` for leaf-ir/Granite.** Misses the in-graph Dense/pooling.
- **Storing fp16 and q8 vectors under different ids silently, or mixing them in one scan without the parity decision.**
- **Running inference on the offscreen main thread** while the relay answers search messages: it blocks `chrome.runtime` handling (kept only as the fallback if S1 shows WebGPU is unavailable in Workers).
- **Awaiting `from_pretrained` without a watchdog** (4.3.1 can hang on an external-data failure per the 4.3.2 fix note).
- **Letting the meaning leg replace the keyword list's selection/scroll state** (UI-SPEC: never `scrollTo`, selection follows id).
- **Computing "meaning-only" against only the top-100 keyword ids.**

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| WordPiece / BPE tokenization and truncation | custom tokenizer | `AutoTokenizer` from transformers.js with `truncation: true, max_length: 256` | Each model has its own vocab/special tokens (ModernBERT vs BERT) |
| ONNX inference, WebGPU/WASM EP selection | raw ORT wiring | transformers.js `AutoModel` / `AutoModelForSequenceClassification` | External-data loading, dtype→file mapping, fp16 capability checks are built in |
| Retrieval metrics | ad-hoc counting in the runner | one small pure `eval-metrics.ts` (hit@k, MRR) with unit tests | Wrong MRR definitions are a classic silent error; but do not pull a dependency for 30 lines |
| Keyword search | own inverted index | existing `KeywordEngine` (MiniSearch) | Already shipped and tuned in Phase 1 |
| Model downloads at runtime | a downloader in the extension | build-time `fetch-models.mjs` with pinned revisions + hashes | EMB-01 forbids runtime download |
| Vector ANN | HNSW | flat scan | Exact, 8 ms at 10k, 40-46 ms at 50k [CITED: STACK.md]; ANN libs are stale per STACK.md |

**Key insight:** the only genuinely custom code should be the three small pure modules (vector index, RRF, embed-text) and the orchestration; everything that touches models, tokenizers and ORT is the library's job.

## Common Pitfalls

### Pitfall 1: Blob factory under CSP (silent CDN/blocked-script failure)
**What goes wrong:** init fails in the Worker with a CSP violation or tries `cdn.jsdelivr.net`.
**Why:** default `wasmPaths` is the CDN; `useWasmCache` converts the `.mjs` to a `blob:` URL when `chrome.runtime.id` is absent (Workers).
**Avoid:** `configureTransformersEnv` as above; unit test asserts `useWasmCache === false`, `allowRemoteModels === false`, `wasmPaths` are `chrome-extension://` URLs.
**Warning signs:** console CSP errors in the offscreen devtools; any request to jsdelivr/huggingface in a network log.

### Pitfall 2: `allowLocalModels` false in browser contexts
**What goes wrong:** with `allowRemoteModels=false` and `allowLocalModels=false` the library throws "both local and remote models are disabled" [VERIFIED: source lines 7669-7676 seen in grep].
**Avoid:** set `allowLocalModels = true` explicitly.

### Pitfall 3: Bundler emits a second copy of the ORT wasm
**What goes wrong:** rolldown/Vite sees `new URL('….wasm', import.meta.url)` inside onnxruntime-web's non-bundled entry and copies 27-28 MB wasm/mjs files into `assets/`, doubling the package even though runtime uses `public/ort`.
**Why it is a risk:** not verified here (cannot build). STACK.md's spike copied ORT files to `public/ort/` and worked, but its build config for this is not recorded.
**Avoid:** spike S2 inspects `.output/chrome-mv3/assets` after building the embed Worker; `assert-build` asserts exactly one `.wasm`; if duplicates appear, alias `onnxruntime-web/webgpu` to its `*.bundle.min.mjs` variant or mark the wasm/mjs as external assets.

### Pitfall 4: Wrong pooling or missing normalisation
**What goes wrong:** bge-small with mean pooling (from the Xenova card) or Granite without normalisation yields lower quality with no error.
**Avoid:** per-model config from the table; L2-normalise always; a unit test that embeds two fixed sentences in Node and checks the cosine sanity ordering (relevant > irrelevant) per candidate.

### Pitfall 5: Query prefix applied to documents (or forgotten on queries)
**Avoid:** `QUERY_PREFIX` only in `embedQuery`; Granite has none. A test asserts docs never get the prefix.

### Pitfall 6: Event-loop blocking by WASM batches delays query embedding
See Pattern 2: bounded batch sizes plus S5 measurement; fallback second Worker.

### Pitfall 7: Meaning results flash `Nothing matches` or reorder under the user
**Avoid:** exactly the UI-SPEC rules (previous list stays while meaning pending for 3+ chars; 3 s ceiling; value-compare before `setResponse`). Selection logic is already `selectedId`-based in `App.tsx` (`const followed = selectedId === undefined ? -1 : ids.indexOf(selectedId)`) [VERIFIED].

### Pitfall 8: Embedding row staleness and TEXT_VERSION
Edits to `buildEmbedText` during tuning make old vectors wrong. `embedderId` includes `TEXT_VERSION`; orphan sweep deletes rows for other ids. Without it, eval and extension quietly diverge.

### Pitfall 9: Node eval and extension drift
If the Node runner builds text, tokenizes or fuses with different code than the extension, the eval is meaningless. Rule: the runner imports `src/` modules only; any logic it needs goes in `src/` first.

### Pitfall 10: Real-account export from the wrong build
See Pattern 8: use a `development`-mode build for the user's real library; `build:e2e` auto-grants permission and expects a fake server.

### Pitfall 11: Overfitting 40-100 queries
Coarse grid, held-out split, report both, prefer plateaus (Pattern 8).

### Pitfall 12: Eval data leaking into git
`.gitignore` entries land in the first plan; add a Vitest test or lint-style script that fails if `eval/local` or `public/models` paths are tracked (`git ls-files` in a check script) — cheap insurance given "data never committed".

## Code Examples

### Embedder core (browser and Node)
```ts
// Source: https://huggingface.co/onnx-community/mdbr-leaf-ir-ONNX (README usage), adapted
import { AutoModel, AutoTokenizer } from '@huggingface/transformers';

const tokenizer = await AutoTokenizer.from_pretrained(MODEL_ID);
const model = await AutoModel.from_pretrained(MODEL_ID, { device, dtype }); // 'webgpu'/'fp16' or 'wasm'/'q8'
const inputs = await tokenizer(texts, { padding: true, truncation: true, max_length: 256 });
const out = await model(inputs);
// leaf-ir / Granite: out.sentence_embedding ; bge-small: out.last_hidden_state → token 0 (CLS)
const dims = 384;
const rows = poolOutput(out, POOLING).tolist(); // then l2normalize each row into a Float32Array
```
(`poolOutput` is the one per-model switch; unit-test it with a fake output tensor.)

### Cross-encoder pairs
```ts
// Source: https://huggingface.co/Xenova/ms-marco-MiniLM-L-6-v2 README
const features = tokenizer(new Array(docs.length).fill(query), { text_pair: docs, padding: true, truncation: true });
const scores = await model(features); // logits; sort descending
```

### Page apply-if-changed
```ts
function sameResult(a: SearchResponse | null, b: SearchResponse): boolean {
  return a !== null && a.total === b.total && a.ids.length === b.ids.length &&
    a.ids.every((id, i) => id === b.ids[i]) &&
    (a.meaningOnly ?? []).join('\n') === (b.meaningOnly ?? []).join('\n');
}
// in the second-stage handler: if (mine !== latest.current || sameResult(prev, next)) return; setResponse(next);
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `@xenova/transformers` v2, WASM only | `@huggingface/transformers` v4 with WebGPU runtime and `@huggingface/tokenizers` | v4 GA 2026-03-30 [CITED: STACK.md] | About 13x faster backfill on WebGPU than WASM |
| Default CDN `wasmPaths` | Local `wasmPaths` + `env.allowRemoteModels=false` | MV3 no-remote-code rule | Mandatory here |
| Fixed 0.5/0.5 hybrid blend (Orama) | Own rank-based RRF with weights | decided in STACK.md | Weights and floor tunable on the eval |
| `.onnx` single file | `.onnx` + `.onnx_data` external weights | newer onnx-community exports | Must ship and serve both files |

**Deprecated/outdated:** `@xenova/transformers` 2.17.2 (superseded); model card snippets that pool bge-small with `mean`.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Dedicated Workers in an extension offscreen document expose `navigator.gpu` and can use the WebGPU EP | Pattern 2/10, S1 | If not, run the Embedder on the offscreen main thread (kept possible by design) or accept WASM-only; backfill 13x slower |
| A2 | For comments, require a non-empty body (title alone is the parent post's title) | Pattern 3 | Removed comments could appear as false meaning matches; or, if too strict, nothing lost |
| A3 | Extension Workers have no `chrome` global, so the blob-factory path would be taken | Pattern 1 | `useWasmCache=false` is harmless either way |
| A4 | `blob:` module import is blocked by the MV3 extension_pages CSP | Pattern 1 | Same as above, harmless |
| A5 | onnxruntime-node needs no approved build script under pnpm 10 | Package audit | `pnpm eval` fails to load the native binding; fix: `onlyBuiltDependencies` |
| A6 | Native CPU q8 and WASM q8 produce near-identical vectors | Pattern 8 | Parity check catches it; eval numbers could be offset |
| A7 | ORT-web exposes a `GPUDevice` at `env.webgpu.device` with a usable `lost` promise | Pattern 10 | Falls back to try/catch around `run` only |
| A8 | WXT dev mode adjusts CSP for HMR without dropping `wasm-unsafe-eval` | Pattern 7 | Dev-only embedding failures; production/e2e unaffected |
| A9 | Vite/rolldown will not duplicate ORT wasm into `assets/` | Pitfall 3 | Package size doubles; caught by assert-build |
| A10 | ModernBERT (Granite) fp16 runs on ORT-web WebGPU | Standard Stack | Granite candidate WASM-only or dropped |
| A11 | WASM-latency estimate for 20 cross-encoder pairs (0.55-0.65 s) from STACK.md's 30-37 docs/s | Pattern 9 | Real number may differ; the eval measures it |
| A12 | Playwright `context.setOffline(true)` also cuts remote access from the offscreen document and its Workers | Validation | Need an alternative negative test (canary fetch inside an extension context) |
| A13 | The package-size budget is about 150 MB (Web Store limit itself unverified) | Standard Stack | Granite/bge sizing decisions shift |

## Open Questions

1. **WebGPU in the embed Worker.** What we know: works on the offscreen main thread (STACK.md). Unclear: Worker. Recommendation: Wave 0 spike S1 decides placement; Embedder is host-agnostic.
2. **Does the user have 40-100 queries ready, and when?** The model decision (QUAL-02), weights, floor and re-ranker verdict are blocked on `eval/local/queries.json`. The plan needs an explicit human-input checkpoint after the export hook and helper page ship, and the pipeline work must not wait on it.
3. **Embedder policy if parity fails** (fp16 vs q8 spaces differ): re-embed on backend switch. Needs a decision at that point; code kept one-line switchable.
4. **Keyword AND semantics for natural-language queries.** Decide with eval data whether the hybrid's keyword leg should fall back to OR.
5. **Should the SW ensure the offscreen document after a background sync** so new items embed without the app open? Not required by CONTEXT; low cost; planner's call.
6. **Optional `connect-src 'self'` CSP hardening for `extension_pages`**: would make "no remote fetch" structural but may interfere with the service worker's Reddit GET (host permission interplay unverified). Not recommended unless S-spike shows SW fetches still work.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | build, `pnpm eval` | ✓ | v24.22.2 (`.nvmrc` 24, `engines >=22.12`) | — |
| pnpm | install | ✓ | 10.34.9 (matches `packageManager`) | — |
| Playwright Chromium | e2e, WebGPU parity | ✓ | chromium-1248 + headless shell present in `~/Library/Caches/ms-playwright` | — |
| huggingface.co reachable | `fetch-models.mjs` (dev time only) | ✓ (curl returned data) | — | pre-seed `eval/models/` by copy |
| `eval/local/` data | QUAL-01..04 | ✗ (no `eval/` dir yet) | — | Pure modules and benchmarks proceed with synthetic data; model/weights decisions blocked on user |
| Disk | models + node_modules | ⚠ about 12 GiB free (98% used) | — | models total about 330 MB for all candidates plus about 301 MB onnxruntime-node |
| WebGPU in headless on this Mac | parity, backfill speed | unverified | — | WASM path (slow backfill, correct results) |

**Missing dependencies with no fallback:** the user's query file (human task).
**Missing dependencies with fallback:** WebGPU-in-headless (use headed Chromium for the parity spec if needed).

**Stray artifact to delete (outside the repo):** an earlier `npm i @huggingface/transformers@4.3.1 --ignore-scripts` created `/private/tmp/claude-501/-Users-qandeelabbassi-Programming-Projects-Claude-diggit/061844b8-5500-40e5-8bd6-7568cd5ca278/scratchpad/tj` (a `package.json` and `node_modules`, about 300 MB with `onnxruntime-node`). It was created before the "no installs / nothing outside the repo" rule arrived; it was not used afterwards.

## Validation Architecture

`.planning/config.json` has `workflow.nyquist_validation: false`, so this section is not required by the template; it is included because the orchestrator asked how each success criterion is tested.

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest 5.0.5 (+ fake-indexeddb) for unit/integration; Playwright 1.64.1 for e2e; second Vitest config for `pnpm eval` |
| Config file | `vitest.config.ts` (`include: ['tests/**/*.test.ts']`), `playwright.config.ts` (`testDir: 'e2e'`), new `vitest.eval.config.ts` |
| Quick run command | `pnpm test` |
| Full suite command | `pnpm check` then `pnpm e2e` |

### Success Criteria → Test Map
| SC / Req | Behavior | Test Type | Automated Command | File Exists? |
|----------|----------|-----------|-------------------|-------------|
| SC1, SRCH-02/03 | Fusion ranks a meaning-only item and a keyword+meaning item together; weights/floor applied; deterministic ties | unit | `pnpm test tests/fusion.test.ts` | ❌ Wave 0 |
| SC1 | Hybrid engine with a fake embedder returns merged list | unit | `pnpm test tests/hybrid-engine.test.ts` | ❌ Wave 0 |
| SC2, SRCH-07 | `meaningOnly` = meaning ∩ not in FULL keyword set; no badge for placeholder items (never embedded) | unit + e2e | `pnpm test tests/hybrid-engine.test.ts`; `pnpm e2e -g "similar in meaning"` | ❌ Wave 0 |
| QUAL-05 | `buildEmbedText`: context line, prefix stripping (`r/`, `u/`), placeholders, comment rule, truncation, null result | unit | `pnpm test tests/embed-text.test.ts` | ❌ Wave 0 |
| SC3, SRCH-04 | Vector scan + fusion latency at 10k and 50k with synthetic vectors (generator + deterministic PRNG); budget assertions with margin | unit bench | `pnpm test tests/search-bench.test.ts` (10k) and a `pnpm bench` script for 50k | ❌ Wave 0 |
| SC3 | Keyword ≤100 ms at 10k and meaning merge shortly after in the real offscreen pipeline; typing latency unaffected during backfill; no long task >50 ms from status updates | e2e (seed vectors via test hook) | `pnpm e2e -g "perf"` | ❌ Wave 0 |
| SC3, SRCH-05 | Keyword works while indexing; status shows `Semantic index n / m · on-device (…)`; collapses to info icon; unavailable + Retry; geometry 116 px | e2e + kitchen sink | `pnpm e2e` | ❌ Wave 0 |
| SC4, EMB-01 | Env config invariants; `env.fetch` allow-list; assert-build (CSP exact, model files present, one wasm, no remote URL strings in app HTML/CSS) | unit + build check | `pnpm test tests/embed-env.test.ts`; `pnpm verify:build` | ❌ Wave 0 |
| SC4 | Full embed → search works with the network cut (`context.setOffline(true)` plus a canary proving offline applies to extension contexts); collected request URLs contain no non-extension origins | e2e | `pnpm e2e -g "offline"` | ❌ Wave 0 |
| SC5, QUAL-01 | Metrics (hit@k, MRR), selection rule, tuning grid are pure and tested; runner works against a tiny committed synthetic fixture | unit | `pnpm test tests/eval-metrics.test.ts` | ❌ Wave 0 |
| SC5, QUAL-02/03 | Real run on the user's data | manual-by-design (local data) | `pnpm eval` | ❌ Wave 0 |
| QUAL-04 | Rerank slot is a no-op by default and preserves order; timeout falls back to input order | unit | `pnpm test tests/rerank.test.ts` | ❌ Wave 0 |
| Parity | fp16 WebGPU vs Node q8 top-10 overlap ≥90% | manual-by-design (local data) | `pnpm e2e eval-parity` then `pnpm eval` | ❌ Wave 0 |

### Sampling Rate
- **Per task commit:** `pnpm test`
- **Per wave merge:** `pnpm check` (+ `pnpm e2e` for waves touching the offscreen/page)
- **Phase gate:** `pnpm check`, `pnpm e2e`, `pnpm verify:build`, plus the manual `pnpm eval` result row committed in `eval/RESULTS.md`

### Wave 0 Gaps (spikes and scaffolding)
- [ ] **S1** Embed Worker inside the offscreen document (WXT build, e2e profile): local `wasmPaths` + CSP, WebGPU adapter in Worker, fp16 and q8 loads with external data, one embedding, timings. Pass: both backends embed a fixed sentence and cosine ordering is sane; fail → main-thread host.
- [ ] **S2** Build inspection: output contains exactly one `.wasm`, one `embed.worker-*.js`, no jsDelivr fetch at runtime.
- [ ] **S3** Node/Vitest: `onnxruntime-node` loads under pnpm 10 without approved scripts; local `eval/models` layout loads for all three candidates and the cross-encoder.
- [ ] **S4** Forced device loss → fallback to WASM mid-backfill without data loss.
- [ ] **S5** Query-embed latency while WASM backfill runs; decide batch sizes or second Worker.
- [ ] **S6** Cross-encoder WASM/WebGPU latency for 10 and 20 pairs.
- [ ] `vitest.eval.config.ts`, `eval/` skeleton, `.gitignore` entries, `tests/` files above, `scripts/*.mjs`.

## Security Domain

`workflow.security_enforcement` is true (ASVS level 1, block on high).

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | no accounts |
| V3 Session Management | no | — |
| V4 Access Control | yes | `assertOwn(sender)` (sender id equals `browser.runtime.id`) on every new offscreen handler, as existing handlers do [VERIFIED: offscreen/main.ts] |
| V5 Input Validation | yes | Validate `queryId` finite number and `query` string, cap length (`MAX_QUERY = 500`) on `search.semantic` like `search.query`; validate vector messages (length = n × dim) before `upsert`; zod only at connector boundaries (existing) |
| V6 Cryptography | partial | sha256 verification of downloaded model files in `fetch-models.mjs` (use `node:crypto`, never hand-rolled) |
| V10/V12 Supply chain & files | yes | Pinned HF revision shas + hashes; pinned exact npm version and lockfile |
| V14 Config | yes | Exact CSP asserted in `assert-build`; no `web_accessible_resources`, no new permissions, no `host_permissions`; test hooks absent from production (extend `HOOK_STRINGS`) |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Item text exfiltration via remote model/wasm fetch or telemetry | Information disclosure | `allowRemoteModels=false`, local `wasmPaths`, `env.fetch` allow-list, offline e2e, no new host permissions |
| Tampered or swapped model weights at build | Tampering | Pinned revisions and sha256 in the fetch manifest; hashes re-checked by `assert-build` for shipped files [recommended] |
| Remote code via ORT default CDN | Elevation of privilege | Local asyncify mjs/wasm; CSP without remote script sources |
| Error strings leaking item text to UI/logs | Information disclosure | Closed `FailureReason` set; raw errors never posted to the page (UI-SPEC) |
| Test hooks (`exportLibrary`, `importLibrary`, `failEmbed`) shipping to production | Information disclosure / Tampering | Guard with `MODE !== 'production'`; add each hook's name string to `HOOK_STRINGS` in `assert-build.mjs`; `eval-helper` entrypoint skipped in production like the kitchen sink |
| Real personal library committed | Information disclosure | `.gitignore` for `eval/local/`, `public/models/`, repo check script on tracked paths; `RESULTS.md` numbers only |
| Hostile item text driving pathological tokenization/CPU | Denial of service | Character pre-truncation (about 1,500) before tokenizer; batch watchdog; reconcile and backfill chunking |
| Message spoofing from another extension | Spoofing | existing `assertOwn` on all handlers |

## Sources

### Primary (HIGH confidence)
- Repo files read this session: `.claude/CLAUDE.md`, `03-CONTEXT.md`, `03-UI-SPEC.md`, `.planning/REQUIREMENTS.md`, `.planning/STATE.md`, `package.json`, `wxt.config.ts`, `scripts/assert-build.mjs`, `src/search/{engine,search.worker,tokenize}.ts`, `src/entrypoints/offscreen/main.ts`, `src/entrypoints/background.ts`, `src/messaging/protocol.ts`, `src/db/{db,items}.ts`, `src/hooks/use-search.ts`, `src/lib/test-hooks.ts`, `src/demo/generator.ts`, `src/connectors/reddit/normalize.ts`, `src/components/status-line.tsx`, `eslint.config.js`, `vitest.config.ts`, `tsconfig.json`, `.gitignore`, `e2e/fixtures.ts`, `e2e/perf.spec.ts`
- Hugging Face tree/API (files, sizes, LFS oids, repo shas): `onnx-community/mdbr-leaf-ir-ONNX`, `Xenova/bge-small-en-v1.5`, `onnx-community/granite-embedding-small-english-r2-ONNX`, `Xenova/ms-marco-MiniLM-L-6-v2`
- Hugging Face raw configs: `MongoDB/mdbr-leaf-ir` (`modules.json`, `1_Pooling/config.json`, `sentence_bert_config.json`, `config_sentence_transformers.json`), `BAAI/bge-small-en-v1.5` (`1_Pooling/config.json`, `modules.json`, `sentence_bert_config.json`), `ibm-granite/granite-embedding-small-english-r2` (`1_Pooling/config.json`, `sentence_bert_config.json`), plus the three ONNX repos' `config.json` and READMEs
- npm registry (`npm view`): `@huggingface/transformers` 4.3.2/4.3.1 dependencies and dist-tags; `onnxruntime-node@1.30.0` scripts/size
- `@huggingface/transformers@4.3.1` `dist/transformers.web.js` and `package.json` exports (read from a temporary scratch install before the no-install rule; not re-read after)
- `gsd_run query package-legitimacy check` output (this session)

### Secondary (MEDIUM confidence)
- https://github.com/huggingface/transformers.js/releases (4.3.1 / 4.3.2 notes)
- https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html (wasmPaths, numThreads, proxy, `env.webgpu.device`; no device-lost coverage)
- https://developer.chrome.com/docs/extensions/reference/api/offscreen (reasons list including `WORKERS`; only `runtime` API available; `AUDIO_PLAYBACK` lifetime limit only)
- https://huggingface.co/MongoDB/mdbr-leaf-ir (BEIR numbers, prompts, MRL)
- `.planning/research/STACK.md` as embedded in project instructions (first-party spike measurements: scan times, throughput, Dexie read/write, CSP failure/fix, asyncify-only file set)

### Tertiary (LOW confidence)
- WebSearch on WebGPU in Workers/device-lost with transformers.js (no source confirming the offscreen-Worker case)

## Metadata

**Confidence breakdown:**
- Standard stack and model facts: HIGH. Files, sizes, pooling, prefixes and outputs read from primary sources.
- Architecture (protocol, Dexie, fusion, eval runner): MEDIUM-HIGH. Derived from verified existing code and measured STACK.md numbers; not executed.
- Embed Worker runtime inside offscreen (WebGPU in Worker, CSP, bundling, device loss): MEDIUM-LOW until spikes S1, S2, S4 run.
- Re-ranker latency verdict: MEDIUM (estimate from measured throughput); the eval produces the real numbers.
- Pitfalls: MEDIUM-HIGH.

**Research date:** 2026-11-05
**Valid until:** about 2026-11-19 (transformers.js 4.x and onnxruntime-web dev builds move quickly; re-check `npm view` before install)
