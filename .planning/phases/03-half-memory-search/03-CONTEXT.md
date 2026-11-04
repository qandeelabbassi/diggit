# Phase 3: Half-Memory Search - Context

**Gathered:** 2026-11-05
**Status:** Ready for planning

<domain>
## Phase Boundary

A vague half-memory finds the right saved item in the top few results. Meaning-based search runs on-device with a bundled model (no runtime download, no item text leaving the browser), merges with the existing MiniSearch keyword leg into one ranked list, and shows why each result matched. Search quality is measured on a real half-memory test set that picks the shipped model, tunes the merge weights and similarity cut-off, and decides whether an on-device re-ranker ships.

Requirements: SRCH-02, SRCH-03, SRCH-04, SRCH-05, SRCH-07, EMB-01, QUAL-01..05. Out of scope here: user-supplied API key embeddings and provider switching (EMB-02/03, Phase 6), the overlay palette (Phase 4), other connectors (Phase 5).

</domain>

<decisions>
## Implementation Decisions

### Half-memory test set (QUAL-01)
- Corpus: the user's real Reddit library, exported via a dev-only "export library" test hook (guarded like other test hooks, never in production) into a gitignored `eval/local/` folder. Item data is never committed.
- Queries: the user writes 40-100 queries from memory in a local JSON file (`query` -> expected item id(s)). A dev-only helper lists items so the user can copy ids. Claude does NOT draft queries (drafted queries mirror item wording and inflate scores).
- Runner: a Node script `pnpm eval` that uses the same tokenizer, fusion code and model files as the extension (WASM q8 path). It reports top-3 hit rate, top-10 hit rate and MRR. It includes a one-time parity check that browser WebGPU fp16 results overlap Node results by at least 90% top-10.
- Cadence: run by hand on every search change. Not part of `pnpm check` (local-only data). Results go to a committed summary table: numbers only, no item text or queries.

### Model choice and packaging (QUAL-02, EMB-01)
- Candidates: `onnx-community/mdbr-leaf-ir-ONNX` (23 MB q8), `Xenova/bge-small-en-v1.5` (34 MB q8), and `granite-embedding-small-english-r2` (52 MB q8) as the larger model. All three are bundleable.
- Selection rule: highest top-3 hit rate wins, unless it beats a smaller or faster model by fewer than 3 points, in which case the smaller one ships. Single-query embedding latency must be ≤50 ms on WASM.
- Ship only the winner: q8 (WASM) + fp16 (WebGPU) + the ORT asyncify mjs/wasm runtime in `public/`. `allowRemoteModels = false`, local `wasmPaths`, `wasm-unsafe-eval` in the extension_pages CSP. Nothing downloaded at runtime.
- WebGPU first. On init failure or device loss, fall back to WASM q8 and keep going. Every vector is tagged with `embedderId` (model + dtype family). Spaces are never mixed in one scan. Re-embed on a backend switch only if the eval overlap check shows fp16 and q8 spaces differ meaningfully; otherwise both dtypes share one embedderId space.

### Semantic indexing and fusion (QUAL-03, QUAL-04, QUAL-05, SRCH-03, SRCH-04)
- Embedded text: a context line `Reddit · r/{subreddit} · u/{author}`, then title, then body, truncated to the model's 256-token window. Placeholders (`[removed]`, `[deleted]`, `[Private video]`, `[Deleted video]`, empty) are stripped. An item with no real text left gets no vector, so it can never be a meaning match.
- Layout: a separate embed Worker inside the offscreen document (so embedding batches never block queries). The flat Float32Array vector scan lives in the existing search Worker. Vectors are stored in a new Dexie `embeddings` table (item id, embedderId, Float32Array) via a version upgrade. Backfill runs newest first, in length-bucketed batches, is resumable, and pauses or shrinks batches while the user is typing (query embedding gets priority).
- Fusion: own RRF (k=60) with keyword/meaning weights and a semantic similarity floor tuned on the test set. Keyword results return first (≤100 ms at 10k). Meaning results merge in with one re-render when they arrive. 1-2 character queries stay keyword-only.
- Re-ranker trial: a cross-encoder `ms-marco-MiniLM-L-6-v2` (~23 MB q8) re-ranks the top 20. It ships if top-3 hit rate improves ≥5 points AND the full merged + re-ranked list arrives within 300 ms p50 at 10k items on WASM (a total budget, not an add-on cap). **If it clearly improves results but exceeds 300 ms, do not drop it silently: stop and present the quality and latency numbers to the user to decide.** The pipeline keeps a re-rank slot (no-op when not shipped) either way.

