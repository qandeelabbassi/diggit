---
phase: 01-searchable-sample-library
plan: 03
subsystem: search
tags: [minisearch, offscreen-document, web-worker, webext-messaging, dexie-livequery, tokenizer, seeded-generator, playwright, vitest]

requires:
  - phase: 01-02
    provides: "Dexie db (items, meta.seq), seedDemo/getSeq, buildStandardLibrary, diggitTestHooks, Playwright fixtures"
provides:
  - "Off-thread keyword search: page -> SW offscreen.ensure -> offscreen document -> module Worker running MiniSearch behind SearchEngine"
  - "One shared tokenizer (SPLIT, fold, stem, indexTerms, queryTerm, isMatchedToken) used by index, query and the future highlighter"
  - "Typed bgMsg / searchMsg protocols with sender checks"
  - "useSearch hook with stale-response dropping and index-lag handling (Getting search ready...)"
  - "Seeded generator (iterateLibrary / generateLibrary) and Load 10,000 items to test speed"
  - "Non-production search.debug hold seam plus loadLibrary / holdIndex E2E helpers"
affects: [01-04, 01-05, 01-06]

plan_head_before: f96658c2fe2c454a9fac4c60dfaa0449f0f0beb8
plan_head_after: fa0cd6d0114b5b3ed792ab6b2520cc012dcb55e9

actuals:
  tokens: 12600
  tasks: 3
  # MEASURED: git rev-list --count f96658c..fa0cd6d = 6 task commits (docs commit with this SUMMARY follows).
  commits: 6

tech-stack:
  added: []
  patterns:
    - "Index is derived: the Worker reconciles from Dexie on boot and on every liveQuery(meta.seq) change, serialized on a promise chain"
    - "Message types are disjoint per context (bgMsg in the SW only, searchMsg in the offscreen page only); every handler rejects sender.id !== runtime.id"
    - "Index lag = page meta.seq vs index seq; poll search.status every 200 ms only while behind"
    - "Test-only seams live under import.meta.env.MODE !== 'production' (search.debug handler, diggitTestHooks)"

key-files:
  created:
    - src/messaging/protocol.ts
    - src/search/tokenize.ts
    - src/search/engine.ts
    - src/search/search.worker.ts
    - src/entrypoints/offscreen/index.html
    - src/entrypoints/offscreen/main.ts
    - src/hooks/use-search.ts
    - src/demo/generator.ts
    - e2e/search.spec.ts
    - tests/tokenize.test.ts
    - tests/engine.test.ts
    - tests/generator.test.ts
  modified:
    - wxt.config.ts
    - src/entrypoints/background.ts
    - src/entrypoints/app/App.tsx
    - e2e/fixtures.ts

key-decisions:
  - "holdIndex(sw, hold) goes through a service worker test hook (diggitTestHooks.holdIndex, which ensures the offscreen document then sends search.debug) instead of a page-side helper: avoids hand-building webext-core's message envelope. The plan allowed either route; the signature takes the sw Worker, not the page."
  - "useSearch also polls search.status when the query is empty, because the plan requires the status line to read Getting search ready... with browse rows visible before any query is typed. No search.query is sent for an empty query."
  - "A query is not issued while the index is behind; it runs when the poll sees the index caught up (no wasted stale query)."
  - "processTerm returning an array (raw + stem) works in MiniSearch 7.2.0, so the custom-tokenize fallback was not needed."
  - "RARE_WORD (zephyrwick) and RARE_TYPO (zephyrwik) are exported so the unit and E2E tests share them; a rare-word query returns exactly 2 items (exact + fuzzy twin)."

patterns-established:
  - "RED evidence for a suite with multi-line matcher output: rerun with -t on one target test so the TAP stays parseable"
  - "A stub module with the right exports is the RED baseline when the test imports a file that does not exist yet (otherwise the failure is a load fault)"

requirements-completed: [SRCH-01]

