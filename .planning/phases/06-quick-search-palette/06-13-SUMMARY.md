---
phase: 06-quick-search-palette
plan: 13
subsystem: ui
tags: [status-line, truncation, tooltip, shortcut-hint, kitchen-sink, gap-closure]

requires:
  - phase: 06-quick-search-palette
    provides: the full-page status row with the inline shortcut hint (06-07, 06-09), the sink baselines (06-10), 06-12 (UI-SPEC and shared e2e build ordering only)
provides:
  - full page shows no inline shortcut hint while the meaning-search-unavailable sentence shows; the palette footer keeps the shortcut
  - the unavailable sentence is one line with an ellipsis at every width, after the count segment has collapsed
  - shadcn Tooltip with the full sentence while the sentence is truncated (hover and keyboard focus), read once
  - amended 06-UI-SPEC.md, deferred-items.md item 1 closed
affects: [verify-work, ship]

gap_closure: true
gap_ids: [G-6-9]

actuals:
  tokens: 60000
  tasks: 3
  commits: 3
plan_head_before: 3ffd398aa485cb0fc1cca269920bc043e5b0a404
plan_head_after: 53013ff3f58ea1eca77fddb9d02e07c1e31a5cb5
commits: 3

tech-stack:
  added: []
  patterns:
    - "Count-first truncation: the count span takes shrink-100000 while the unavailable sentence shows, because flex-shrink is proportional to size (100 still clipped the sentence at 1280px)"
    - "A tooltip that is enabled and focusable only while its text is truncated (ResizeObserver plus scrollWidth > clientWidth), visual only, popup aria-hidden"

key-files:
  created: []
  modified:
    - src/entrypoints/app/App.tsx
    - src/components/status-line.tsx
    - src/components/semantic-status.tsx
    - src/components/shortcut-hint.tsx
    - src/entrypoints/kitchen-sink/Phase6Sink.tsx
    - e2e/palette-visual.spec.ts
    - e2e/shortcut.spec.ts
    - e2e/sink-palette.spec.ts
    - e2e/sink.spec.ts
    - e2e/semantic-status.spec.ts
    - e2e/sink-palette.spec.ts-snapshots/ (four darwin PNGs)
    - .planning/phases/06-quick-search-palette/06-UI-SPEC.md
    - .planning/phases/06-quick-search-palette/deferred-items.md

key-decisions:
  - "The token-only lint gate accepted shrink-100000; no fallback was needed"
  - "The tooltip shows only while the sentence is truncated: a fitting sentence gets no extra tab stop and no tooltip repeating text already visible"
  - "While unavailable, the ' · ' separator is rendered inside the count span so it collapses with the count (see deviation 1)"

requirements-completed: []

status: complete
---

# Phase 6 Plan 13: G-6-9 status row Summary

The full page drops the inline shortcut hint while "Meaning search unavailable" shows, the sentence truncates to one line with an ellipsis at every width (count segment gives way first), and a shadcn Tooltip shows the full sentence on hover and keyboard focus while it is truncated.

Testing was stopped part-way by user decision (see "Not run"). All three tasks are implemented and committed; the verification that ran is listed exactly below.

## Task status

| Task | Status | Commit |
|------|--------|--------|
| 1. No hint while unavailable, one-line truncation, full-page e2e over load/oom/lost x 1280/640/600/560/520 | done, verified | 25f7410 |
| 2. ShortcutHint prop removed, kitchen sink unavailable-640 and -520, sink checks, darwin sink-palette baselines, Phase 3 sink clip rule | done, verified before Task 3 | 56538aa |
| 3. Tooltip on the truncated sentence, UI-SPEC rules, deferred item 1 closed | done; only its own new e2e test was run | 53013ff |

## Checks that ran

