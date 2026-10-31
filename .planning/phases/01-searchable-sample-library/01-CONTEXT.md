# Phase 1: Searchable Sample Library - Context

**Gathered:** 2026-10-31
**Status:** Ready for planning

<domain>
## Phase Boundary

User can load Diggit unpacked in Chrome, open its full page, turn on demo mode and find items in a sample library (40 hand-written items, or a generated 10,000-item library) by keyword, with typo and prefix tolerance, highlighted matches, newest-first browsing that scrolls smoothly at 10k, and light/dark/system theme. This phase lays the foundation every later phase reuses: WXT MV3 scaffold, Dexie database, off-thread search service in the offscreen document, and shadcn-only UI with lint enforcement.

Requirements: SRCH-01, SRCH-06, VIEW-01, SET-03, SET-04, LNCH-01.

Out of this phase: semantic search, embeddings, RRF fusion (Phase 3); real connectors (Phase 2+); overlay/palette (Phase 4); platform/date filters and settings page (Phase 6).

All visual, copy, interaction and demo-data decisions are locked in `01-UI-SPEC.md` (approved 2026-10-31). Its "Open Items for the Planner" defaults are accepted unless noted below.

</domain>

<decisions>
## Implementation Decisions

### Search architecture
- Keyword search runs in a dedicated Worker inside the offscreen document from day one (the final layout; Phase 3 embeddings and the Phase 4 overlay share this one search service). The service worker creates the offscreen document on demand (check `runtime.getContexts` first); the full page talks to it via typed messaging (`@webext-core/messaging`).
- The index is rebuilt from Dexie each time the offscreen document starts (well under 1 s at 10k). No persisted MiniSearch snapshot in Phase 1; Dexie is the source of truth and the index is derived.
- Code is shaped behind a `SearchEngine` interface (add / remove / search / browse) with a MiniSearch keyword leg, so the semantic leg and RRF plug in at Phase 3 without changing callers.
- Match tuning: prefix matching on every term, fuzzy 0.2 on terms of 4+ characters, AND-style combine; field boosts title 2, author/context 1.5, text 1. Matched terms (including prefix/fuzzy matches) are returned to the UI for highlighting (no second matcher in the UI).

### Data model and storage
- One Dexie `items` table; id = `platform:nativeId` (demo items use a `demo` native id namespace). Indexes on sort date, `platform` and `isDemo`. Fields per the UI-SPEC Demo Data Contract: `platform`, `author`, `context?`, `title?`, `text`, `url`, `dateKind` (`posted`|`saved`), date, `media?`, `isDemo`. Keep field names stable for Phase 6 date semantics.
- Extension pages write through one shared db module; the search Worker watches for changes (Dexie live queries / change notification) and updates its index incrementally. Verify Dexie `versionchange` behaviour with the offscreen document open.
- The 10k test library is generated in the browser at click time from a fixed seed (deterministic, same items every time); no large fixture shipped in the package. The same generator also produces 50k for benchmarks/tests.
- Newest-first list and search results: the search Worker returns ordered ids (plus matched terms); the page loads only the visible rows from Dexie (`bulkGet`) as the virtualizer needs them.

### Tooling and testing
- Test depth: Vitest (search engine, db module, generator, snippet/highlight helpers; fake-indexeddb) + Playwright smoke test against the built unpacked extension + kitchen-sink page screenshots and axe in light and dark + the scripted 10k scroll performance trace (no long task over 50 ms).
- Screenshot baselines are recorded locally on macOS for now (Playwright per-OS suffix); a Linux CI baseline set comes later when the repo has a remote.
- One `pnpm check` script (lint + typecheck + tests) is the gate every plan must pass. No CI in Phase 1 (repo has no remote).
- List virtualization uses `@tanstack/react-virtual` (resolves UI-SPEC open item 10).

### Post-research decisions (2026-10-31, user accepted recommendations)
- Light stemming: a small suffix stripper inside the one shared tokenizer module (`processTerm`), used by both the search Worker and the highlighter, so "agency" matches "agencies" and "price" matches "pricing". Highlighting stays consistent because both sides use the same tokenizer.
- Browse path: the no-query newest-first list is read on the page from Dexie (`orderBy` sort date, reverse, `primaryKeys`), so it is live and available while the index builds. `SearchEngine.browse()` is still implemented and tested in the Worker for Phases 4 and 6 (faster at 50k). Search results (with a query) still come from the Worker as ordered ids.
- Lint scope: the arbitrary-value ban (`\[.+\]`) applies to app code only; generated `src/components/ui/*` keeps the palette-colour, font-weight, `no-conflicting-classes` and `no-unknown-classes` rules. Recorded as an amendment in `01-UI-SPEC.md` Enforcement.

### Claude's Discretion
- Storage naming (decided at plan review 2026-10-31, within the discretion the user granted for internal shapes): Dexie database name `diggit`; v1 stores `items` and `meta` (key/value; `meta.seq` is bumped on every items write so the search Worker can detect index lag); the item date field is named `sortDate` (with `dateKind` saying whether it is posted or saved). These are on-disk names: later changes need a Dexie version upgrade.
- 10k generator uses a vocabulary of a few hundred words so result sets are realistic.
- Exact message contract names, worker file layout, generator vocabulary and seed, and the internal shape of the `SearchEngine` interface beyond the operations listed above.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- None: greenfield repo (only `.planning/`, `.claude/` and skills). Sketch sample data to convert: `.claude/skills/sketch-findings-diggit/sources/002-result-row-density/data.js`. Sketch theme tokens: `.claude/skills/sketch-findings-diggit/sources/themes/default.css`.

### Established Patterns
- Stack and versions pinned in `.planning/research/STACK.md` / `.claude/CLAUDE.md` (WXT ~0.21.4, Vite 8, React 19.3, TS ~6.0.3, Tailwind 4.3.3, shadcn CLI 4.22 with Base UI base, MiniSearch 7.2.0, Dexie 4.4.6, zod 4, Vitest 5, Playwright 1.64, eslint-plugin-better-tailwindcss 4.9.1). Toolchain present: Node 24.22.2, pnpm 10.34.9.

### Integration Points
- Full page entrypoint `app.html`; offscreen document + search Worker; service worker owns offscreen lifecycle; unlisted `kitchen-sink.html` entrypoint excluded from production builds.

</code_context>

<specifics>
## Specific Ideas

- User asked which components enable local meaning-based search; confirmed the Phase 3 plan (leaf-ir model bundled, Transformers.js in an offscreen Worker with WebGPU/WASM, vectors in Dexie tagged with `embedderId`, flat vector scan, RRF with MiniSearch). Phase 1 must leave room for this: offscreen Worker and `SearchEngine` interface now.

</specifics>

<deferred>
## Deferred Ideas

- MiniSearch JSON snapshot persistence (add only if startup rebuild becomes slow).
- GitHub Actions CI and Linux screenshot baselines (once a remote exists).

</deferred>
