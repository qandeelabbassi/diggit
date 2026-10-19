# Project Research Summary

**Project:** Diggit
**Domain:** Privacy-first, local-only, read-only Chrome MV3 extension that syncs saved items from X, Reddit, YouTube (Watch Later / Liked) and LinkedIn via the user's logged-in sessions, and provides instant on-device hybrid (keyword + semantic) search
**Researched:** 2026-10-19
**Confidence:** MEDIUM overall (Stack HIGH for framework/storage/tooling, MEDIUM for embedding quality; Features MEDIUM; Architecture MEDIUM; Pitfalls MEDIUM, with per-platform endpoint details LOW-MEDIUM)

## Executive Summary

Diggit is a Chrome Web Store extension that sits between four content platforms and one user. It has no servers, no accounts and no analytics. Its value is recall: a vague half-memory should land the right saved item in the top few results, instantly, across platforms. Experts build this class of product as a thin, restartable MV3 service worker that only orchestrates; a long-lived offscreen document that hosts the embedding and search workers; on-demand injected UI, not permanent content scripts; and IndexedDB (Dexie) as the single source of truth, with every search structure treated as a rebuildable cache.

The recommended approach departs from the PROJECT.md "Proposed stack" in four places, and the stack research measured each one. (1) The overlay is an extension-origin iframe (`createIframeUi`), not a shadow root: on a hostile test page the shadow root leaked every keystroke to host listeners and polluted the host `<head>`, while the iframe leaked nothing. (2) Search is MiniSearch for the keyword leg, a flat `Float32Array` vector scan for the semantic leg, and our own ~20-line RRF for fusion, not Orama: Orama's hybrid measured about 280 ms p50 at 50k items versus about 100 ms for the replacement, and its fusion is a fixed 0.5/0.5 blend. (3) TypeScript is pinned to 6.0.x, because typescript-eslint does not yet support TS 7 and the lint gate matters. (4) Toolchain is pnpm on Node 24 LTS, with Node >= 22.12 as the floor. Embeddings use Transformers.js v4.3.1 (exact pin) inside a Worker in the offscreen document, with the model and ONNX runtime bundled in the package so nothing is fetched at runtime.

The key risks are operational, not architectural. Four private platform endpoints (X GraphQL, LinkedIn Voyager, YouTube Innertube, Reddit listing JSON) rotate without notice, so connector fragility is the main ongoing cost; the mitigation is per-platform transport choice, capture-and-replay of the site's own requests, tolerant zod-validated parsing, and a status model that reports breakage honestly per platform. Account safety is the second risk, especially LinkedIn, which probes installed extensions and restricts automation; the mitigation is a shared sync engine with hard throttling, a persisted circuit breaker, LinkedIn off by default behind consent, and never forging headers. The third is Web Store review (broad host permissions, remote code, disclosure), handled by optional per-platform host permissions, `activeTab` + `scripting` injection, bundled WASM with `'wasm-unsafe-eval'` only, and an in-product disclosure screen. A fourth, quieter risk is that search quality is assumed rather than measured; a 50-100 query half-memory golden set must exist before fusion is tuned.

## Key Findings

### Recommended Stack

Full detail in `.planning/research/STACK.md`. WXT ~0.21.4 on Vite 8.3.4, React 19.3.1, TypeScript 6.0.3, Tailwind 4.3.3 with shadcn CLI 4.22.1 (Radix base), Dexie 4.4.6 with `unlimitedStorage`, MiniSearch 7.2.0, `@huggingface/transformers` 4.3.1 (exact pin), zod 4.6.7, `@webext-core/messaging` 4.0.0, Vitest 5 / Playwright 1.64. Lint enforces "tokens only" with `eslint-plugin-better-tailwindcss` and a regex ban on arbitrary values and raw palette colours.

**Core technologies:**
- **WXT ~0.21.4**: MV3-native framework with runtime content-script registration, `createIframeUi`, Vitest plugin and zip/publish. Plasmo is unmaintained (last publish 2025-05).
- **Dexie 4.4.6 + `unlimitedStorage`**: source of truth; `liveQuery` works across extension contexts; 50k x 384 vectors write in 2.4 s and read in 0.9 s.
- **MiniSearch 7.2.0**: keyword leg (BM25+, prefix, fuzzy, field boost, filters); p50 about 50-60 ms even in a worst-case query matching 31k of 50k docs, about 2 ms for rare terms.
- **Flat Float32 vector scan + own RRF (k=60)**: exact, nothing to persist beyond the matrix; 50k x 384 scan about 40-46 ms in JS; RRF avoids BM25/cosine scale mismatch.
- **Transformers.js 4.3.1 + bundled `mdbr-leaf-ir` (q8 23 MB / fp16 46 MB), fallback `bge-small-en-v1.5`**: WebGPU fp16 gives about 13x faster backfill than WASM (50k in about 2-3 min vs 25-45 min). Model choice is MEDIUM until our own eval set runs.
- **shadcn CLI 4.22.1 with Radix base + cmdk 1.1.1 (`shouldFilter={false}`)**: sole component and token system; cmdk is quiet upstream, so the wrapper is kept repo-owned and replaceable.