- Task 1 red run on the pre-fix build: the full-page test failed at its first assertion (`hint load at 1280`: expected no hint, found 1). The e2e `p[role=status]` overlap itself was not asserted red separately; the pre-fix overlap (status text 538px in a 481px box, sentence 48px past Retry at 1280, reason load) is the planning-time measurement, which agrees with deferred-items.md.
- Task 1 green: `pnpm check` lint and typecheck, `pnpm build:e2e`, `palette-visual.spec.ts -g "full page"`, `shortcut.spec.ts` and `semantic-status.spec.ts` all passed (12 of 12 for the latter two).
- Measured at Task 1 (status scrollWidth/clientWidth, sentence-to-Retry gap, count width, before the separator change): 1280 load 663/663, gap 8.0, not clipped, count 125.4; lost 1280 663/663, gap 8.0, count 59.5; 560 (all reasons) 455/455, gap 8.0, clipped, count 0.0. Retry is 49.0px wide at both 1280 and 560 with computed `flex-shrink` 0 (shadcn Button base `shrink-0`). After the separator change the same run (all 15 reason/width cells) still passed: status never overflows, gap 8.0 everywhere, sticky 116px, sentence clipped only when count <= 1px (e.g. load 640 count 7.6 not clipped, lost 640 count 0 clipped).
- Task 2 green after the separator change: `sink-palette.spec.ts`, `sink.spec.ts` and `palette-visual.spec.ts -g "full page"` together, 30 passed.
- Task 3: the new test `unavailable, truncated (G-6-9)` failed before the component change (no tooltip trigger) and passed after it (hover and focus tooltip, full sentence, aria-hidden popup, no aria-label/labelledby/describedby/title, sentence exactly once in the accessibility tree, sticky 116px, axe clean, Shift+Tab order sentence then Retry, Esc closes, no tabindex and no tooltip at 1280).
- `pnpm check` (lint, typecheck, vitest): 1095 passed, 1 skipped, on the final code state (run before the planning-doc edits). One earlier full run had `tests/search-bench.test.ts` fail its 10k timing budget (38.9ms vs 30ms) under load; rerun alone it passed. Not changed.
- Final `pnpm lint`, `pnpm typecheck` and `pnpm build` (production build) pass on the committed state. `git diff --quiet` is clean for `src/components/ui/tooltip.tsx`, `package.json` and `pnpm-lock.yaml` (no new component, no new dependency).

## Not run (by user decision to stop testing)

- After the Task 3 tooltip commit, none of these were re-run: `sink.spec.ts`, `sink-palette.spec.ts`, `palette-visual.spec.ts` full page, `shortcut.spec.ts`, and the other tests in `semantic-status.spec.ts`. A 41-test run of the four spec files was killed part-way through.
- The Task 3 verify grep gates (UI-SPEC and deferred-items) were run by hand and held (G-6-9 x4, "at every width" x2, "tooltip" x9, both removed phrases 0, "Status: closed" x1, no `## 3.` item), but the full automated verify command was not run end to end.
- The orchestrator's full Playwright suite and `pnpm verify:build` are still to be run.
- Must_haves therefore proven only up to the point above: hint absence, no overlap, one line, full accessible text, count-first, sink checks (all green before Task 3) and the tooltip behaviour at 560/1280 (green once, alone). The claim that the tooltip changes no screenshot (it is closed in every shot and `tabIndex` does not paint) was not re-verified after Task 3.

## Baselines

- Regenerated, darwin only, reviewed by eye: `sink-phase6-light`, `sink-phase6-dark`, `sink-phase6-narrow-light`, `sink-phase6-narrow-dark` (`-chromium-darwin.png`). The hint is gone from the unavailable rows, an unavailable-640 row with an ellipsis was added, nothing else moved. The first regeneration was within the 0.001 diff tolerance of the later separator change, so the four files were deleted and regenerated against the final Task 2 code to make them exact.
- These four are possibly stale only if the Task 3 tooltip changed a screenshot, which is not expected but was not re-run. No `sink.spec.ts` or `palette-visual.spec.ts` baseline changed (their screenshots passed unchanged before Task 3).
- No Linux PNG was written. Linux baselines for sink-palette (none exist yet) must come from `.github/workflows/update-snapshots.yml` after push.

## Deviations from Plan

**1. [Rule 1 - Bug] Orphan separator dot while the count has collapsed**
- **Found during:** Task 2 baseline review (the first regenerated 640 unavailable row showed a lone " · " before the warning icon).
- **Issue:** the separator was a separate `shrink-0` span, so when the count collapsed to 0 (the normal case for reason lost at 640px) a dot was left in front of the icon. Only the narrow rule hid it before.
- **Fix:** while unavailable, `StatusLine` renders the separator inside the count span (text order unchanged), so it goes with the count. Other states are untouched.
- **Files modified:** `src/components/status-line.tsx` (committed with Task 2, 56538aa).

Otherwise the plan was executed as written. `shrink-100000` passed the lint gate, so the fallback was not used.

## Known Stubs

None.

## Threat Flags

None. UI-only change; no new endpoint, permission or storage.

## Handoff

- Run the full Playwright suite and `pnpm verify:build` (orchestrator).
- Linux baselines for sink-palette and palette-visual via the update-snapshots workflow after push.
- Human check: none needed that required a headed browser.

## Self-Check: PASSED

Commits 25f7410, 56538aa and 53013ff exist on phase-6-palette; modified files exist; `git rev-list --count` from plan_head_before is 3.
