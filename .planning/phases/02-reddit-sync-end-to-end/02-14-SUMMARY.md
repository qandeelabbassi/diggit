---
phase: 02-reddit-sync-end-to-end
plan: 14
subsystem: ui
tags: [disconnect-dialog, alert-dialog, tailwind, playwright, geometry-test, screenshots, a11y, gap-closure]
gap_ids: [G-02-10]
requires:
  - phase: 02-reddit-sync-end-to-end
    provides: "DisconnectDialog (02-10, 02-11); kitchen sink launchers and sink.spec.ts (02-13)"
provides:
  - "DisconnectDialog is max-w-lg (512px) from sm up; footer wraps instead of overflowing"
  - "Destructive confirm uses a solid token fill that meets AA contrast"
  - "Sink geometry regression test at 1280, 640 and 520px, light and dark"
  - "Two element baselines of the ticked destructive dialog"
affects: [verify-work, phase-02-verification]
status: complete
commits: 3
plan_head_before: c312f60ed42ec4f62857112d828d9f023d1a4f1b
plan_head_after: 3cfe57a9aa9a95385e01aabf8b2d947d643e6559
actuals:
  tokens: 6500
  tasks: 2
  commits: 3
tech-stack:
  added: []
  patterns:
    - "Width overrides on a generated shadcn primitive go through the wrapper's className using the same variant key (data-[size=default]:sm:max-w-lg) so cn drops the generated class"
    - "Geometry assertions (bounding boxes plus scrollWidth) guard overflow that a screenshot alone could miss"
key-files:
  created:
    - e2e/sink.spec.ts-snapshots/disconnect-dialog-destructive-light-chromium-darwin.png
    - e2e/sink.spec.ts-snapshots/disconnect-dialog-destructive-dark-chromium-darwin.png
  modified:
    - src/components/disconnect-dialog.tsx
    - e2e/sink.spec.ts
    - .planning/phases/02-reddit-sync-end-to-end/02-UI-SPEC.md
key-decisions:
  - "Dialog width is max-w-lg (512px) from sm up; max-w-xl fallback was not needed (same-row assertion passes at 1280 and 640px)"
  - "Destructive confirm is solid bg-destructive with text-primary-foreground, replacing the generated tinted variant, because the tint measured 3.97:1 once the button was fully visible"
requirements-completed: [SET-02]
coverage:
  - id: D1
    description: "With the delete box ticked, the footer and both buttons sit inside the disconnect dialog at 1280, 640 and 520px, neither dialog nor footer scrolls sideways, and the buttons share a row from sm up (G-02-10)"
    requirement: SET-02
    verification:
      - kind: automated_ui
        ref: "e2e/sink.spec.ts#sink: light|dark disconnect dialog keeps its footer and buttons inside the box"
        status: pass
    human_judgment: false
  - id: D2
    description: "The ticked destructive dialog has stable light and dark element baselines; the four existing sink baselines are unchanged"
    requirement: SET-02
    verification:
      - kind: automated_ui
        ref: "e2e/sink.spec.ts-snapshots/disconnect-dialog-destructive-{light,dark}-chromium-darwin.png (run three times, stable)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The destructive confirm passes axe color-contrast in the open dialog, light and dark"
    requirement: SET-02
    verification:
      - kind: automated_ui
        ref: "e2e/sink.spec.ts#sink: light|dark reduced motion with the sheet and dialog open"
        status: pass
    human_judgment: false
  - id: D4
    description: "Generated src/components/ui/alert-dialog.tsx is byte-identical to HEAD; SET-04 lint and unit tests pass"
    verification:
      - kind: other
        ref: "git diff c312f60 HEAD -- src/components/ui/alert-dialog.tsx (empty); pnpm check (351 unit tests passed)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Full phase gate pnpm check && pnpm verify:build && pnpm e2e exits 0"
    verification:
      - kind: other
        ref: "pnpm check and pnpm verify:build pass; pnpm e2e: 63 passed, 1 skipped, 1 failed (e2e/sync-perf.spec.ts p95 frame time, fails identically on the unchanged baseline, see Deferred Issues)"
        status: fail
    human_judgment: false
  - id: D6
    description: "Real-Chrome re-run of UAT test 10: load .output/chrome-mv3, connect Reddit, open Disconnect Reddit, tick the delete box; both buttons sit side by side inside the dialog with the footer band flush with its rounded edges"
    requirement: SET-02
    verification:
      - kind: manual
        ref: "UAT test 10 re-run, end-of-phase"
        status: pending
    human_judgment: true
---

# Phase 2 Plan 14: Disconnect dialog overflow (G-02-10) Summary