**Critical version and config requirements:**
- Pin `@huggingface/transformers` exactly; it pulls a dev build of `onnxruntime-web`. Lock the lockfile and never float it.
- Extension CSP: `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`. Do not set COEP/COOP (they block cross-origin thumbnails on extension pages). Single-thread WASM plus WebGPU is the plan.
- Set `env.allowRemoteModels = false` and `env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('ort/')`. The default CDN is remote code, which MV3 rejects.
- Do not use `@xenova/transformers`, the official `openai` SDK (use a ~40-line fetch wrapper), `chrome.storage.sync` for anything sensitive, or `prettier-plugin-tailwindcss` (it conflicts with the ESLint class-order rule).

### Expected Features

Full detail in `.planning/research/FEATURES.md`. The closest rival is ContextBolt, which has local keyword search but gates semantic search behind a paid server tier. Dewey needs an account and subscription. No competitor combines cross-platform coverage including YouTube Watch Later/Liked, on-device semantic and keyword search, no account, a global palette, and free.

**Must have (table stakes):**
- Per-platform connect/enable/disable, with "also delete this platform's data".
- Resumable, checkpointed full backfill, plus incremental periodic sync and manual "Sync now", with polite throttling and jitter.
- Per-platform status with an error taxonomy and a human remedy for each error (logged out, rate-limited, platform changed, network). Silent failure is the top trust killer in this category.
- Failure isolation between platforms; read-only enforced at the connector interface.
- Stable identity `platform + native id`; upsert, never duplicate.
- Keyword search with prefix, typo tolerance and stemming; searches text, title, author/handle, subreddit/channel; ranked, not filtered; results show platform, author, snippet with highlight, date and link-out. Empty and "still importing" states.
- Global shortcut opens palette; focus on open; full keyboard navigation; Esc closes; popup fallback on restricted pages; overlay isolated from host CSS and keys.
- Full view: browse, platform filter, date filter (with honest "posted" vs "saved" labelling), sort, status panel, Sync now, light/dark.
- Onboarding: plain-language privacy, login detection that degrades to "couldn't tell, try anyway", per-platform opt-in, first sync with progress, teach the shortcut.
- Settings: embedding provider (on-device default; opt-in own key with blocking disclosure), model status, delete-all and per-platform delete, theme.
- Web Store readiness: MV3, minimal justified permissions, privacy policy, accurate listing, trademark disclaimer.

**Should have (differentiators):**
- Hybrid keyword + semantic ranking in one list, tuned on a half-memory golden set (the core promise; HIGH complexity).
- On-device embeddings by default, verifiable in the DevTools network tab.
- Command palette on any page with popup fallback (no competitor in the category has this).
- Honest connector health with "last successful sync" and a local "copy diagnostics" (no item text).
- Retention beyond platform caps: no delete-on-absence, so Reddit's ~1,000-save window becomes an archive.
- Search coverage indicator ("Searching 8,214 items: X 3,100, Reddit 900, YouTube 4,214").

**Pull into v1 (cheap, trust-critical, added beyond PROJECT.md):**
- Local JSON/CSV export and import (export doubles as the only backup; listing caps mean lost local data cannot be re-fetched).
- Demo-data mode for reviewers (also a reviewer test path).
- "Still importing" banner and model-readiness UX.

**Defer (v2+):**
- Inline query filter syntax, "why this matched" hints, recency tie-break tuning, result-level keyboard actions, import from platform data-export files (Reddit 1,000-cap users), per-platform sync frequency choice.
- Instagram/TikTok, deep content indexing (transcripts, comment threads, article text), local tags/collections, opt-in "ask your saves" with the user's own key, other browsers.

**Anti-features (recommend adding to Out of Scope in PROJECT.md):** tags/folders/notes/AI auto-tagging, general web-page bookmarking, Notion/Sheets/Obsidian integrations, telemetry or crash reporting, media archiving, hooking the platforms' own save buttons, aggressive background polling, sharing.

### Architecture Approach

Full detail in `.planning/research/ARCHITECTURE.md`. The shape is a thin restartable service worker (scheduling and orchestration only, holds no authoritative state), a long-lived offscreen document (one per extension, `WORKERS` reason) hosting a search worker and an embedding worker, on-demand overlay injected via `activeTab` + `scripting`, and Dexie as the only durable store. Search structures are caches rebuilt from Dexie, with a sequence-numbered change feed as the bridge.

