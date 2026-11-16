---
phase: 04-youtube-x-and-linkedin
plan: 11a
subsystem: sync
tags: [x, capture-session, scrollIntoView, partial-import, wxt, vitest, playwright]

requires:
  - phase: 04-youtube-x-and-linkedin
    provides: "04-10 live spike (S2): X never requested page 2 and a stall after 20 items read as a network error"
provides:
  - "CaptureSpec.advance seam: visible-window sessions run a platform step on the first empty poll and every 2.5 s; the one-viewport step left the response path"
  - "xScrollLastIntoView: X's own page is made to request its next page, Diggit only observes"
  - "X capture hook also registered on /i/history* (History page Bookmarks tab)"
  - "A stall after at least one captured batch is a partial import (reason 'stalled') with the row note 'Imported your newest N items; X didn't load more'; no failure, no strike"
affects: [04-11b, 04-11c, 04-11d, 04-11e]

actuals:
  tokens: 9000
  tasks: 2
  commits: 4

tech-stack:
  added: []
  patterns:
    - "Self-contained injected advance function (no closure, no imports), source-asserted free of fetch/XHR/beacon/click/dispatchEvent"
    - "Optional unindexed `reason` next to `lists` on partialImport (add-alongside, no Dexie version bump)"

key-files:
  created: []
  modified:
    - src/sync/capture-session.ts
    - src/connectors/x/index.ts
    - src/sync/runtime.ts
    - src/connectors/types.ts
    - src/db/db.ts
    - src/sync/store.ts
    - src/sync/status.ts
    - src/entrypoints/background.ts
    - e2e/fake-x-server.ts
    - e2e/x.spec.ts
    - tests/capture-session.test.ts
    - tests/x-connector.test.ts
    - tests/sync-store.test.ts
    - tests/status.test.ts

key-decisions:
  - "advance runs only once at least one response exists (total > 0), keeping the previous gate of the removed scroll step; a session with zero responses still stalls with captured 0 -> schema_changed"
  - "Without an advance step a visible-window session starts its stall clock at the first empty poll after a response (not at page load), so a long walk never stalls instantly"
  - "partialImport.reason is optional and unindexed; YouTube's partial (lists only) is untouched"

patterns-established:
  - "walkNote(label, reason, count) ranks before partialNote, hitCapNote and syncedNote in the synced fine print"

requirements-completed: [CONN-02, SYNC-04]

duration: 20min
completed: 2026-11-16
status: complete
plan_head_before: 101abf1498a4cb13b0cb9a060bbc846365915ce6
plan_head_after: 257e561b63c7026c59b7202cdc10433af62a3591
commits: 4

coverage:
  - id: D1
    description: "X Sync now scrolls the last loaded post into view and reads all 60 fake bookmarks through 400px rows, past the first 20"
    requirement: CONN-02
    verification:
      - kind: e2e
        ref: "e2e/x.spec.ts#Sync now reads past the first 20 bookmarks by scrolling the last post into view"
        status: pass
      - kind: unit
        ref: "tests/capture-session.test.ts#advance step"
        status: pass
    human_judgment: false
  - id: D2
    description: "Diggit never forges X headers or calls the Bookmarks endpoint: the advance step only scrolls"
    requirement: CONN-02
    verification:
      - kind: unit
        ref: "tests/x-connector.test.ts#xScrollLastIntoView only scrolls: its source has no request, click or event dispatch"
        status: pass
      - kind: e2e
        ref: "e2e/x.spec.ts (fake X assertReadOnly in the fixture teardown)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Bookmarks served under x.com/i/history are captured the same way"
    requirement: CONN-02
    verification:
      - kind: e2e
        ref: "e2e/x.spec.ts#bookmarks under /i/history are captured"
        status: pass
    human_judgment: false
  - id: D4
    description: "A stall after a captured batch commits what was read and shows 'Imported your newest N items; X didn't load more', with no error, no strike, and firstImportDone/lastFullImport/stillListed untouched"
    requirement: SYNC-04
    verification:
      - kind: e2e
        ref: "e2e/x.spec.ts#a stall after the first batch shows a partial import, not a network error"
        status: pass
      - kind: unit
        ref: "tests/sync-store.test.ts#a partial finish that carries a reason"
        status: pass
      - kind: unit
        ref: "tests/status.test.ts#an X walk that stalled"
        status: pass
    human_judgment: false
  - id: D5
    description: "Zero captured responses still maps to the format-change error; automatic runs still read one response in an inactive tab without scrolling"
    requirement: SYNC-04
    verification:
      - kind: unit
        ref: "tests/x-connector.test.ts#a stall with no response at all still throws schema_changed capture-no-response"
        status: pass
      - kind: e2e
        ref: "e2e/x.spec.ts#an automatic run reads one response in an inactive tab, never claims the list ended and opens no window"
        status: pass
    human_judgment: false
  - id: D6
    description: "Real x.com behavior of scrollIntoView on the last cellInnerDiv (the fake mirrors, but cannot prove, the live DOM)"
    verification: []
    human_judgment: true
    rationale: "Only a live account run shows whether real X requests page 2 on this scroll; the fake page is a stand-in for the 04-10 S2 finding"
