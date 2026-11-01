---
phase: 02-reddit-sync-end-to-end
plan: 13
subsystem: testing
tags: [kitchen-sink, playwright, axe, screenshots, reduced-motion, performance, longtask, a11y]
requires:
  - phase: 02-reddit-sync-end-to-end
    provides: "PlatformRow, DisconnectDialog, SyncIndicator, PlatformsButton (02-10, 02-11); Reddit rows and importing states (02-12); fake Reddit server (02-06)"
provides:
  - "Kitchen sink renders every UI-SPEC Enforcement state with static props, in light and dark, wide and 520px"
  - "e2e/sink.spec.ts: contract-text assertions, 520px narrow rules, open sheet and dialog with axe, document.getAnimations() empty under reduced motion"
  - "Regenerated four darwin baselines (reviewed by eye)"
  - "e2e/sync-perf.spec.ts: required 1,000-item import then scroll, no long task over 50 ms, count reads 1,000"
  - "Green phase gate: pnpm check && pnpm verify:build && pnpm e2e"
affects: [phase-03-search, verify-work, phase-02-verification]
actuals:
  tokens: 9500
  tasks: 2
  commits: 2
tech-stack:
  added: []
  patterns:
    - "Modal overlays on the kitchen sink are shown through launcher buttons and asserted (text, focus, axe, animations) rather than screenshotted, so the four baseline files stay four"
    - "Timezone pinned to UTC through CDP Emulation.setTimezoneOverride in openSink so clock-time copy (Retrying at 12:30 PM) is stable in baselines"
    - "Long-task measurement is calibrated first with a deliberate 120 ms block, so an empty result is evidence and not a dead observer"
key-files:
  created:
    - e2e/sync-perf.spec.ts
  modified:
    - src/entrypoints/kitchen-sink/KitchenSink.tsx
    - e2e/sink.spec.ts
    - e2e/sink.spec.ts-snapshots/sink-dark-chromium-darwin.png
    - e2e/sink.spec.ts-snapshots/sink-light-chromium-darwin.png
    - e2e/sink.spec.ts-snapshots/sink-narrow-dark-chromium-darwin.png
    - e2e/sink.spec.ts-snapshots/sink-narrow-light-chromium-darwin.png
    - src/components/platform-row.tsx
    - src/components/platforms-button.tsx
    - e2e/platforms.spec.ts
key-decisions:
  - "Sync now accessible name is `{visible label} for Reddit` (starts with the visible text, WCAG 2.5.3) instead of the UI-SPEC's `Sync Reddit now`, which axe flags as label-content-name-mismatch"
  - "The Platforms header button uses the default Button size (14px) because size sm renders 12.8px, off the 12/14/16 type scale the sink asserts"
  - "Sheet and disconnect dialog are exercised through launchers, not inline screenshots; baselines stay macOS-suffixed per the Phase 1 decision (the repo still has no remote)"