**Major components:**
1. **Service worker**: alarms, sync scheduler, connector runner, settings and permissions, `ensureOffscreen()`, command-to-overlay injection. Must survive termination at any moment.
2. **Connectors + Transports**: one folder per platform implementing `detect / listPage / normalize`; never touch the DB, scheduler or each other. Transport is either SW `fetch` or an injected function running in a platform tab (same-origin, indistinguishable from the site's own traffic).
3. **Sync engine**: per-connector slices, each page checkpointed in the same IndexedDB transaction as its items; lease + recovery; pure state machine; per-platform throttle, backoff and circuit breaker; never deletes on absence.
4. **Offscreen document**: search worker (keyword + vector matrix + RRF + display cache) and embedding worker (provider interface; local Transformers.js by default, opt-in OpenAI-compatible later). Search and embedding are separate so keystrokes are never queued behind batches.
5. **Data layer (Dexie)**: `items`, `embeddings` (per-item binary rows tagged with `embedderId`), `tombstones`, `syncState`, `syncRuns` (diagnostics, no content), `meta` (seq counter). Single-writer discipline: SW writes items, offscreen writes embeddings, search is read-only.
6. **UI surfaces**: overlay (extension-origin iframe), popup (fallback), full page `app.html`. All three share one React palette component and one token source; they talk to search over a port and to everything else over typed RPC.

**Key patterns:**
- Assume the SW dies: checkpoint per page in one transaction; resume by alarm; idempotent upserts make repeats safe.
- Change feed (`seq`) between data layer and indexer; messages are hints, IndexedDB is correctness.
- Transport abstraction with ordered strategies per connector: capture-and-replay of the site's own request template, then passive capture of the site's own responses, then DOM parse as last resort. Never hard-code queryIds, and never forge headers.
- Two-phase progressive search: keyword results immediately, fused results when the query embedding returns. Debounce the embed leg, cancel stale queries by `qid`.
- On-demand injection: no `<all_urls>` content script; `commands` grants `activeTab`; `executeScript` fails on restricted pages and falls back to `openPopup()` (Chrome 127+).

**Recommended transport per platform:** `service-worker` for Reddit (stable public listing JSON, lowest risk); `tab` for YouTube (needs `ytcfg` and SAPISIDHASH from the page), X (capture-and-replay) and LinkedIn (strictest throttle, build last). Keep the abstraction so a connector can flip after spikes.

**Host permissions:** all four platform origins and `api.openai.com` declared as `optional_host_permissions`, requested when the user clicks Connect (or opt-in). Install-time permissions: `storage`, `unlimitedStorage`, `alarms`, `offscreen`, `scripting`, `activeTab`, plus `commands`.

### Critical Pitfalls

Full detail in `.planning/research/PITFALLS.md`. Ranked by severity for this product:

1. **Account flags from sync behaviour (LinkedIn above all).** Developers test with one account and no throttling; LinkedIn detects automation and probes for installed extensions (about 6,000 IDs, reported April 2026). **Avoid:** user-initiated first backfill with a visible warning; 1 request in flight per platform; 1.5-4 s jitter between pages (LinkedIn 3-6 s); hours between background cycles; persisted circuit breaker on 429/403/challenge/HTML-where-JSON-expected; never forge headers or client-transaction IDs; LinkedIn off by default behind an explicit consent toggle; no `web_accessible_resources` on linkedin.com; copy says "designed to be gentle", never "safe" or "undetectable".

2. **Endpoint churn and wrong transport choice.** X queryIds rotate and may need a fresh `x-client-transaction-id`; LinkedIn queryIds are version-pinned; YouTube needs SAPISIDHASH and rotating client versions. A CWS update takes days to weeks, so hard-coded fixes are too slow. **Avoid:** a transport spike per platform before its connector; capture-and-replay or passive capture of the site's own requests; zod validation with "unknown shape is an error, never 0 items"; logged-out redirect maps to `auth_required`, not `schema_changed`; fixture contract tests; a manual smoke checklist before each release; keep trimmed raw payloads so parser fixes re-normalize locally.

3. **Capped listings treated as complete (mirror semantics).** Reddit exposes about 1,000 saves; X bookmarks and YouTube Watch Later have caps too. Mirror semantics would delete the only remaining copy of old items. **Avoid:** accumulate, never mirror; no set-difference deletes; `completeness: 'full' | 'windowed'` per connector; `backfill_reached_end` vs `backfill_hit_cap` recorded and shown; dedupe on stable platform IDs.

4. **MV3 service worker killed mid-sync.** 30 s idle, 5 min per event, 30 s per fetch response; alarms have a 30 s minimum and do not wake a closed browser. **Avoid:** SW as a stateless dispatcher; leases; durable per-page checkpoints; long work in the offscreen document or a tab; register listeners synchronously at top level; recreate alarms on every start; automated kill-mid-sync test.

5. **Remote code and runtime asset fetching.** Transformers.js defaults to a CDN for ORT WASM and to the Hugging Face Hub for weights. Relaxing CSP or loading remote scripts is a remote-code rejection. **Avoid:** bundle ORT assets and the default model; `wasmPaths` via `runtime.getURL`; `allowRemoteModels = false`; CSP limited to `'wasm-unsafe-eval'`; CI grep for remote script/WASM URLs and `eval`; test the packed zip offline.

6. **Overlay breaks on hostile pages and leaks keystrokes.** The overlay decision below resolves the shadow-root variant. The iframe overlay still needs: `use_dynamic_url` on its `web_accessible_resources` entry; a `color-scheme: dark` host test; idempotent injection; and a hostile-page Playwright suite.

7. **CWS policy failures.** Excessive permissions, missing prominent in-product disclosure (a policy link alone is insufficient even for local-only processing), privacy policy and dashboard disclosures that disagree with behaviour, and reviewers who cannot test without four logins. **Avoid:** optional host permissions; specific per-permission justification; onboarding disclosure screen with an explicit click; Limited Use sentence in the policy; demo-data mode in test instructions; Unlisted pre-review upload after connectors exist.

8. **Search quality assumed, not measured.** Tweets and titles are short; `[removed]`/`[Private video]` placeholders pollute embeddings; RRF with default k=60 flattens top ranks; model prefixes are silently required; a model or dtype change means a full re-embed in a new vector space. **Avoid:** a 40-100 query half-memory golden set built on real (never committed) data, reporting recall@3/@10 and MRR on every retrieval change; placeholder filtering; versioned embedding text recipe; `embedderId = model + dtype` stored with every vector; never mix spaces; never silently fall back between local and cloud.

Also: **credential hygiene.** Never persist, log, export or include in diagnostics the cookie values (`li_at`, `JSESSIONID`, `ct0`, SAPISID). Read them transiently and only in a same-origin request, or not at all. Diagnostics carry platform name and error code only, never item text or URLs.

## Implications for Roadmap

The research supports an 11-phase structure. The ordering follows dependencies first (data layer, then search and sync skeletons, then one easy connector end-to-end, then the core-value embedding work, then UI, then harder connectors, then hardening), and puts the riskiest platform (LinkedIn) last so the product is usable early. Phases 7-9 may overlap with 6 and 10 once phases 3 and 4 are done.

### Phase 1: Foundation and data layer
**Rationale:** Everything depends on the schema, multi-context rules and MV3 skeleton. Permission set and CSP are cheaper to get right now than to change under review.
**Delivers:** WXT scaffold on pinned versions; manifest with minimal permissions, optional host permissions and WASM CSP; typed messaging with disjoint message types per context; Dexie schema with `seq` change feed, tombstones and versioned migrations; `SavedItem` type and `searchableText` builder; `ensureOffscreen()` single-flight with ready handshake; token source and ESLint token/arbitrary-value lint with kitchen-sink page; ESLint import-boundary rule for `connectors/`; synthetic 10k/50k fixture generator; export-ready schema.
**Addresses:** connector isolation and read-only enforcement (structural), permission minimalism, storage durability groundwork.
**Avoids:** Pitfalls 1 (manifest), 13 (UI drift), 18 (offscreen races), 9 (multi-context migration rules), 21 (manifest hygiene).
**Research flag:** LOW. Standard patterns; verify Dexie `versionchange` behaviour with the offscreen document open.

### Phase 2: Search core on synthetic data
**Rationale:** The search API is the seam between data and all three UI surfaces; it can be built and benchmarked before any connector exists. Validating "instant at 10k/50k" early keeps the core value honest.
**Delivers:** Offscreen search host and worker; MiniSearch keyword leg behind a `SearchIndex` interface (Orama swappable back in); flat `Float32Array` vector matrix with platform/date bitmasks; own RRF with weights and similarity floor; query-port protocol with `qid` cancellation and keyword-then-fused phases; minimal full-page search UI; benchmark harness at 10k and 50k. Keep a stage boundary after fusion where a re-ranker could later sit (see Open Item).
**Uses:** MiniSearch 7.2.0, own vector index and RRF.
**Implements:** search host, two-phase progressive results, derived-index-from-Dexie rule.
**Avoids:** Pitfalls 9 (serialized index as source of truth), 8 (search on UI thread or SW), Anti-pattern 7 (mixing score scales).
**Research flag:** MEDIUM. Re-run 10k/50k benchmarks on target hardware (Apple Silicon and a low-end Windows laptop); confirm content-script-to-offscreen message delivery (docs imply it, do not state it).

### Phase 3: Sync engine skeleton with a fake connector
**Rationale:** Every connector depends on the engine's checkpoint, lease, throttle and status semantics. Getting resume-after-kill right once, with a fake connector, prevents re-solving it four times.
**Delivers:** Pure, exhaustively tested status state machine; slice runner with per-page transactional checkpoint; lease and recovery on wake; alarm scheduler with recreate-on-start; token-bucket throttle, jittered backoff and persisted circuit breaker; `Transport` interface with SW and tab implementations (`TabHost` finds or creates an inactive tab and closes only what it created); per-connector `syncState`; `syncRuns` diagnostics without content; status UI driven by a single `(status, errorCode) -> sentence` table.
**Addresses:** resumable backfill, incremental sync, Sync now, per-platform status, failure isolation, polite throttling.
**Avoids:** Pitfalls 2 (circuit breaker in shared engine), 4 (no mirror semantics; `windowed`/`full` completeness), 5 (SW killed mid-sync), 19 (diagnostics without content).
**Research flag:** MEDIUM. Needs the automated kill-the-service-worker-mid-backfill test; decide the idle policy for the alarm cadence.

### Phase 4: Reddit connector end to end
**Rationale:** Reddit has the most stable public listing JSON and the lowest account risk, so it yields real data early. It exercises the `windowed` completeness path (1,000 cap), the optional-permission onboarding flow and the status UI on live data.
**Delivers:** Reddit connector on SW transport (`saved.json`, `after` cursor, `t3`/`t1` normalizers, placeholder filter, NSFW flag); zod validation; fixture contract tests; per-platform connect with `optional_host_permissions`; cap copy in status.
**Addresses:** Reddit saved posts and comments; retention beyond the cap (no delete on absence).
**Avoids:** Pitfalls 4, 15 (Reddit specifics), 3 (fixtures and strict validation).
**Research flag:** MEDIUM. Spike to confirm cookie `.json` vs `oauth.reddit.com` with `token_v2` (auth rules reportedly changed mid-2026, single source), and the actual cap and cursor-end behaviour.

### Phase 5: Embeddings pipeline and hybrid tuning (core value)
**Rationale:** Central claim and largest technical risk. Depends on the offscreen host (Phase 2) and real data (Phase 4), and needs its own tuning loop.
**Delivers:** `EmbeddingProvider` interface with `spaceId`; Transformers.js v4.3.1 in a Worker inside the offscreen document; bundled `mdbr-leaf-ir` q8/fp16 plus local ORT assets; WebGPU feature-detect with WASM q8 fallback; persisted embedding queue with query priority, batching (8-16 per chunk) and idle-dispose policy; progressive "semantic index N / M" UX; versioned text recipe with placeholder and minimum-length filters; golden set of 40-100 half-memory queries on real Reddit data, with recall@3/@10 and MRR; RRF weight, k and floor tuning; model choice confirmed (leaf-ir vs bge-small).
**Uses:** `@huggingface/transformers` 4.3.1; `embeddings` store with binary vectors and fingerprints.
**Avoids:** Pitfalls 8 (blocking, bloat, backend drift), 6 (remote assets), 10 (search quality assumed), 9 (vectors as nested arrays).
**Research flag:** HIGH. Worker-inside-offscreen placement, WebGPU device-loss recovery, fp16 vs q8 vector agreement, English-only vs multilingual decision, and the golden set itself are all unverified.

### Phase 6: Overlay, popup palette and hostile-page spike
**Rationale:** The overlay is the primary surface, so its isolation strategy is decided here, before UI polish. The spike runs first.
**Delivers:** `activeTab` + `commands` flow to `executeScript` to `createIframeUi` (`palette.html`, `use_dynamic_url`); idempotent injection with toggle; `openPopup()` fallback on restricted pages, with a documented alternative; shared palette component across overlay, popup and full page; keyboard handling (Esc, arrows, Enter, IME composition); onboarding check of `commands.getAll()` with a remap link; hostile-page Playwright suite (62.5% root font size, strict CSP, `color-scheme: dark`, global hotkeys, fullscreen YouTube, PDF, chrome://newtab, Web Store).
**Addresses:** global shortcut palette, popup fallback, overlay isolation, instant open.
**Avoids:** Pitfalls 1 (no `<all_urls>`), 11 (hostile pages, keystroke leakage), 23 (openPopup reliability), 22 (Chrome-only UX gaps).
**Research flag:** MEDIUM. Confirm iframe on X, Reddit, YouTube and LinkedIn with real activeTab; confirm `openPopup()` from a command handler; decide idle policy (keep warm vs recreate) and per-tab memory.

### Phase 7: YouTube connector (tab transport)
**Rationale:** Second connector introduces the tab transport on a platform with a relatively stable internal API, and proves the transport abstraction before the two hardest platforms.
**Delivers:** Watch Later (`VLWL`) and Liked (`VLLL`) via Innertube `browse` with `ytcfg` context read in a youtube.com tab; SAPISIDHASH derived from `document.cookie` in a same-origin request; tolerant parser for `playlistVideoRenderer` and `lockupViewModel`; placeholder filter; `savedAtPrecision: 'synced'` with `listIndex`; same video in two lists = one item, two collections.
**Addresses:** YouTube Watch Later and Liked.
**Avoids:** Pitfalls 3, 16 (YouTube quirks), 20 (URL rebuilding).
**Research flag:** HIGH. Confirm `browseId` values, renderer shapes, default ordering, continuation expiry, and the SAPISIDHASH formula against current behaviour.

### Phase 8: X connector (capture-and-replay)
**Rationale:** Highest fragility and most volatile endpoint; needs the mature engine and transport from earlier phases. Built after YouTube so the template-capture pattern is proven once.
**Delivers:** Capture of the page's own `Bookmarks` request as a template (MAIN-world hook registered at `document_start` for the duration of capture) stored in `syncState`; replay with cursor only, 800 ms-plus pacing, long wait on 429; passive scroll-capture fallback of the page's own responses; `Bottom` cursor handling; `TimelineTweet` normalizer including `note_tweet`; `CAPTURE_NEEDED` and `SCHEMA_DRIFT` statuses.
**Addresses:** X bookmarks.
**Avoids:** Pitfalls 2, 3 (never forge `x-client-transaction-id`), 4 (cap treated as end-of-data).
**Research flag:** HIGH. Confirm whether Bookmarks needs `x-client-transaction-id`, MAIN-world hook timing, and cap behaviour on current accounts.

### Phase 9: LinkedIn connector (consent-gated, strictest throttle)
**Rationale:** Highest account and legal risk, and no verified public saved-posts endpoint. Built last, off by default, and removable without touching other platforms.
**Delivers:** Saved-posts capture via the page's own Voyager request template (`csrf-token` from `JSESSIONID` read transiently); offset paging; `included[]` URN resolution; DOM scroll fallback on `/my-items/saved-posts/`; 3-6 s jitter; small `count`; explicit informed-consent toggle with risk copy; no `web_accessible_resources` on linkedin.com; type-tagged items (post, article, job, event); "see more" truncation handled with open-original.
**Addresses:** LinkedIn saved posts.
**Avoids:** Pitfalls 2 (LinkedIn specifics), 17, and the many-concurrent-requests gotcha.
**Research flag:** HIGH. No verified public write-up of the saved-posts query exists. Capture spike and fixtures required before planning.

### Phase 10: Full page, onboarding, settings and data control
**Rationale:** Once all connectors exist, surfaces can be completed against real status and data. Export and delete are trust requirements and must exist before launch.
**Delivers:** Full view (browse, platform and date filters with posted/saved labelling, sort, virtualized list, status panel, Sync now, coverage counts, still-importing banner); onboarding (privacy explanation, login detection with graceful degradation, per-platform opt-in, first sync with progress, shortcut teaching, skippable); settings (embedding provider; opt-in OpenAI key with blocking consent screen, cost estimate, "test key", stop-and-delete path; model status; theme); delete-all and per-platform delete; JSON/CSV export and import; demo-data mode; "copy diagnostics" button.
**Uses:** `@wxt-dev/storage` for settings; `chrome.storage.local` with `TRUSTED_CONTEXTS` for the key.
**Addresses:** full view, onboarding, settings, data control, cloud opt-in provider (new `spaceId`, re-embed with progress, never mix spaces).
**Avoids:** Pitfalls 9 (export), 12 (API key handling and consent), 14 (account-switch detection), 7 (in-product disclosure).
**Research flag:** MEDIUM. Date semantics per connector (posted vs saved) must be decided before the date filter is built; OpenAI per-token pricing must be confirmed at implementation time.

### Phase 11: Hardening and Web Store submission
**Rationale:** Store submission is the last step per PROJECT.md. Everything it verifies must already be stable.
**Delivers:** Permission audit (every permission and host maps to a named feature and a dashboard justification); packaged-zip offline test with network disabled; CI guard grepping the built extension for remote URLs and `eval`; no-logins reviewer path via demo mode; Unlisted pre-review upload; privacy policy with Limited Use sentence, aligned to dashboard disclosures and listing copy; "not affiliated" disclaimer and no platform logos in name or icon; known-issues page; per-connector kill switches; connector fixture refresh; index snapshot only if measured cold-start exceeds about 1.5 s.
**Addresses:** Web Store readiness, trust signals, launch.
**Avoids:** Pitfalls 6, 7, 19, 21, 22.
**Research flag:** LOW-MEDIUM. Policies are documented; verify package-size limit (unverified), `unlimitedStorage` and `wasm-unsafe-eval` justification text, and branding rules on the day of submission.

### Phase Ordering Rationale

- **Data and search before connectors:** the search API and schema are the seams everything uses; both can be benchmarked on synthetic data.
- **Engine before connectors, one connector before many:** checkpoint, lease, throttle and status semantics are the hardest shared logic; Reddit is the cheapest real-data test of them.
- **Embeddings before the overlay and before the hard connectors:** the core-value claim needs tuning on real Reddit data early, and the overlay should be built against a finished search API.
- **Connectors by ascending fragility:** Reddit, YouTube (first tab transport), X (template capture), LinkedIn (consent-gated, last).
- **Export and delete before launch, not after:** they are the only recovery paths for data the platforms will not re-serve.

### Research Flags

Phases likely needing `/gsd-plan-phase --research-phase` during planning:
- **Phase 2:** search benchmark on target hardware; content-script-to-offscreen message delivery.
- **Phase 4:** Reddit auth (cookie vs bearer), actual cap and cursor-end behaviour.
- **Phase 5:** Worker-inside-offscreen placement, WebGPU device-loss recovery, fp16/q8 agreement, English-only vs multilingual, golden set construction.
- **Phase 6:** real-site activeTab flow, `openPopup()` from command handler, idle policy.
- **Phase 7:** YouTube browseIds, renderer shapes, continuation expiry.
- **Phase 8:** X `x-client-transaction-id` requirement, MAIN-world hook timing, cap behaviour.
- **Phase 9:** LinkedIn saved-posts endpoint and response shape (no public write-up found).
- **Phase 10:** date semantics per connector; OpenAI pricing.

Phases with standard patterns (skip research-phase):
- **Phase 1:** WXT scaffold, Dexie schema and migrations, MV3 manifest and CSP, ESLint import boundaries.
- **Phase 3:** state machines, leases and throttling are standard once MV3 lifecycle rules are known; the kill-mid-sync test is designed in the phase.
- **Phase 11:** policies are documented; only day-of-submission checks remain.

## Confidence Assessment

| Area | Confidence | Notes |
|------|------------|-------|
| Stack | HIGH (framework, UI, storage, tooling); MEDIUM (embedding model quality) | Versions from npm registry on 2026-10-19; spikes on Chrome 155/156 headless. Leaf-ir quality numbers are vendor-reported; the ONNX repo has low download volume. Our own eval set is the arbiter. |
| Features | MEDIUM | Competitor claims from vendor pages and store listings. UX patterns and Web Store policy are HIGH. Per-platform specifics LOW-MEDIUM. |
| Architecture | MEDIUM | MV3 lifecycle, offscreen, activeTab and commands are HIGH (official docs). Private-endpoint details MEDIUM/LOW: undocumented, rotating, cross-checked only against open-source tools and write-ups. |
| Pitfalls | MEDIUM | Chrome platform and CWS policy HIGH. Endpoint behaviour and LinkedIn enforcement MEDIUM-LOW. Anything marked "verify" must be spiked before it drives design. |

**Overall confidence:** MEDIUM. The platform and tooling foundation is solid enough to plan against now. Uncertainty concentrates in the four private connectors and in search quality; both need hands-on spikes and a real evaluation set.

### Decisions and Changes Versus PROJECT.md "Proposed Stack"

| PROJECT.md (proposed) | Recommendation | Reason |
|-----------------------|----------------|--------|
| Overlay in a shadow root (`createShadowRootUi`) | **Extension-origin iframe** (`createIframeUi`, `palette.html`) | Measured on a hostile page: shadow root leaked all four typed keys to host capture listeners, polluted host `<head>` via `@property`, and needed rem/font/portal workarounds. Iframe leaked zero keys, needed no workarounds, works under a strict page CSP. Shadow-root recipe kept as documented fallback. Trade-off: `web_accessible_resources` makes the extension detectable; mitigated with `use_dynamic_url`. |
| Orama (hybrid keyword + vector) | **MiniSearch + flat Float32 vector scan + own RRF**, behind a `SearchEngine` interface | Orama hybrid at 50k measured about 280 ms p50 vs about 100 ms; Orama inserts 2.3x slower; its vector persistence converts to `number[]`; its fusion is a fixed 0.5/0.5 min-max blend. Orama remains swappable at 10k or less. |
| TypeScript (unpinned) | **TypeScript 6.0.3**, pinned | typescript-eslint 8.72 peers `<6.1.0`; TS 7 would break the lint gate. Revisit when typescript-eslint supports TS 7. |
| Node (unspecified) | **Node 24 LTS recommended, minimum 22.12** | Vite 8 and Vitest 5 require it; pin via `.nvmrc` and `engines`. |
| Package manager (unspecified) | **pnpm 10.x** | WXT default; avoids the npm optional-dependency bug that broke the Vite 8 install on npm 10. |
| Embedding runtime (unspecified) | Transformers.js 4.3.1 exact pin; WebGPU first with WASM q8 fallback; **model and ORT bundled** | Backfill about 13x faster on WebGPU; bundling removes the Hub host permission and first-run network call. |

**Additions to PROJECT.md scope (cheap, trust-critical):** JSON/CSV export and import in v1; delete-all and per-platform delete; "still importing" banner and coverage counts; no-delete-on-absence policy; model-readiness UX; demo-data mode for reviewers; copy-diagnostics button.

**Recommended additions to Out of Scope:** tags/folders/collections/notes and AI auto-tagging; general web-page bookmarking; Notion/Sheets/Obsidian integrations; telemetry and crash reporting; media archiving and permanent copies; hooking platform save buttons; aggressive background polling; sharing.

### Open Item (not decided; not a v1 commitment)

**Optional re-ranking stage.** The user has not decided whether to add a re-ranker. Design the search pipeline so a re-rank stage can sit after RRF fusion behind an interface, without building it in v1. Candidates, to evaluate after the golden set exists:
- **On-device cross-encoder** via Transformers.js, keeping "nothing leaves the device" intact. Expect bundle-size and latency cost; measure against the instant-results budget.
- **Later, opt-in cloud rerankers using the user's own key** (for example Cohere Rerank; TypeSafe Jev if it matures). These would follow the same consent, disclosure and separate-space rules as the cloud embedding provider.

Do not schedule re-ranking as a phase. Only ensure the Phase 2 search API has a stage boundary where a re-ranker could be inserted.

### Gaps to Address

- **LinkedIn saved-posts endpoint:** no verified public description of query, variables grammar or response shape. Capture spike and fixtures in Phase 9; treat as experimental and off by default.
- **X Bookmarks and `x-client-transaction-id`:** unverified whether Bookmarks requires it. Capture spike in Phase 8. Do not forge the header under any outcome.
- **Reddit auth model and cap:** cookie `.json` vs `oauth.reddit.com` with `token_v2` is single-source; the ~1,000 cap is MEDIUM. Spike in Phase 4.
- **YouTube renderer shapes and browseIds:** inferred from open-source tooling. Spike in Phase 7.
- **Embedding model choice:** leaf-ir numbers are vendor-reported. Decide with the golden set in Phase 5, bge-small as fallback. Multilingual corpora would change the choice to multilingual-e5-small (118 MB q8) and need a CJK tokenizer.
- **Embedding Worker inside offscreen, WebGPU device-loss recovery:** tested only on the offscreen main thread, headless. Phase 5.
- **Content-script-to-offscreen messaging:** docs imply but do not state delivery. One-hour spike in Phase 2; fallback is an SW relay (about 1 ms extra).
- **iframe overlay on real sites:** hostile-fixture tested only. Real-site activeTab tests in Phase 6 (X, Reddit, YouTube fullscreen, LinkedIn, a COEP page, `color-scheme: dark`).
- **Chrome Web Store package-size limit:** not confirmed from docs. Keep the package under about 150 MB for install UX; confirm at submission in Phase 11.
- **Date semantics:** platforms expose post date, not always save date. Decide per connector before the date filter in Phase 10.
- **`chrome.action.openPopup()` from a command handler:** Chrome 127+ confirmed, command-handler behaviour not stated. Test in Phase 6; fall back to `windows.create` if unreliable.
- **Radix vs Base UI:** STACK recommends Radix (low reversal cost early). Confirm at `shadcn init`.
- **Idle policy for overlay iframe and model session:** keep-warm vs recreate; per-tab memory with React resident. Measure in Phases 5 and 6.
- **Multiple Chrome profiles and account switching:** separate library per profile; identity check on sync. Verify in Phases 3 and 10.
- **Chrome 148 structured-clone messaging:** relevant only if vectors cross messaging; the design keeps vectors inside the offscreen/IDB boundary, so low priority.

## Sources

### Primary (HIGH confidence)
- npm registry, queried 2026-10-19: wxt 0.21.4, vite 8.3.4, react 19.3.1, typescript 6.0.3 / 7.0.2, typescript-eslint 8.72.0 (peer `<6.1.0`), tailwindcss 4.3.3, shadcn 4.22.1, radix-ui 1.8.1, cmdk 1.1.1, minisearch 7.2.0, @orama/orama 3.1.18, @huggingface/transformers 4.3.1, dexie 4.4.6, zod 4.6.7, vitest 5.0.5, @playwright/test 1.64.1, eslint-plugin-better-tailwindcss 4.9.1
- Chrome for Developers: offscreen API, service worker lifecycle, alarms, activeTab, commands, action (`openPopup` Chrome 127+), web_accessible_resources (`use_dynamic_url`), storage (`setAccessLevel`, `unlimitedStorage`), CSP reference, cross-origin isolation
- Chrome Web Store: troubleshooting violations, review process, user-data FAQ, Limited Use policy, program policies
- WXT documentation: content scripts, FAQ (rem fix), unit and E2E testing, messaging
- shadcn changelog (Base UI default July 2026; Radix not deprecated; unified `radix-ui` package)
- First-party spikes run 2026-10-19 (outside repo): 50k-item MiniSearch / Orama / flat-scan benchmark; Playwright + Chrome 155 embedding throughput; MV3 offscreen embedding test (CSP failure and fix); Dexie 50k-vector persistence; WXT + Vite 8.3.4 + Tailwind 4.3.3 shadow-root vs iframe overlay on hostile page; ESLint token-enforcement run

### Secondary (MEDIUM confidence)
- Hugging Face model repos and file listings (leaf-ir, bge-small, multilingual-e5-small, MiniLM sizes); model cards (vendor-reported quality)
- Transformers.js in MV3 extensions: Hugging Face blog and community write-ups
- twitter-web-exporter (Bookmarks interceptor, `bookmark_timeline_v2` shape); X bookmarks capture-and-replay gist
- yt-dlp YouTube extractor (SAPISIDHASH formula, innertube headers)
- Voyager endpoint notes (csrf-token = JSESSIONID, restli headers, version-pinned queryId, start/count paging)
- Reddit ~1,000 saved-listing cap (PRAW docs as quoted by vendor blogs)
- BleepingComputer: LinkedIn probing for 6,000+ installed extensions (April 2026)
- Orama persistence and performance guidance; RRF discussions (k=60)
- Competitor vendor pages: Dewey, ContextBolt, Raindrop help, Readwise Reader, Mymind, Fabric
- Rewind/Limitless wind-down (9to5mac, December 2025)

### Tertiary (LOW confidence, needs validation)
- LinkedIn automation restriction guidance (vendor sources with commercial bias)
- X scraping terms; X bookmark limits (vendor blog, unconfirmed)
- YouTube Watch Later cap of about 5,000 (single developer blog)
- Reddit `.json` auth change mid-2026 and `token_v2` (single source)
- Chrome Web Store package-size limit (unverified)
- Claimed August 2026 Web Store tightening on data collection (third-party blog, unverified)
- Heyday and Glasp: not evaluated (no official feature documentation found)

---
*Research completed: 2026-10-19*
*Ready for roadmap: yes*
