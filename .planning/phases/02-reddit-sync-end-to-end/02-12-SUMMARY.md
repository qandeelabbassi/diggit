---
phase: 02-reddit-sync-end-to-end
plan: 12
subsystem: ui
tags: [result-row, importing-state, first-run, reddit, e2e, playwright]
requires:
  - phase: 02-reddit-sync-end-to-end
    provides: "PlatformsSheet, useDerivedStatus/useSyncStatus (02-10); Item.kind and Reddit normalizer (02-04/02-08)"
provides:
  - "ResultRow Reddit mapping: muted unhighlighted `Comment on ` prefix, u/ and r/ prefixes, no media for real Reddit rows, no empty snippet paragraph"
  - "App firstImportRunning states: disabled `Importing from Reddit…` field, five skeleton rows, `Importing your Reddit saves`, ` · Still importing from Reddit` suffix"
  - "First-run `Connect a platform` outline button opening the Platforms sheet"
  - "Selection that follows the selected item id and scroll anchoring when items arrive above"
affects: [phase-03-search, phase-04-overlay]
actuals:
  tasks: 2
  commits: 2
tech-stack:
  added: []
  patterns:
    - "firstImportRunning = connected && syncing && firstImportDone === false, derived from useDerivedStatus"
    - "e2e forwarding gate proxy (holds saved.json until release) to make 'first page not yet landed' deterministic without touching the shared fake server"
key-files:
  created:
    - e2e/reddit-rows.spec.ts
  modified:
    - src/components/result-row.tsx
    - src/components/state-message.tsx
    - src/components/result-list.tsx
    - src/entrypoints/app/App.tsx
key-decisions:
  - "Reddit u/ and r/ are added only when absent, because demo Reddit items already store the prefix"
  - "Real (non-demo) Reddit rows ignore item.media entirely, so no remote image can load; demo Reddit rows keep their Phase 1 thumbnails"
  - "A title-less comment renders no title line at all (no dangling `Comment on `)"
  - "The `Connect a platform` button is opt-in via an optional onConnect prop so the kitchen sink first-run screenshots are unchanged"
requirements-completed: [CONN-03, SYNC-03]
coverage:
  - id: D1
    description: "Saved comments render a muted, unhighlighted `Comment on ` + parent title; posts and comments show u/author, r/subreddit, Posted {when}; link posts and removed bodies render at 128px with no snippet and no `undefined`"
    requirement: CONN-03
    verification:
      - kind: e2e
        ref: "e2e/reddit-rows.spec.ts#a saved comment reads as \"Comment on {post title}\" and a link post has no snippet"
        status: pass
    human_judgment: false
  - id: D2
    description: "First import with an empty library shows the disabled `Importing from Reddit…` field, five skeleton rows and `Importing your Reddit saves`, never `Nothing saved here yet`; the first committed page enables and focuses the field once; the suffix appears while items are present"
    requirement: SYNC-03
    verification:
      - kind: e2e
        ref: "e2e/reddit-rows.spec.ts#first import with an empty library: importing states, then the field enables and focuses"
        status: pass
    human_judgment: false
  - id: D3
    description: "`Connect a platform` opens the Platforms sheet and focus returns to it on close; a connected, idle, empty library keeps `Nothing saved here yet` with the row reading `Synced {when} · 0 items`"
    requirement: SYNC-03
    verification:
      - kind: e2e
        ref: "e2e/reddit-rows.spec.ts#Connect a platform opens the Platforms sheet and focus returns to it on close"
        status: pass
      - kind: e2e
        ref: "e2e/reddit-rows.spec.ts#connected with an empty Reddit list keeps \"Nothing saved here yet\" and reads 0 items"
        status: pass
    human_judgment: false
  - id: D4
    description: "Toggling Demo library never adds, moves or removes real Reddit items and the Reddit count excludes demo items"
    requirement: SYNC-03
    verification:
      - kind: e2e
        ref: "e2e/reddit-rows.spec.ts#toggling Demo library never touches real Reddit items"
        status: pass
    human_judgment: false
  - id: D5
    description: "Items arriving from a sync do not move the selected row or the scroll position"
    requirement: SYNC-03
    verification:
      - kind: e2e
        ref: "e2e/reddit-rows.spec.ts#items arriving from a sync do not move the selected row or the scroll position"
        status: pass
    human_judgment: false
  - id: D6
    description: "Visual quality of the importing and first-run states (skeleton rows, disabled field, outline Connect a platform button)"
    verification: []
    human_judgment: true
    rationale: "Layout, spacing and tone are design judgments no assertion covers"
duration: 11min
completed: 2026-11-01
status: complete
commits: 2
plan_head_before: 1c606740f12426448adb5a5e47fdc0e4e93353ed
plan_head_after: 173293856ced0d12a10e99c9cce9a619d8be22cc
---

# Phase 2 Plan 12: Reddit rows and importing states Summary

Reddit saves read correctly in the existing list (`Comment on ` prefix, `u/` and `r/`, text-only 128px rows) and a first import is shown honestly (disabled `Importing from Reddit…` field, skeleton rows, status wording, focus once, `Connect a platform`), with selection and scroll held steady while items arrive.

## Performance

- **Duration:** 11 min
- **Started:** 2026-11-01T12:27:00Z
- **Completed:** 2026-11-01T12:38:00Z
- **Tasks:** 2
- **Files modified:** 5 (1 created)