---

# Phase 4 Plan 11a: X paging and stall reporting Summary

**X Sync now scrolls the last loaded post into view through a new `CaptureSpec.advance` seam so X's own page requests its next page (Diggit stays observe-only, also under `/i/history`), and a stall after a captured batch becomes a partial import with its own "didn't load more" note instead of a network error.**

## Performance

- **Duration:** about 20 min
- **Started:** 2026-11-16T16:38Z (approx)
- **Completed:** 2026-11-16T16:57Z
- **Tasks:** 2
- **Files modified:** 14

## Accomplishments

- `CaptureSpec.advance` seam in the capture session: runs ISOLATED-world on the first empty poll after a response and every `ADVANCE_RETRY_MS` (2.5 s), replacing the one-viewport scroll step in the response path. `scrollStepInPage` now only serves the dom rescroll that 04-11c deletes.
- `xScrollLastIntoView` (last `cellInnerDiv`, else last tweet `article`, else page bottom), wired as `advance` in the X factory. The X hook now matches `/i/bookmarks*` and `/i/history*`.
- Fake X: 400px `cellInnerDiv` rows (a viewport step can no longer page), `historyRedirect`, `stopPagingAfter`; a re-check after each load so a scroll that lands mid-load is not lost.
- Stall as partial import: `Page.partial.reason` and `partialImport.reason` (`'stalled'`), `commitPage` records it with no failure and no completion markers, `walkNote` renders "Imported your newest N items; X didn't load more".

## Task Commits

1. **Task 1 (tracer): X paging past the first batch** - `dbaebb3` (feat)
2. **Task 2 RED: failing tests for a stalled X walk** - `5ed474a` (test)
3. **Deviation: e2e capture probe needs the advance step** - `17d0e7f` (fix)
4. **Task 2 GREEN: stall is a partial import with an honest note** - `257e561` (feat)

No refactor commit (nothing to clean up).

## TDD Gate Compliance

- **RED (`5ed474a`):** four target tests failed on the planned assertions: `tests/x-connector.test.ts` "a stall after some responses is a partial page..." (ConnectorError thrown instead of a partial page), `tests/sync-store.test.ts` "writes partialImport with at, lists and the reason..." (reason missing from the stored row), and both `tests/status.test.ts` "an X walk that stalled" cases (standing note shown instead of the walk note). Semantic assessment: each failed on the behavior being added, not on an import, syntax or fixture fault; the unchanged cases (captured 0, YouTube lists-only, X standing note) passed. `gsd_run check tdd-red-evidence` was not run: the `gsd_run` resolver is not available in this worktree shell, so the evidence is the vitest output read directly.
- **GREEN (`257e561`):** all three files pass (152 tests), then `pnpm check` (878 passed) and the Playwright suites.
- **REFACTOR:** none.

## Files Created/Modified

- `src/sync/capture-session.ts` - `CaptureSpec.advance`, `ADVANCE_RETRY_MS`, response path runs advance instead of the one-viewport step
- `src/connectors/x/index.ts` - `xScrollLastIntoView`; stalled-after-batch returns a partial page
- `src/sync/runtime.ts` - X spec passes `advance`, matches `/i/history*` too
- `src/connectors/types.ts`, `src/db/db.ts`, `src/sync/store.ts` - optional `reason` on the partial record
- `src/sync/status.ts` - `walkNote`, ordered first in the synced fine print
- `src/entrypoints/background.ts` - e2e capture probe passes the same `advance`
- `e2e/fake-x-server.ts`, `e2e/x.spec.ts` - tall rows, redirect, stop-paging, three new cases
- `tests/capture-session.test.ts`, `tests/x-connector.test.ts`, `tests/sync-store.test.ts`, `tests/status.test.ts` - unit coverage

## Decisions Made

