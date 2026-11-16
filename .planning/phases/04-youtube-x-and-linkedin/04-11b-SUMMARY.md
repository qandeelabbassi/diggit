---
phase: 04-youtube-x-and-linkedin
plan: 11b
subsystem: sync
tags: [x, linkedin, capture-walk, startJob-gate, partial-import, overflow, vitest, playwright, dexie]
requires:
  - phase: 04-youtube-x-and-linkedin
    provides: "04-11a: CaptureSpec.advance, xScrollLastIntoView, partialImport.reason 'stalled', walkNote switch"
provides:
  - "One startJob gate: an incremental walk only when firstImportDone === true, lastFullImport is set and no incomplete-import reason is recorded"
  - "Automatic capture runs are one newest-page read (startNewestRead + SliceDeps.newestOnly), always a drained finish that keeps partialImport and firstImportDone"
  - "Sync now fast-skips fully known backfill pages (KNOWN_PAGE_GAP_MS 500) and stops at the first known item only after the first import is done"
  - "partialImport reasons 'window_closed' (endCaptureWalk visible) and 'overflow' (drained newest page of unknown items), with row notes"
  - "X_PAGING (scroll-last | newest-only), xCopyFor, CAPTURE_WINDOW_MINIMIZABLE, IMPORT_MINUTES_PER_100, windowNoteFor"
affects: [04-11c, 04-11d, 04-11e]

actuals:
  tokens: 17000
  tasks: 3
  commits: 4

tech-stack:
  added: []
  patterns:
    - "Single ordering gate in startJob (one transaction) instead of per-caller walk-mode decisions"
    - "A drained finish is the only finish an automatic newest-page read may use, so a note can never be erased by a cheap read"
    - "Two wording switches as exported constants with both outcomes written and pinned by tests that read the constants"

key-files:
  created:
    - tests/capture-walk.test.ts
  modified:
    - src/db/db.ts
    - src/sync/store.ts
    - src/sync/engine.ts
    - src/sync/runtime.ts
    - src/sync/registry.ts
    - src/sync/status.ts
    - src/sync/capture-session.ts
    - e2e/fake-x-server.ts
    - e2e/x.spec.ts
    - tests/sync-store.test.ts
    - tests/capture-session.test.ts
    - tests/status.test.ts

key-decisions:
  - "The fast-skip gap is min(KNOWN_PAGE_GAP_MS, normal pacing gap), so a zero-pacing e2e run is never slowed down"
  - "The reaper's new endCaptureWalk call for a still-open tab with no live lease is limited to transport 'capture' platforms; a YouTube backfill keeps its resumable cursor"
  - "startJob with forceBackfill now also replaces an existing incremental job (the gate is the only decision); a backfill job is always returned untouched"
  - "pageKnown(items) returns {all, any} from one lookup; allKnown/anyKnown wrap it"
  - "'waits before pages 1 to 5' in the plan is read as 0-based pageIndex 1..5, i.e. the five requests that follow the five fully known pages 0..4"

patterns-established:
  - "partialImport.reason is the single signal that forces the next Sync now to be a full walk"
  - "walkNote returns undefined for 'overflow' so the synced fine print falls through to the platform's standing note"

requirements-completed: [CONN-02, CONN-05]

