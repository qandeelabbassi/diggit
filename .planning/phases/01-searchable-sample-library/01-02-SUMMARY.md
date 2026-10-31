---
phase: 01-searchable-sample-library
plan: 02
subsystem: database
tags: [dexie, indexeddb, wxt, service-worker, playwright, vitest, walking-skeleton]

requires:
  - phase: 01-01
    provides: "Pinned WXT/React/Tailwind toolchain, shadcn Button, pnpm check gate, tokens"
provides:
  - "Dexie schema v1 (db 'diggit', stores items + meta, field sortDate, id platform:nativeId) and the Item type"
  - "seedDemo / removeDemo / getSeq: atomic, idempotent, demo-only write helpers with meta.seq"
  - "buildStandardLibrary(now): the 40 fictional sample items"
  - "Service worker open-or-focus on toolbar click plus non-production diggitTestHooks.openApp"
  - "App page: Load sample library button wired to the seed, newest-first list backed by useLiveQuery"
  - "Playwright harness (config, extension fixture, openApp helper) and the skeleton E2E"
affects: [01-03, 01-04, 01-05, 01-06]

plan_head_before: 17038e9e24d3ed35dc3335a6a838afee7d2b76a3
plan_head_after: 048c33c1eefbb8c8e9e2ed2f771b9425351b0d12

actuals:
  tokens: 6700
  tasks: 2
  # MEASURED: git rev-list --count 17038e9..048c33c = 3 task commits (the docs commit with this SUMMARY follows).
  commits: 3

tech-stack:
  added: []
  patterns:
    - "All page writes go through src/db/items.ts, one Dexie transaction per operation, only Dexie calls awaited inside"
    - "isDemo is 0 | 1 (never boolean) so it is a valid IndexedDB key"
    - "Test-only service worker hooks are assigned under import.meta.env.MODE !== 'production'; E2E uses the e2e build mode"

key-files:
  created:
    - src/db/db.ts
    - src/db/items.ts
    - src/demo/standard-library.ts
    - src/entrypoints/background.ts
    - playwright.config.ts
    - e2e/fixtures.ts
    - e2e/skeleton.spec.ts
    - tests/db.test.ts
    - tests/standard-library.test.ts
  modified:
    - src/entrypoints/app/App.tsx
    - .planning/WINDOWS.md

key-decisions:
  - "seedDemo takes an optional second parameter afterChunk as its test seam. The plan said 'unexported seam'; a parameter is the smallest way to abort a transaction mid-seed without module mocking, and production code never passes it."
  - "Standard-library rows are stored as a compact table (days offset, kind, image flag) in standard-library.ts and expanded by buildStandardLibrary; thumbnails and durations derive from a hash of the item id."
  - "Item ids use the global 01-40 index (reddit:demo-01 ... ) so they are unique and stable across a reseed."

patterns-established:
  - "RED evidence with Vitest: use --reporter=tap (not tap-flat) and keep expected/actual single-line, because multi-line matcher output makes the TAP unparseable for the classifier"

requirements-completed: [LNCH-01]

coverage:
  - id: D1
    description: "Clicking the toolbar action (via the test hook) opens one app.html tab; a second call focuses it instead of opening another"
    requirement: LNCH-01
    verification:
      - kind: e2e
        ref: "e2e/skeleton.spec.ts#skeleton: load sample library persists"
        status: pass
    human_judgment: false
  - id: D2
    description: "Load sample library writes 40 items to Dexie and the page lists them newest first, still listed after a reload"
    requirement: LNCH-01
    verification:
      - kind: e2e
        ref: "e2e/skeleton.spec.ts#skeleton: load sample library persists"
        status: pass
    human_judgment: false
  - id: D3
    description: "Seeding twice never duplicates; seeding clears existing isDemo rows in the same transaction"
    requirement: LNCH-01
    verification:
      - kind: unit
        ref: "tests/db.test.ts#seedDemo leaves exactly 40 demo rows when called twice"
        status: pass
    human_judgment: false
  - id: D4
    description: "An interrupted seed leaves zero demo rows and an unchanged meta.seq"
    requirement: LNCH-01
    verification:
      - kind: unit
        ref: "tests/db.test.ts#seedDemo leaves zero demo rows and an unchanged seq when aborted after the first chunk"
        status: pass
    human_judgment: false
  - id: D5
    description: "seedDemo and removeDemo never delete or modify an isDemo 0 row"
    requirement: LNCH-01
    verification:
      - kind: unit
        ref: "tests/db.test.ts#seedDemo keeps a non-demo row intact"
        status: pass
      - kind: unit
        ref: "tests/db.test.ts#removeDemo removes demo rows and keeps a non-demo row intact"
        status: pass
    human_judgment: false
  - id: D6
    description: "A second connection can open a higher IndexedDB version without a blocked event (no versionchange subscriber returns false)"
    verification:
      - kind: unit
        ref: "tests/db.test.ts#schema upgrades lets a second connection open a higher IndexedDB version without blocking"
        status: pass
    human_judgment: false
  - id: D7
    description: "Standard library matches the UI-SPEC contract: 40 items, 10/11/10/9 platforms, 38 saved / 2 posted, id and url formats, video media on every YouTube item, 5 image items, deterministic per now"
    requirement: LNCH-01
    verification:
      - kind: unit
        ref: "tests/standard-library.test.ts#buildStandardLibrary (9 tests)"
        status: pass
    human_judgment: false
  - id: D8
    description: "Demo data contains no real people, handles or platform URLs"
    verification:
      - kind: judgment
        ref: "URL prefix is asserted by test; names are the sketch's fictional set"
        status: unverified
    human_judgment: true
  - id: D9
    description: "diggitTestHooks does not reach the production bundle"
    verification:
      - kind: command
        ref: "pnpm build && grep -c diggitTestHooks .output/chrome-mv3/background.js (prints 0)"
        status: pass
    human_judgment: false