### Search page (SRCH-05, SRCH-07)
- Meaning-only matches get a small shadcn `Badge` (secondary) "Similar in meaning" in the row's meta line next to the platform. Keyword matches keep their highlights and get no badge.
- Progress lives in the existing status line under the search field: "Semantic index 340 / 1,200 · on-device (WebGPU)". It is shown only while building or on error. When done, the line collapses to the normal count line, and model status moves to a tooltip on an info icon.
- Model load failure: keyword search keeps working; the status line says "Meaning search unavailable: {reason}" with a Retry button. Covered by tests.
- When meaning results arrive: a single swap with no animation, scroll stays at top, keyboard focus stays on the same item id if it is still present, and nothing re-renders if the merged order is unchanged.

### Claude's Discretion
- Dexie schema details for `embeddings` (chunked vs per-item rows), message names, worker file layout, batch sizes, the eval file format, and how the benchmark scripts measure 10k/50k latency (synthetic generator from Phase 1).

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/search/engine.ts`: `SearchEngine` interface (add/remove/search/browse/has/size) with the MiniSearch `KeywordEngine`. This is where the semantic leg, RRF and the re-rank slot plug in.
- `src/search/tokenize.ts`: shared tokenizer and light stemmer, used by the index and the highlighter.
- `src/search/search.worker.ts`: offscreen search Worker that reconciles the index from Dexie via `meta.seq` and liveQuery.
- `src/entrypoints/offscreen/main.ts`: offscreen main thread that owns chrome.runtime, the request/reply bridge to the Worker, and boot/failure handling.
- `src/messaging/protocol.ts`: typed `searchMsg` / `bgMsg` protocols (disjoint per context).
- `src/hooks/use-search.ts` (status: idle/building/ready/error), `src/components/status-line.tsx` (polite live region), `src/components/result-row.tsx`, `src/lib/highlight.tsx`.
- Phase 1 deterministic 10k/50k generator for benchmarks; `src/lib/test-hooks.ts` for dev-only seams (export hook goes here).

### Established Patterns
- Dexie is the source of truth; search structures are derived and rebuilt at offscreen start. Schema changes go through `db.version(n)` with no versionchange handler.
- Test hooks are guarded by `MODE !== 'production'`. The `pnpm check` gate is lint + typecheck + Vitest. Playwright e2e runs against `build:e2e`. shadcn-only lint (no arbitrary values in app code).

### Integration Points
- Offscreen document: add the embed Worker next to the search Worker. The search Worker receives vectors and query embeddings.
- `public/` for the ORT runtime and model files; manifest CSP for `wasm-unsafe-eval`; `scripts/assert-build.mjs` can assert no remote model URLs.
- Result row meta line (badge), status line (semantic progress / failure / Retry).

</code_context>

<specifics>
## Specific Ideas

- The user wants re-ranker trade-offs surfaced, not decided silently: if it helps quality but costs more than the 300 ms budget, present the numbers and ask.
- The 300 ms budget is about perceived lag: past ~300 ms the list reordering reads as a visible jump.

</specifics>

<deferred>
## Deferred Ideas

- Chunked embeddings for long items (consider if eval shows long-post recall problems).
- Larger or multilingual models (EmbeddingGemma, multilingual-e5) as an optional download in a later version.
- User API-key embeddings and provider switching (Phase 6, EMB-02/03).

</deferred>