coverage:
  - id: D1
    description: "Closing the capture window mid-import leaves 'Imported N items; the window was closed. Sync now to continue' on the row; automatic runs keep it and open no window"
    requirement: CONN-02
    verification:
      - kind: unit
        ref: "tests/sync-store.test.ts#endCaptureWalk (visible backfill / incremental page 0 / not visible)"
        status: pass
      - kind: unit
        ref: "tests/capture-session.test.ts#closing the tab of a visible session ends the walk with visible true"
        status: pass
      - kind: unit
        ref: "tests/status.test.ts#a walk whose window was closed"
        status: pass
      - kind: e2e
        ref: "e2e/x.spec.ts#closing the import window mid-walk leaves the window-closed note; automatic runs keep it and open no window"
        status: pass
    human_judgment: false
  - id: D2
    description: "Automatic X runs never scroll, open a window or resume a backfill: one newest-page read, drained finish, partialImport and firstImportDone untouched"
    requirement: CONN-02
    verification:
      - kind: unit
        ref: "tests/capture-walk.test.ts#an automatic run never resumes a backfill job"
        status: pass
      - kind: unit
        ref: "tests/capture-walk.test.ts#an exhausted newest page keeps the window-closed note"
        status: pass
      - kind: e2e
        ref: "e2e/x.spec.ts#an automatic run reads one response in an inactive tab, never claims the list ended and opens no window"
        status: pass
    human_judgment: false
  - id: D3
    description: "ORDERING: a Sync now stops at the first known item only once firstImportDone is true; the reconnect case and an all-known page never stop a first import early"
    requirement: CONN-05
    verification:
      - kind: unit
        ref: "tests/capture-walk.test.ts#Sync now stops at the first known item only once firstImportDone is true"
        status: pass
      - kind: unit
        ref: "tests/sync-store.test.ts#startJob (reconnect trap, recorded reason)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Interrupted at 50, +5 saved, automatic run keeps the note, Sync now skips the known 50 fast and resumes at 51, then the next Sync now stops at the first known item"
    requirement: CONN-05
    verification:
      - kind: unit
        ref: "tests/capture-walk.test.ts#interrupted at 50"
        status: pass
      - kind: e2e
        ref: "e2e/x.spec.ts#interrupted at 50"
        status: pass
    human_judgment: false
  - id: D5
    description: "After the first import an automatic run whose newest page holds no known item records 'overflow'; the next Sync now is a full walk and clears it; overflow never overwrites another note"
    requirement: CONN-05
    verification:
      - kind: unit
        ref: "tests/capture-walk.test.ts#overflow"
        status: pass
      - kind: unit
        ref: "tests/sync-store.test.ts#a drained finish that carries overflow"
        status: pass
    human_judgment: false
  - id: D6
    description: "X_PAGING and CAPTURE_WINDOW_MINIMIZABLE each flip their behaviour from one constant; both wordings are written, pinned and carry an estimated time"
    requirement: CONN-02
    verification:
      - kind: unit
        ref: "tests/status.test.ts#the capture-window note: one switch, both wordings, an estimated time"
        status: pass
      - kind: unit
        ref: "tests/status.test.ts#xCopyFor: the X paging switch"
        status: pass
      - kind: unit
        ref: "tests/capture-walk.test.ts#chooseCaptureMode and the X paging switch"
        status: pass
      - kind: e2e
        ref: "e2e/x.spec.ts#newest-only: Sync now reads the newest page in an inactive tab and opens no window (run once with both constants flipped, then flipped back)"
        status: pass
    human_judgment: false
  - id: D7
    description: "The estimates (about a minute per 100 bookmarks, about 2 minutes per 100 saved posts) and whether the window may be minimized hold on real x.com and linkedin.com"
    verification: []
    human_judgment: true
    rationale: "Only a live account run measures real pacing and minimize behaviour; 04-11e sets both constants from that check"

duration: 35min
completed: 2026-11-16
status: complete
plan_head_before: 58f6a5eed4d7285f036538d617ca6f7a7e8fbaa5
plan_head_after: b8c733878ca35b7b46e2398984bba271f78714b8
commits: 4
---

# Phase 4 Plan 11b: Capture walk ordering and interrupted imports Summary

**One startJob gate makes Sync now walk a capture platform's whole list until the first import is complete (known pages skipped at 500 ms) and stop at the first known item only afterwards, automatic runs become a single drained newest-page read, and an interrupted walk keeps an honest "the window was closed" note until a manual run reaches the end.**

## Performance