- Advance only fires once a response exists (`total > 0`), as the removed scroll step did; with zero responses a stall remains `captured: 0` and maps to the format-change error.
- The stall clock for a visible-window wait now starts at the first empty poll after a response even when no advance exists, otherwise a long walk would stall instantly from the page-load time.
- Partial `reason` is add-alongside (assumption-delta decision): optional, unindexed, no Dexie version bump, YouTube's path untouched.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] E2E capture probe never scrolled after the one-viewport step was removed**
- **Found during:** Task 2 verification (`e2e/capture-session.spec.ts`, listed in the plan's `<verification>`)
- **Issue:** the S4 visible-window test's probe builds its own capture spec in `src/entrypoints/background.ts` with no `advance`, so with the response-path scroll removed it stalled instead of reading pages 2 and 3.
- **Fix:** pass `advance: xScrollLastIntoView` in the probe, mirroring the X factory. `background.ts` is not in the plan's `files_modified`.
- **Files modified:** `src/entrypoints/background.ts`
- **Verification:** `e2e/capture-session.spec.ts` 7/7 pass
- **Committed in:** `17d0e7f`

**2. [Rule 1 - Bug, test harness] Existing unit test asserted the removed one-viewport scroll**
- **Found during:** Task 1
- **Issue:** "scrolls one step per call when nothing is buffered..." in `tests/capture-session.test.ts` pinned the behavior the plan removes.
- **Fix:** replaced by "without an advance step it runs no scroll step and stalls after stallMs" plus the new advance cases.
- **Committed in:** `dbaebb3`

**3. Fake page re-check after each load (fake-only hardening)**
- The fake X page re-evaluates its scroll threshold after a page loads so a scroll event that fires mid-load does not leave the walk waiting for a scroll event that never comes again. Real X uses its own observer; this only keeps the stand-in deterministic.

---

**Total deviations:** 2 auto-fixed (1 blocking, 1 test update) plus 1 fake-only hardening
**Impact on plan:** no scope creep; the probe change is the same seam the plan introduces.

## Issues Encountered

- The worktree had no `node_modules` or gitignored model/ORT assets. Installed with `pnpm install --frozen-lockfile --offline` (no package added, lockfile unchanged) and copied `public/ort` and `public/models` (both gitignored) from the main checkout so `pnpm build:e2e` runs. Nothing from these is committed.
- The plan-commit ledger file under the shared git dir could not be written from the isolated worktree; `plan_head_before` is the dispatch base `101abf1` and `commits: 4` was measured with `git rev-list --count 101abf1..HEAD`.
- No headed browser was used; all Playwright runs were headless.

## Verification Results

- `pnpm check` (lint, typecheck, vitest): 878 passed, 1 skipped.
- `DIGGIT_PHASE_BASE=2d16c62 pnpm exec vitest run tests/reddit-untouched.test.ts`: pass.
- `pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts e2e/capture-session.spec.ts`: x 13/13 (incl. all pre-existing), capture-session 7/7. `e2e/platforms.spec.ts` (also uses the fake X): 9/9.
- Acceptance greps: scrollIntoView 1, `advance: xScrollLastIntoView` 1, `i/history` 1, cellInnerDiv 2, "past the first" 1, scrollStepInPage 2, ADVANCE_RETRY_MS 4, walkNote 2, "didn't load more" 1, stopPagingAfter 2.

## Known Stubs

None.

## Threat Flags

None. The only new surface is one ISOLATED-world scroll function; T-04-32 and T-04-33 mitigations are covered by the source assertion, the unchanged read-only hook test, the fake `assertReadOnly` teardown and the store behavior tests.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 04-11b can add `'window_closed'` and `'overflow'` next to `'stalled'` on the same optional `reason`; `walkNote` is a switch ready for new cases.
- 04-11c can delete `scrollStepInPage` and `DOM_RESCROLL_MS` (the dom rescroll is the only remaining caller).
- 04-11e records the UI-SPEC supersession (line 162 and the revision 3 planner choice).
- A live run on a real X account is still needed to confirm real X pages on this scroll (coverage D6, human judgment).
- REQUIREMENTS.md was not touched: `gsd_run requirements.mark-complete` is not available in this worktree; CONN-02 and SYNC-04 are listed in `requirements-completed` for the orchestrator's shared-ID gate.

---
*Phase: 04-youtube-x-and-linkedin*
*Completed: 2026-11-16*

## Self-Check: PASSED

- FOUND: src/sync/capture-session.ts, src/connectors/x/index.ts, src/sync/runtime.ts, src/sync/status.ts, e2e/fake-x-server.ts, e2e/x.spec.ts, tests/capture-session.test.ts, tests/x-connector.test.ts, tests/sync-store.test.ts, tests/status.test.ts
- FOUND commits: dbaebb3, 5ed474a, 17d0e7f, 257e561 (all ancestors of HEAD)