## Accomplishments
- `ResultRow` maps Reddit data: muted `Comment on ` outside the highlighter (so never highlighted and not in the indexed title), `u/`/`r/` prefixes, no media for real Reddit rows, empty snippet renders nothing, title-less comments omit the title line.
- `App` derives `firstImportRunning` and adds an `importing` view: disabled field with `Importing from Reddit…`, `SkeletonRows` (5), status `Importing your Reddit saves`, no first-run message; the status line gets ` · Still importing from Reddit` once items exist; a not-yet-loaded sync row with an empty library stays `pending` so `Nothing saved here yet` never flashes during an import.
- First-run adds an outline `Connect a platform` button wired to the Platforms sheet (focus returns to it on close).
- Selection follows the selected item id after the user navigates, and `ResultList` re-anchors the scroll when the id list changes while scrolled, so newer items arriving above do not shift what the user is looking at.
- `e2e/reddit-rows.spec.ts` (6 specs) covers all of it, using a small forwarding gate proxy to hold `saved.json` so the pre-first-page state is deterministic.

## Task Commits

1. **Task 1: Reddit result row mapping (tracer)** - `4f6f32e` (feat)
2. **Task 2: First-run Connect a platform, importing states, demo independence** - `1732938` (feat)

**Plan metadata:** committed with this SUMMARY (docs: complete plan)

## Files Created/Modified
- `src/components/result-row.tsx` - Reddit mapping (`Comment on `, `u/`, `r/`, no media, no empty snippet)
- `src/components/state-message.tsx` - optional `onConnect` and the `Connect a platform` outline button
- `src/components/result-list.tsx` - scroll anchoring when ids change while scrolled
- `src/entrypoints/app/App.tsx` - `firstImportRunning`, `importing` view, status suffix, selection by id, Connect wiring
- `e2e/reddit-rows.spec.ts` - comment/link-post rows, importing states, Connect, empty connected library, demo independence, arrivals

## Decisions Made
- `u/`/`r/` are prefixed only when absent: Phase 1 demo Reddit items already store them.
- Real Reddit rows ignore `item.media` (defence against any remote thumbnail, T-02-30); demo Reddit rows keep Phase 1 thumbnails so Phase 1 specs and screenshots are unchanged.
- `onConnect` is optional so the kitchen sink first-run screenshots do not change.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Selection and scroll stability while items arrive**
- **Found during:** Task 2
- **Issue:** The plan's must-have says arriving items do not move the selected row or scroll position, but selection was an index and the virtualized list had no anchoring, so rows inserted above shifted both (the new e2e failed with a 640px shift before the fix).
- **Fix:** `App` tracks `selectedId` after user navigation; `ResultList` adds a layout effect that scrolls by the index delta of the row under the sticky block when the id list changes while `scrollY > 0`.
- **Files modified:** src/entrypoints/app/App.tsx, src/components/result-list.tsx (the latter is not in the plan's `files_modified`)
- **Verification:** `items arriving ...` e2e passes with the change and fails without it.
- **Committed in:** 1732938

**2. [Rule 2 - Missing critical functionality] No first-run flash while the sync row loads**
- **Found during:** Task 2
- **Issue:** Before the sync row resolved, an empty library with an import running would briefly render `Nothing saved here yet`.
- **Fix:** An empty library with `reddit.ready === false` stays in the `pending` (skeleton) view.
- **Committed in:** 1732938

**3. [Rule 3 - Blocking] Deterministic "before the first page" state without editing the shared fake server**
- **Found during:** Task 2
- **Issue:** Pacing only delays the second request, so the first page commits within milliseconds of Connect and the importing state cannot be observed with pacing alone.
- **Fix:** The spec starts a local forwarding gate proxy that holds `saved.json` until released; all requests still reach the fake server so the read-only assertion applies. `e2e/fake-reddit-server.ts` was left untouched.
- **Committed in:** 1732938

---

**Total deviations:** 3 auto-fixed (2 Rule 2, 1 Rule 3)
**Impact on plan:** Necessary to meet the plan's own stated truths; one extra file touched (`result-list.tsx`), no scope creep.

## Issues Encountered
- The worktree had no `node_modules`; ran `pnpm install --frozen-lockfile` (lockfile unchanged, no new packages).

## Known Stubs
None.

## Threat Flags
None. Text is rendered as React text nodes through the existing highlighter, links go through `safeHref`, and real Reddit rows never render an image (T-02-30 mitigated).

## User Setup Required
None - no external service configuration required.

## Verification
- `pnpm check` (lint, typecheck, 313 unit tests): pass.
- `pnpm build:e2e && playwright test e2e/reddit-rows.spec.ts e2e/results.spec.ts e2e/theme-demo.spec.ts`: 21 passed.
- Full Playwright suite: 53 passed, 1 skipped. `pnpm verify:build`: pass.

## Next Phase Readiness
Ready for the remaining Phase 2 plans; the main page now handles Reddit data and imports honestly.

## Self-Check: PASSED
- Created file `e2e/reddit-rows.spec.ts`: FOUND
- Commits `4f6f32e`, `1732938`: FOUND

---
*Phase: 02-reddit-sync-end-to-end*
*Completed: 2026-11-01*