coverage:
  - id: D1
    description: "Typing a keyword on the full page returns the matching sample item from the Worker in the offscreen document; exactly one offscreen document exists"
    requirement: SRCH-01
    verification:
      - kind: e2e
        ref: "e2e/search.spec.ts#search: keyword finds sample item via offscreen worker"
        status: pass
    human_judgment: false
  - id: D2
    description: "Prefix, one-typo (4+ chars), AND, field boosts, light stemming and a mid-word prefix at every step find the right item"
    requirement: SRCH-01
    verification:
      - kind: unit
        ref: "tests/engine.test.ts#KeywordEngine matching (12 tests)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Accents, apostrophes, emoji, $100 and C++ tokenize identically for index and highlight; zoe finds Zoe-with-diaeresis, dont finds don't"
    requirement: SRCH-01
    verification:
      - kind: unit
        ref: "tests/tokenize.test.ts (9 tests) and tests/engine.test.ts#keeps don't as one token"
        status: pass
    human_judgment: false
  - id: D4
    description: "Identical-text items both appear; equal scores order newest first; browse is sortDate desc then id desc; remove and duplicate add are safe"
    requirement: SRCH-01
    verification:
      - kind: unit
        ref: "tests/engine.test.ts#KeywordEngine browse and mutation (3 tests) and the identical-text ordering test"
        status: pass
    human_judgment: false
  - id: D5
    description: "The generator is deterministic, yields unique ids at 50k, covers platforms/date kinds/edge items, and a rare word matches under 100 items while a nonsense word matches none"
    requirement: LNCH-01
    verification:
      - kind: unit
        ref: "tests/generator.test.ts (8 tests)"
        status: pass
    human_judgment: false
  - id: D6
    description: "The 10,000-item library loads and is searchable: rare word returns 1 to 99 results, nonsense returns 0 results and no rows"
    requirement: LNCH-01
    verification:
      - kind: e2e
        ref: "e2e/search.spec.ts#search: 10k library searchable after indexing"
        status: pass
    human_judgment: false
  - id: D7
    description: "While the index is held back, the status line reads Getting search ready... with browse rows visible; a query typed meanwhile resolves to 1 result once released"
    requirement: SRCH-01
    verification:
      - kind: e2e
        ref: "e2e/search.spec.ts#search: typing during index build runs when ready"
        status: pass
    human_judgment: false
  - id: D8
    description: "Production build keeps manifest permissions to unlimitedStorage and offscreen, and contains no search.debug or diggitTestHooks"
    verification:
      - kind: command
        ref: "pnpm build; manifest permissions printed; grep -rl 'search.debug|diggitTestHooks' .output/chrome-mv3 (no matches)"
        status: pass
    human_judgment: false
  - id: D9
    description: "Search path sends nothing off device (no fetch/XHR/WebSocket/beacon calls)"
    verification:
      - kind: command
        ref: "grep of the production worker and offscreen bundles: no XMLHttpRequest, WebSocket or sendBeacon; the only 'fetch(' hits are MiniSearch's SearchableMap.fetch method"
        status: pass
    human_judgment: false

duration: 25min
completed: 2026-11-01
status: complete
---

# Phase 1 Plan 03: Keyword Search Through the Offscreen Worker Summary

**Keyword search with prefix, typo, accent, apostrophe and light-stemming tolerance, computed by MiniSearch in a module Worker inside a single offscreen document, with a deterministic 10,000-item library and a "Getting search ready..." state driven by comparing index seq to page seq.**

## Performance

- **Duration:** about 25 min
- **Completed:** 2026-11-01
- **Tasks:** 3 (1 tracer, 2 TDD)
- **Files:** 16 touched (12 created, 4 modified)

## Accomplishments

- Tracer: page search box -> `offscreen.ensure` (single-flight in the SW) -> offscreen main thread bridge -> module Worker -> `KeywordEngine` -> ids + matched terms -> page rows. `offscreen` added to the manifest; permissions are exactly `unlimitedStorage`, `offscreen`.
- One tokenizer: `SPLIT` (MiniSearch's class minus apostrophes), `fold`, `stem`, `indexTerms`, `queryTerm`, `isMatchedToken`. The engine uses the same `split(SPLIT)` for indexing and searching.
- Index lag: the page compares live `meta.seq` with the index seq, shows `Getting search ready...`, polls `search.status` every 200 ms only while behind, then runs the pending query.
- `iterateLibrary` / `generateLibrary` (mulberry32, 306-word vocabulary, fixed edge items); the page generates in 1,000-item slices with a `setTimeout(0)` yield before the single `seedDemo` transaction.

Local run: `pnpm build:e2e && pnpm exec playwright test e2e/search.spec.ts` (4 E2E tests including the skeleton pass); `pnpm check` runs 53 unit tests.

## Task Commits

1. **Task 1: End-to-end keyword search** (tracer) - `324d5bd` (feat)
2. **Task 2: Match behaviour** (TDD)
   - RED `8e152e0` (test)
   - GREEN `eabcce8` (feat)
   - REFACTOR: none needed
3. **Task 3: 10,000-item library and index lag** (TDD for the generator, auto for the wiring)
   - RED `e94fb6e` (test)
   - GREEN `c3b9f79` (feat, generator)
   - Wiring `fa0cd6d` (feat: hook, UI, debug seam, E2E, plus the `iterateLibrary` refactor)

**Plan metadata:** committed with this SUMMARY (docs).

## TDD Notes

- **Task 2 RED:** target `tests/engine.test.ts` "keeps don't as one token: don't and dont both find it", run alone with `vitest run ... -t "keeps don't as one token" --reporter=tap`, exit 1, expected `terms` to contain `dont`, got `[ 'don' ]`. `gsd_run check tdd-red-evidence` returned `RED_EVIDENCE_OK` (`target_test_failed`). A first full-suite attempt was `invalid_record` (multi-line matcher output made the TAP malformed), so the target was rerun alone. Semantic assessment: the target ran and failed on the planned assertion because the Task 1 tokenizer still split `don't` into `don` + `t`; not a load or fixture fault. Across the suite 11 tests failed at RED (missing `stem`, `indexTerms`, `queryTerm`, `isMatchedToken`, apostrophe handling); the other 13 passed because the tracer's engine already delivered prefix, typo, AND, boost, ordering and browse, and they now pin that behaviour as regression tests.
- **Task 2 GREEN:** 24/24 pass, `pnpm check` green. MiniSearch accepts an array from `processTerm`, so no custom-tokenize fallback was needed.
- **Task 3 RED:** the test imported a file that did not exist (a load fault, not valid RED), so a stub `generator.ts` with the exports was committed with the tests. Target "has a vocabulary of at least 300 distinct words", expected 0 to be >= 300; `RED_EVIDENCE_OK`. Semantic assessment: executed and failed on the planned assertion against the stub.
- **Task 3 GREEN:** after implementing the generator one test (edge items) failed because my test asserted two items contain the exact rare word, while the contract is one exact word plus one typo twin. The test was corrected to the contract (one exact, one typo, search returns both); no behaviour was weakened.
- The Task 2 and Task 3 RED commits do not typecheck (imports of symbols that do not exist yet / a stub); the GREEN commits restore `pnpm check`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] react-hooks/set-state-in-effect in useSearch**
- **Found during:** Task 1
- **Issue:** Resetting state to idle synchronously inside the effect failed lint.
- **Fix:** Derive `idle` from the trimmed query instead of storing it.
- **Files modified:** src/hooks/use-search.ts
- **Committed in:** 324d5bd