- **Duration:** about 35 min
- **Started:** 2026-11-16T16:58Z (approx)
- **Completed:** 2026-11-16T17:33Z
- **Tasks:** 3 (tracer, TDD, auto)
- **Files modified:** 13 (1 created)

## Accomplishments

- **Window-closed note (tracer):** `endCaptureWalk(platform, now, { visible })` writes `partialImport { reason: 'window_closed' }` for a cut-short backfill or a walk past page 1; the capture session passes `visible` from its mode in `retire`, `handleCaptureTabRemoved` and both reaper paths; the reaper now also ends the walk of a capture tab that is still open with no live lease. `walkNote` renders both variants and `'overflow'` falls through to the standing note.
- **Automatic runs are one newest-page read:** `startNewestRead` + `SliceDeps.newestOnly` (set from `ConnectorHandle.captureMode === 'first-response'`) replace any job, fetch one page and finish with a drained finish, so `window_closed`, `stalled` and `overflow` notes, `firstImportDone` and `lastFullImport` survive even an exhausted page.
- **Ordering gate:** `startJob` allows an incremental walk only when `firstImportDone === true`, `lastFullImport` is set and no reason is recorded; leftover incremental jobs the gate refuses become backfills, backfill jobs are returned untouched. Dedicated test `Sync now stops at the first known item only once firstImportDone is true` (four cases) plus the store-level reconnect trap.
- **Fast skip and stop at known:** `fastSkipKnown` waits `KNOWN_PAGE_GAP_MS` (500, never longer than the normal gap) after a fully known backfill page; `stopAtFirstKnown` ends an incremental walk at the first page holding any stored item. `runPlatformSlice` passes both for `transport === 'capture'` only, so Reddit and YouTube are unchanged.
- **Overflow:** after the first import, a newest page of unknown items that is not the list end records `overflow` (never over another reason); the next Sync now is a full walk that clears it.
- **Switches:** `X_PAGING` (`scroll-last` shipped) drives `chooseCaptureMode` and `xCopyFor`; `CAPTURE_WINDOW_MINIMIZABLE` and `IMPORT_MINUTES_PER_100` feed `windowNoteFor`, whose four wordings are pinned.
- **Browser scenario:** `e2e/x.spec.ts` "interrupted at 50" runs 50 / +5 / skip fast / resume / stop at known against the fake X (new `perPage`, additive `addNewOnTop`, `holdFrom`/`release`, timestamped request log). Measured on the last run: gaps between requests 1 to 5 about 550 ms, the gap before the first page with a new item about 4000 ms.

## Task Commits

1. **Task 1 (tracer): window-closed note, automatic run reads only the newest page** - `e8d4057` (feat)
2. **Task 2 RED: failing tests for walk ordering, fast skip, overflow** - `32b5363` (test)
3. **Task 2 GREEN: ordering gate, fast skip, stop at first known, overflow** - `d7df768` (feat)
4. **Task 3: browser scenario, X_PAGING and window-note switches** - `b8c7338` (feat)

No refactor commit (nothing to clean up).

## TDD Gate Compliance (Task 2)

- **RED (`32b5363`):** 9 of 18 tests failed on the planned assertions: (a) `expected [null] to have a length of 5` (old gate treated `lastFullImport` as a finished import), (b) `expected [null,'10'] to have a length of 1` (stopped on all-known, not any-known), (c) 1 request instead of 5, (d) `expected 'incremental' to be 'backfill'`, the 50/+5/51 scenario (waits of 4000 instead of 500, `KNOWN_PAGE_GAP_MS` not exported), overflow (`partialImport` undefined), both `anyKnown` cases (`anyKnown is not a function`), and the Reddit-shaped backfill-over-known-pages case (old gate made it incremental). Semantic assessment: each failed on the behaviour being added, not on a syntax, fixture or discovery fault; the 9 passing tests were guards (exhausted newest page keeps notes, newest-only replaces a backfill, no-overflow cases) that Task 1 had already made true, so they were not RED. `gsd_run check tdd-red-evidence` was not run: the `gsd_run` resolver is not available in this worktree shell, so the evidence is the vitest output read directly.
- **GREEN (`d7df768`):** `tests/capture-walk.test.ts`, `tests/sync-store.test.ts`, `tests/sync-engine.test.ts` pass (127 tests), then `pnpm check` (912 passed at that point).
- **REFACTOR:** none.