requirements-completed: [SYNC-07, CONN-03, SYNC-03]
coverage:
  - id: D1
    description: "Kitchen sink renders every Phase 2 state in UI-SPEC Enforcement (header indicator states, 14 Reddit row states with the u/{accountName} line, Coming soon rows, Sync all enabled and disabled, Reddit result rows, first run Connect a platform, importing state, status suffix) in light and dark, wide and 520px, with zero axe violations and an on-scale type check"
    requirement: CONN-03
    verification:
      - kind: automated_ui
        ref: "e2e/sink.spec.ts#sink: light|dark screenshot, axe and type scale; sink: light|dark phase 2 states render their contract"
        status: pass
    human_judgment: false
  - id: D2
    description: "At 520px Platforms is an icon button that keeps its name, Syncing… is hidden but announced, the sheet leaves a gutter, nothing scrolls sideways"
    requirement: SYNC-03
    verification:
      - kind: automated_ui
        ref: "e2e/sink.spec.ts#sink: light|dark at a 520px viewport"
        status: pass
    human_judgment: false
  - id: D3
    description: "Under reduced motion document.getAnimations() is empty with a syncing row, the sheet open, and each disconnect dialog variant open; axe passes on each open overlay"
    requirement: SYNC-03
    verification:
      - kind: automated_ui
        ref: "e2e/sink.spec.ts#sink: light|dark reduced motion with the sheet and dialog open"
        status: pass
    human_judgment: false
  - id: D4
    description: "Reddit rows with long subreddit, author and title keep 128px, meta truncates, badge and date stay inside the row, no `undefined`"
    requirement: CONN-03
    verification:
      - kind: automated_ui
        ref: "e2e/sink.spec.ts#sink: light|dark phase 2 states render their contract (and the baselines)"
        status: pass
    human_judgment: false
  - id: D5
    description: "A 1,000-item fake-Reddit import then scroll records no long task over 50 ms; the status count reads 1,000 saved items; the list stays virtualised; the fake server saw only allowed GETs and its list is unchanged"
    requirement: SYNC-07
    verification:
      - kind: e2e
        ref: "e2e/sync-perf.spec.ts#1,000-item import then scroll: no long task over 50 ms and the count reads 1,000"
        status: pass
    human_judgment: false
  - id: D6
    description: "Full phase gate pnpm check && pnpm verify:build && pnpm e2e exits 0"
    verification:
      - kind: other
        ref: "pnpm check && pnpm verify:build && pnpm e2e (328 unit, 62 e2e passed, 1 pre-existing skip, assert-build passed)"
        status: pass
    human_judgment: false
  - id: D7
    description: "Live UAT with the user's real Reddit account: Connect asks for reddit.com access at that moment, saves import and are searchable, the Reddit saved list is identical before and after sync, items stay after Disconnect (keep data); ROADMAP success criteria 1 and 5"
    requirement: SYNC-07
    verification: []
    human_judgment: true
    rationale: "Needs the user's real logged-in Reddit account and Chrome's native permission prompt, which automation cannot drive. NOT YET RUN: harvested at end of phase (human_verify_mode end-of-phase)."
duration: 45min
completed: 2026-11-01
status: complete
commits: 2
plan_head_before: 4d423f03769dba9fce890b75b3dc257dd20ea972
plan_head_after: 3b4d37edb27aff7dac79cb957c53e04739a27712
---

# Phase 2 Plan 13: Phase 2 kitchen sink, 1,000-item measurement and phase gate Summary

Every Phase 2 UI state now renders on the kitchen sink with accessibility, narrow and reduced-motion assertions and reviewed baselines, a calibrated 1,000-item import-then-scroll spec is a required pass (no long task, count `1,000`), and the full phase gate is green; the live Reddit read-only UAT is the one item left for the human.

## Performance

- **Duration:** about 45 min
- **Completed:** 2026-11-01
- **Tasks:** 2 of 2 automated; the live UAT human-check is pending (see below)
- **Files modified:** 9 (1 created), 4 of them PNG baselines

## Accomplishments
- Kitchen sink: header with idle, syncing, attention one and attention several (wide, plus two 520px containers); `PlatformRow` in all 14 Copywriting states (connected ones show `u/diggit_tester`) plus X, YouTube and LinkedIn as `Coming soon`; `Sync all` enabled and disabled; launchers for the real sheet and the `DisconnectDialog` (unticked, no items, syncing); five Reddit result rows (self-text post, link post, saved comment, removed comment, very long subreddit/author/title); first run with `Connect a platform`; the importing state (disabled `Importing from Reddit…` field, status line, five skeleton rows); the `· Still importing from Reddit` status suffix.
- `e2e/sink.spec.ts` keeps the axe, type-scale and screenshot checks and adds: exact copy and button state per row, one primary button per row at most, Reddit rows exactly 128px with badge and date inside the row, header indicator texts, 520px narrow rules and sheet gutter, and a reduced-motion test that opens the sheet and every dialog variant (checking initial focus on `Keep Reddit connected`, the unticked box, the helper and destructive label after ticking, `The current sync will stop.`) asserting `document.getAnimations()` is empty and axe is clean at each step.
- Four darwin baselines regenerated with `--update-snapshots` and every Phase 2 region inspected by eye in light and dark, wide and narrow.
- `e2e/sync-perf.spec.ts`: opens the app on an empty library, starts a non-buffered `longtask` observer, imports 1,000 fake saves (pacing 0), waits for `1,000 saved items, newest first`, scrolls 54,000 px. Result over four runs: zero long tasks, p95 frame 16.7 to 16.8 ms, 23 DOM rows, no loss or duplication (1,000 unique ids). The spec first proves the observer works with a deliberate 120 ms block.
- Phase gate: `pnpm check` (328 unit tests), `pnpm verify:build` (assert-build passed) and `pnpm e2e` (62 passed, 1 skipped that was skipped before this plan) all exit 0.