**2. [Rule 3 - Blocking] E2E typecheck and status wording**
- **Found during:** Task 1
- **Issue:** `chrome` is not a declared global in `e2e/`, and a single hit renders `1 result for` so a literal `results for` assertion cannot match.
- **Fix:** Typed cast around `globalThis.chrome` in the spec; assert `1 result for “tofu”`.
- **Committed in:** 324d5bd

**3. [Rule 1 - Bug] loadLibrary waited on a count label the held test never shows**
- **Found during:** Task 3
- **Issue:** With the index held, the status line reads `Getting search ready...`, so waiting for `40 saved items` timed out.
- **Fix:** `loadLibrary(page, size, { waitForCount: false })` waits for the first browse row instead.
- **Committed in:** fa0cd6d

### Notes

- `holdIndex` takes the service worker handle and uses a SW test hook (see key-decisions); the plan wrote `holdIndex(page, hold)`.
- `useSearch` polls `search.status` for an empty query too (see key-decisions).
- Counts use `Intl.NumberFormat('en')` so the large library reads `10,000 saved items`.
- `Load 10,000 items to test speed` is shown next to the standard button when the library is empty.

**Total deviations:** 3 auto-fixed (2 Rule 1, 1 Rule 3), plus the notes above.
**Impact on plan:** none on scope.

## Auth Gates

None.

## Issues Encountered

- Malformed TAP from multi-line matcher output (see TDD Notes); resolved by targeting a single test.

## Known Stubs

None that block the goal. `App.tsx` still renders a plain unstyled list, search box and status line; plan 01-04 replaces it with the virtualized ResultList, highlighting and the full UI-SPEC states (tracked by the plan). `engine.browse()` is built and tested but the page still browses through Dexie (D-14).

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: test-seam | src/entrypoints/offscreen/main.ts | `search.debug` message handler (hold index reconciliation). Registered only when `MODE !== 'production'`, sender-checked, absent from the production bundle (verified by grep). |

T-01-05 (sender checks on every handler), T-01-06 (queryId finite number, query string truncated to 500) and T-01-08 (serialized reconcile plus has guard) are implemented. T-01-07: no XMLHttpRequest, WebSocket or sendBeacon in the production worker/offscreen bundles. Note for plan 01-06: the worker bundle contains the text `fetch(` three times, all MiniSearch's `SearchableMap.fetch` method, so the build assertion must target the global `fetch` call (for example `\bfetch\(` not preceded by `.`/a method definition) rather than a bare substring.

## User Setup Required

None.

## Next Phase Readiness

- 01-04 can import `SPLIT` and `isMatchedToken` from `src/search/tokenize.ts` and use the returned `terms` for highlighting; `useSearch` returns `{ status, response }` with ids to `bulkGet`.
- `generateLibrary(50000, now)` is ready for benchmarks; `loadLibrary` / `holdIndex` helpers exist for later E2E.
- LNCH-01 stays Pending until 01-05 (per the prior note); this plan delivers its large-library part.

## Self-Check: PASSED

- All 12 created files and 4 modified files exist on disk.
- Commits `324d5bd`, `8e152e0`, `eabcce8`, `e94fb6e`, `c3b9f79`, `fa0cd6d` are ancestors of HEAD.
- Acceptance criteria re-run: `reasons: ['WORKERS']` count 1, `type: 'module'` count 1, `runtime.id` present in both files, engine imports only minisearch/tokenize/types, `combineWith: 'AND'` count 1, `split(SPLIT)` count 2, no `SPLIT =` outside tokenize.ts, `Math.random` count 0, `Load 10,000 items to test speed` count 1, `Getting search ready` present in App.tsx.
- `pnpm check` exits 0 (53 tests); `pnpm exec playwright test e2e/search.spec.ts e2e/skeleton.spec.ts` reports 4 passed; production manifest permissions are `unlimitedStorage`, `offscreen`.

---
*Phase: 01-searchable-sample-library*
*Completed: 2026-11-01*