duration: 12min
completed: 2026-11-01
status: complete
---

# Phase 1 Plan 02: Walking Skeleton Summary

**Toolbar icon opens a single Diggit tab, Load sample library writes 40 fictional items in one Dexie transaction, and the page lists them newest first across reloads, proven by a Playwright test on the unpacked build and 17 unit tests for the data guarantees.**

## Performance

- **Duration:** about 12 min
- **Started:** 2026-11-01T19:25Z (local clock 00:2x)
- **Completed:** 2026-11-01
- **Tasks:** 2
- **Files modified:** 11 (9 created, 2 modified)

## Accomplishments

- Dexie schema v1 and write helpers exactly as settled in CONTEXT (db `diggit`, stores `items` + `meta`, `sortDate`, `platform:nativeId`). Seed and remove are single transactions that bump `meta.seq` once.
- Service worker registers `action.onClicked` synchronously and opens or focuses `app.html` via `runtime.getContexts`; the E2E opens it twice and sees exactly one tab.
- The 40-item library is converted mechanically from the sketch data (generator run once, output committed) with offsets from 2 days to 710 days.
- Playwright harness runs headless against `.output/chrome-mv3-e2e`; `pnpm exec playwright install chromium` was run once.
- Production build verified: manifest unchanged (`unlimitedStorage` only) and the bundle contains no `diggitTestHooks`.

**Local run:** `pnpm install && pnpm build`, then Load unpacked `.output/chrome-mv3` at chrome://extensions. E2E: `pnpm build:e2e && pnpm exec playwright test e2e/skeleton.spec.ts`.

## Task Commits

1. **Task 1: End-to-end walking skeleton** (tracer) - `e46da10` (feat)
2. **Task 2: Data guarantees** (TDD)
   - RED `c967470` (test)
   - GREEN `048c33c` (feat)
   - REFACTOR: none needed

**Plan metadata:** committed with this SUMMARY (docs).

## TDD Notes (Task 2)

- **RED:** `tests/db.test.ts`, target "leaves zero demo rows and an unchanged seq when aborted after the first chunk". Command: `vitest run tests/db.test.ts tests/standard-library.test.ts --reporter=tap`, exit 1, 16 of 17 passed, 1 failed with expected `simulated crash after first chunk`, actual `resolved`. `gsd_run check tdd-red-evidence` returned `RED_EVIDENCE_OK` (`target_test_failed`). Semantic assessment: the target ran and failed on the planned assertion because `seedDemo` had no abort seam and so completed instead of throwing; not a load, import or fixture fault.
- Two earlier attempts at the RED record were `invalid_record`: `tap-flat` and a multi-line `expect(...).rejects` diff both produced unparseable TAP. Fixed by switching to `--reporter=tap` and asserting on a single-line string.
- The other 16 tests passed at RED time because Task 1 (a tracer, committed first) already implemented idempotent seeding, demo-only removal and the library shape. They pin those guarantees as regression tests; only the abort case needed new code. Judged acceptable: the plan orders the tracer before the TDD task.
- **GREEN:** added the optional `afterChunk` callback; 17/17 pass and `pnpm check` is green (21 tests).
- The RED commit does not typecheck (the test passes a second argument to a one-parameter function); GREEN fixes it.

## Decisions Made

See key-decisions above. The `afterChunk` parameter is the only departure from the plan wording ("unexported test seam").

## Deviations from Plan

### Auto-fixed Issues

None for Rules 1 to 3.

### Notes

- **Test seam shape:** the plan described an unexported seam; implemented as an optional parameter on the exported `seedDemo`, documented in its JSDoc. No behaviour change when omitted.
- **Ledger:** `.planning/WINDOWS.md` entry 1 (inert Load sample library button) marked fixed via `gsd_run windows fixed 1`.

**Total deviations:** 0 auto-fixed, 1 wording-level note.
**Impact on plan:** none.

## Auth Gates

None.

## Issues Encountered

- The TAP classifier rejected the first two RED reports (see TDD Notes); resolved by report-format changes only, with no test weakened.

## Known Stubs

None. The list in `App.tsx` is intentionally plain; plan 01-04 replaces it with the virtualized ResultList (tracked by the plan, not a defect). The `/demo-thumbs/thumb-N.svg` files referenced by media do not exist yet and arrive in plan 01-04; nothing renders them in this plan.

## Threat Flags

None. No new endpoints or trust boundaries beyond the plan's threat model; T-01-03 (demo-only deletes) and T-01-04 (test hook absent from production) are mitigated and tested, T-01-18 mitigated by the url-prefix test.

## User Setup Required

None.

## Next Phase Readiness

- 01-03 can add `offscreen` to the manifest and `ensureOffscreen` to `diggitTestHooks` in `background.ts`.
- The search worker can read `meta.seq` through `getSeq`/`db.meta`; `removeDemo` is ready for the Demo library switch.
- `App.tsx` count and list use `useLiveQuery`; 01-04 swaps the list for ResultList and adds the real first-run, loading and error states from the UI-SPEC.

## Self-Check: PASSED

- All 9 created files and the modified App.tsx exist on disk.
- Commits `e46da10`, `c967470`, `048c33c` are ancestors of HEAD.
- Re-verified acceptance criteria: schema string count 1, `new Dexie('diggit')` count 1, `equals(1)` count 2, `MODE !== 'production'` count 1, `isDemo: 0` present in tests/db.test.ts, `pnpm check` exits 0 (21 tests), Playwright skeleton test 1 passed.

---
*Phase: 01-searchable-sample-library*
*Completed: 2026-11-01*