## Task Commits

1. **Task 1: Phase 2 states on the kitchen sink with refreshed baselines (tracer)** - `d09dbbd` (test)
2. **Task 2: Required 1,000-item import and scroll long-task spec** - `3b4d37e` (test)

**Tracer gate:** Task 1 is `type="tracer"` with an automated-only `<verify>`; in end-of-phase mode it was re-run (`pnpm check && pnpm build:e2e && playwright test e2e/sink.spec.ts e2e/platforms.spec.ts`: 15 passed) before Task 2: tracer verified end-to-end, expanding.

**Plan metadata:** committed with this SUMMARY (docs: complete plan)

## Files Created/Modified
- `src/entrypoints/kitchen-sink/KitchenSink.tsx` - Phase 2 groups, synthetic fixtures (no real titles, names or permalinks), launchers for sheet and dialog
- `e2e/sink.spec.ts` - timezone pin, narrow and contract assertions, reduced-motion with overlays open, axe on open overlays
- `e2e/sink.spec.ts-snapshots/*.png` - four regenerated baselines
- `e2e/sync-perf.spec.ts` - required 1,000-item import and scroll measurement
- `src/components/platform-row.tsx` - Sync now accessible name fix
- `src/components/platforms-button.tsx` - default size
- `e2e/platforms.spec.ts` - three queries updated to the new accessible name