## Files Created/Modified

- `src/db/db.ts` - `partialImport.reason` widened to `'stalled' | 'window_closed' | 'overflow'` (optional, unindexed, no version bump)
- `src/sync/store.ts` - `startNewestRead`, `endCaptureWalk` opts, `startJob` gate, `pageKnown`/`anyKnown`, `FinishJob.overflow`
- `src/sync/engine.ts` - `newestOnly`, `fastSkipKnown`, `stopAtFirstKnown`, `KNOWN_PAGE_GAP_MS`, overflow finish
- `src/sync/runtime.ts` - `ConnectorHandle.captureMode`, `newestOnly`/fast-skip deps, `chooseCaptureMode(…, paging)`
- `src/sync/capture-session.ts` - `visible` passed to `endCaptureWalk` at four call sites; reaper ends a capture walk with an open tab and no lease
- `src/sync/registry.ts` - `X_PAGING`
- `src/sync/status.ts` - window-closed/overflow notes, `xCopyFor`, `windowNoteFor`, the two constants
- `e2e/fake-x-server.ts`, `e2e/x.spec.ts` - fake X layout/hold/log, scenario and newest-only cases, `EXPECT_X_PAGING`
- `tests/capture-walk.test.ts` (new), `tests/sync-store.test.ts`, `tests/capture-session.test.ts`, `tests/status.test.ts`

## Decisions Made

See `key-decisions` above. The two switches ship at `X_PAGING = 'scroll-last'`, `CAPTURE_WINDOW_MINIMIZABLE = { x: false, linkedin: false }`, `IMPORT_MINUTES_PER_100 = { x: 1, linkedin: 2 }`; 04-11e decides them from the live check.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Reaper's new endCaptureWalk would have cleared a YouTube backfill job**
- **Found during:** Task 1 (reaper change)
- **Issue:** the plan adds `endCaptureWalk` to the reaper path for a still-open tab with no live lease, but YouTube's `openSessionTab` records a session too; clearing its job would restart a resumable YouTube backfill from the top after every service worker restart.
- **Fix:** the new call applies only when the platform's transport is `'capture'`. Added a test that a YouTube job and cursor survive the reaper.
- **Files modified:** `src/sync/capture-session.ts`, `tests/capture-session.test.ts`
- **Committed in:** `e8d4057`

**2. [Rule 1 - Bug, test] Existing reaper test pinned the old "reaping leaves the job" behaviour**
- **Found during:** Task 1
- **Fix:** the case now asserts the job is ended and the `window_closed` note is left, as the plan specifies.
- **Committed in:** `e8d4057`