**Disconnect dialog widened to max-w-lg in the wrapper with a wrapping footer, a solid AA-contrast destructive confirm, and a geometry test plus two baselines that guard the overflow.**

## Performance

- **Tasks:** 2 of 2
- **Commits:** 3 (RED test, GREEN fix, baselines and UI-SPEC)

## What was built

- `src/components/disconnect-dialog.tsx`: `AlertDialogContent` gets `data-[size=default]:sm:max-w-lg` (replaces the generated `...sm:max-w-sm` through `cn`), `AlertDialogFooter` gets `sm:flex-wrap`, and the destructive confirm gets a solid token fill. `src/components/ui/alert-dialog.tsx` is untouched. No arbitrary values; copy and behaviour unchanged.
- `e2e/sink.spec.ts`: `expectInsideDialog` helper and the test `disconnect dialog keeps its footer and buttons inside the box` over widths 1280, 640 and 520, both launchers, unticked and ticked, light and dark. Same-row assertion from sm up. Element screenshot of the ticked dialog at 1280px.
- Two new baselines, viewed by eye: title, description, ticked checkbox, helper line, a full-width footer band flush with the rounded box, `Keep Reddit connected` and the red `Disconnect Reddit and delete items` side by side inside it.
- `02-UI-SPEC.md`: width exception appended to the Exceptions paragraph, long-text coverage row updated, destructive fill noted. No copy-table entries changed.

## TDD evidence (RED before GREEN)

RED commit `e3faba9`, run against the unchanged component (`pnpm build:e2e && pnpm exec playwright test e2e/sink.spec.ts -g "disconnect dialog keeps"`), light and dark both failed in the ticked state at 1280px:

```
Error: footer right edge
expect(received).toBeLessThanOrEqual(expected)
Expected: <= 832.5
Received:    927.5625
```

GREEN commit `21a348d`: the same test passes at 1280, 640 and 520px in both schemes. The max-w-lg width was sufficient, so the max-w-xl fallback was not used. Button widths were not re-measured; the planning measurements (177.5px and 258.1px) are confirmed indirectly by the passing same-row assertion at 640px.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Destructive confirm failed AA contrast once fully visible**
- **Found during:** Task 1 (GREEN), existing test `reduced motion with the sheet and dialog open`
- **Issue:** After the dialog was widened, axe reported `color-contrast` on the destructive confirm: `#dc2626` on `#f7e5e5` is 3.97:1 (needs 4.5:1), 14px normal weight. Dark failed too. The overflow had been masking this latent defect in the generated tinted `destructive` button variant. It passes on the unchanged baseline only because the button was clipped.
- **Fix:** In the wrapper only, the destructive confirm gets `bg-destructive text-primary-foreground hover:bg-destructive/90 dark:bg-destructive dark:hover:bg-destructive/90` (tokens, no arbitrary values). `#ffffff` on `#dc2626` is about 4.8:1 light; `#0a0a0a` on `#ff6467` is above 6:1 dark. The generated `button.tsx` is untouched. This changes the destructive button from a tinted to a solid red fill, a visual change the plan did not call for; noted in UI-SPEC.
- **Files modified:** src/components/disconnect-dialog.tsx, 02-UI-SPEC.md
- **Commit:** 21a348d

## Deferred Issues

**`e2e/sync-perf.spec.ts` p95 frame time (pre-existing, out of scope).** `1,000-item import then scroll` fails at `expect(p95).toBeLessThan(20)` with `33.4`. I confirmed it fails identically (33.4) with the original `disconnect-dialog.tsx` restored and rebuilt, so it is unrelated to this plan; the test never opens the dialog. It reads like a frame-quantisation or hardware-bound threshold on this machine (33.3ms is two 60Hz frames). Because of it, `pnpm e2e` exits non-zero here, so the plan's "gate exits 0" criterion is not met by this plan's own changes. Logged in `deferred-items.md`.

## Known Stubs

None.

## Threat Flags

None. T-02-32 mitigated by the geometry test and baselines; T-02-33 satisfied (baselines show only synthetic count 412).

## Pending human verification

Task 2 human-check, end-of-phase: load `.output/chrome-mv3`, connect Reddit, open Disconnect Reddit, tick "Also delete Reddit's N items from Diggit". Expect both buttons side by side inside the dialog with the footer band flush with the rounded edges (re-run of UAT test 10).

## Self-Check: PASSED

- e2e/sink.spec.ts-snapshots/disconnect-dialog-destructive-light-chromium-darwin.png and ...-dark-... exist
- Commits e3faba9, 21a348d, 3cfe57a are ancestors of HEAD
- alert-dialog.tsx and the four `sink-*` baselines unchanged