## Decisions Made
- Accessible name of the Sync button is `{visible label} for Reddit` (`Sync now for Reddit`, `Syncing… for Reddit`, `Try syncing again for Reddit`): starts with the visible text so it satisfies WCAG 2.5.3 and still tells repeated platform rows apart.
- Overlays are covered by interaction tests instead of extra screenshots, keeping exactly the four baseline files the plan lists.
- The p95 frame assertion (under 20 ms, the same bar as `e2e/perf.spec.ts`) is included in the sync-perf spec in addition to the required long-task and count assertions; it held on four consecutive runs.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Sync now accessible name failed axe label-content-name-mismatch**
- **Found during:** Task 1 (first axe pass over the new row states and the open sheet)
- **Issue:** The button's `aria-label="Sync Reddit now"` does not contain its visible text (`Sync now`, `Syncing…`, `Try syncing again`). The UI-SPEC says the visible label "is contained in that name", which is not true of the specified string. This is a real WCAG 2.5.3 failure in the shipped sheet, and the plan requires zero axe violations.
- **Fix:** `aria-label={`${status.syncNowLabel} for Reddit`}`; updated the three `Sync Reddit now` queries in `e2e/platforms.spec.ts`.
- **Files modified:** src/components/platform-row.tsx, e2e/platforms.spec.ts (neither in the plan's `files_modified`)
- **Verification:** sink axe passes in both themes with the sheet open; platforms.spec passes (7 tests).
- **Committed in:** d09dbbd

**2. [Rule 1 - Bug] `Platforms` header button text was 12.8px, off the type scale**
- **Found during:** Task 1 (the existing sink type-scale check now reaches the PlatformsButton)
- **Issue:** `Button size="sm"` resolves to `text-[0.8rem]` (12.8px). UI-SPEC says to use the default size (14px) unless the sink proves otherwise; it proved otherwise.
- **Fix:** removed `size="sm"` in `src/components/platforms-button.tsx` (the button is now h-8, matching the other header controls' rhythm).
- **Verification:** type-scale check passes in both themes.
- **Committed in:** d09dbbd

**3. [Rule 3 - Blocking] Deterministic clock text in baselines**
- **Found during:** Task 1
- **Issue:** `Retrying at {time}` copy uses the local time zone, so baselines would differ by host.
- **Fix:** `openSink` pins the page time zone to UTC through CDP before navigation.
- **Committed in:** d09dbbd

### Plan-vs-reality notes (no code change)
- **Sheet and dialog are not in the screenshots.** A modal sheet or alert dialog cannot sit inline on the page without inerting it, so the sink shows launchers and the spec opens them. The plan's four baseline files are unchanged in number; the open sheet and dialog variants are verified by assertions and axe, not pixel baselines.
- **"Sheet full width minus gutter" at 520px.** The generated `SheetContent` is `w-3/4` below the `sm` breakpoint (390px at 520), which leaves a gutter; the spec asserts width above 300 and below 520 and no horizontal scroll. UI-SPEC wording ("full width minus gutter" vs "the generated w-3/4 stays") is internally loose; left as built.

**Total deviations:** 3 auto-fixed (2 Rule 1, 1 Rule 3). **Impact:** two production components touched to fix real accessibility and type-scale defects the new sink checks exposed; no scope creep.

## Issues Encountered
- The worktree had no `node_modules`; ran `pnpm install --frozen-lockfile` (lockfile unchanged, no new packages).
- The first calibration attempt for the long-task observer used a plain `page.evaluate` busy loop and was not reported by Chrome; scheduling the block from a `setTimeout` task is reported and is what the spec uses.

## Live UAT (human-check): PENDING, not run by this executor

The end-of-phase live read-only UAT needs the user's real logged-in Reddit account and Chrome's native permission prompt, so it is harvested by the verifier, not run here. No real titles, usernames or permalinks are recorded anywhere (T-02-31). Steps, from the plan:

1. `pnpm build`, load `.output/chrome-mv3` unpacked in everyday Chrome logged into Reddit.
2. Note the first 10 saved items on reddit.com/user/me/saved (keep the note private).
3. Open Diggit, Platforms, Connect Reddit: Chrome must ask for reddit.com access at that moment. Accept.
4. Wait for `Synced`; the row shows `u/{your name}`.
5. Search a word from one saved comment and one saved post.
6. Confirm the reddit.com saved list is identical to the noted list.
7. Disconnect (keep data): items stay searchable.

Expected: prompt only at Connect; saves import and are searchable; Reddit's list unchanged; items remain after disconnect. 02-SPIKE.md records the live transport as resolved (sw-fetch primary, tab fallback), so no "unresolved" fallback sentence applies.

Outcome: **not yet recorded** (counts and pass/fail only to be added by the verifier). A matching `unrun-verify` entry was appended to `.planning/WINDOWS.md`.

## Known Stubs
None.

## Threat Flags
None new. In non-production builds the kitchen sink's `DisconnectDialog` confirm would send a real `sync.disconnect` if a person clicked it; the sink is excluded from production builds and the specs never confirm. Noted, not mitigated further. T-02-31 mitigated: synthetic fixtures only, UAT notes hold no personal data.

## Self-Check: PASSED
- Created file `e2e/sync-perf.spec.ts`: FOUND
- Commits `d09dbbd`, `3b4d37e`: ancestors of HEAD; measured count 2
- Task acceptance criteria re-run: sink baselines updated and reviewed, axe passes, reduced-motion assertions pass; sync-perf passes with no long task and count `1,000`; phase gate exits 0. The UAT acceptance criterion (outcome recorded) is the documented pending item above.

---
*Phase: 02-reddit-sync-end-to-end*
*Completed: 2026-11-01*