**3. [Rule 3 - Blocking, fake only] Fake X page had no account switcher, so every slice start waited about 4 s**
- **Found during:** Task 3 verification (the plan's "gaps before requests 1 to 5 under 2500 ms" failed with 4288 ms before the first fast gap)
- **Issue:** `readAccount` polls up to its cap for `SideNav_AccountSwitcher_Button`, which the fake page lacked, so the gap between the window-load request and the next page included that poll, not pacing.
- **Fix:** the fake page renders the account switcher like the real one. The row now shows `@fakeuser` instead of the `X account` fallback; no spec asserted the fallback.
- **Files modified:** `e2e/fake-x-server.ts`
- **Verification:** the scenario then measured gaps of about 550 ms for requests 1 to 5.
- **Committed in:** `b8c7338`

**4. [Rule 1 - Bug, spec] "while the first import runs the page names X" needs the visible walk**
- **Found during:** Task 3 (flipping both constants to prove the newest-only case)
- **Fix:** added the `EXPECT_X_PAGING` skip to that case; it is in the plan's list of cases that need the walk but the plan did not name it.
- **Committed in:** `b8c7338`

### Notes on plan wording

- The plan's "waits before pages 1 to 5 are each 500 ms" is read as 0-based page indexes 1..5 (the requests that follow the five fully known pages 0..4); page index 5 holds the first unseen items and the wait before page index 6 is 4000 ms. The unit and e2e assertions use that reading and match the plan's numbers.
- `startJob` with `forceBackfill` and an existing incremental job now replaces it (previously any existing job was returned untouched); a backfill job is still returned untouched.

---

**Total deviations:** 4 auto-fixed (2 bug, 1 blocking fake-only, 1 spec skip)
**Impact on plan:** no scope creep; all touched files are in the plan's `files_modified`.

## Issues Encountered

- The worktree had no `node_modules` or gitignored model/ORT assets: `pnpm install --frozen-lockfile --offline` plus copying `public/ort` and `public/models` from the main checkout (all gitignored, nothing committed, lockfile unchanged).
- `tests/lint-rule.test.ts` timed out once (5 s) in a full parallel `vitest run` under load; it passes alone and in every `pnpm check`.
- No headed browser was used; every Playwright run was headless.
- To prove the `newest-only` fallback in the browser, both constants were flipped once (`X_PAGING = 'newest-only'`, `EXPECT_X_PAGING = false`), the spec run (6 passed, 9 skipped, including the newest-only case), then both flipped back and the full suite re-run.

## Verification Results

- `pnpm check` (lint, typecheck, vitest): 922 passed, 1 skipped.
- `DIGGIT_PHASE_BASE=2d16c62 pnpm exec vitest run tests/reddit-untouched.test.ts`: pass.
- `pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts e2e/linkedin.spec.ts e2e/capture-session.spec.ts e2e/sync.spec.ts e2e/platforms.spec.ts`: 43 passed, 1 skipped (the newest-only case, which runs only when X_PAGING is newest-only).
- Acceptance greps: all task criteria satisfied (e.g. `endCaptureWalk(...visible` 4 in capture-session.ts, `firstImportDone === true` 2 in store.ts, `holdFrom` 6 in fake-x-server.ts).

## Known Stubs

None.

## Threat Flags

None. T-04-34 (silent loss of older items) is mitigated by the single gate, the ordering test and the 50/+5/51 scenario at both levels; T-04-35 (fast paging) by the 500 ms floor limited to fully known backfill pages with normal pacing restored at the first new item; T-04-36 (row hides an incomplete import) by drained finishes that keep notes and overflow that never overwrites. No new network, auth or file surface.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 04-11c can delete `scrollStepInPage`/`DOM_RESCROLL_MS` (still used only by the dom rescroll) and reuse the same seams for LinkedIn: `captureMode: 'visible-window'` is already set, and `fastSkipKnown`/`stopAtFirstKnown` already apply to every capture transport.
- 04-11e decides `X_PAGING`, `CAPTURE_WINDOW_MINIMIZABLE` and `IMPORT_MINUTES_PER_100` from the live check (coverage D7, human judgment) and records the UI-SPEC supersession of the "restart from the top, no resume" decision.
- REQUIREMENTS.md was not touched: `gsd_run requirements.mark-complete` is not available in this worktree; CONN-02 and CONN-05 are listed in `requirements-completed` for the orchestrator's shared-ID gate.

---
*Phase: 04-youtube-x-and-linkedin*
*Completed: 2026-11-16*

## Self-Check: PASSED

- FOUND: tests/capture-walk.test.ts, src/sync/store.ts, src/sync/engine.ts, src/sync/runtime.ts, src/sync/registry.ts, src/sync/status.ts, src/sync/capture-session.ts, e2e/fake-x-server.ts, e2e/x.spec.ts
- FOUND commits: e8d4057, 32b5363, d7df768, b8c7338 (all ancestors of HEAD)
