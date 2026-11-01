---
phase: 02-reddit-sync-end-to-end
fixed_at: 2026-11-01T00:00:00Z
review_path: .planning/phases/02-reddit-sync-end-to-end/02-REVIEW.md
iteration: 1
findings_in_scope: 3
fixed: 3
skipped: 0
status: all_fixed
---

# Phase 2: Code Review Fix Report

**Fixed at:** 2026-11-01T00:00:00Z
**Source review:** .planning/phases/02-reddit-sync-end-to-end/02-REVIEW.md
**Iteration:** 1

**Summary:**
- Findings in scope: 3
- Fixed: 3
- Skipped: 0

## Fixed Issues

### WR-01: Hover state of the solid destructive confirm drops below the 4.5:1 floor

**Files modified:** `src/components/disconnect-dialog.tsx`
**Commit:** 7dce1f7
**Applied fix:** `DESTRUCTIVE_CONFIRM` no longer lightens the fill on hover (`hover:bg-destructive`, `dark:hover:bg-destructive`, replacing the `/90` blends), so white-on-`#dc2626` stays at 4.8:1 at rest and on hover. Hover is signalled with `hover:ring-3 hover:ring-destructive/30` (tokens only). The doc comment now states that contrast holds at rest and on hover.

### WR-02: One-row assertion at 640 px is font-metric dependent

**Files modified:** `e2e/sink.spec.ts`
**Commit:** 60f5571
**Applied fix:** The one-row assertion now runs only at 1280 px (`oneRowAt(width) => width === 1280`). Containment (footer and buttons inside the dialog on all four edges, no horizontal scroll) is still asserted at 1280, 640 and 520, so the G-02-10 fix stays proven at every width. Updated the `expectInsideDialog` doc comment to match.

### WR-03: Geometry test did not wait for animations to settle

**Files modified:** `e2e/sink.spec.ts`
**Commit:** adcb671
**Applied fix:** The test's `settle()` now waits two animation frames and then `document.getAnimations().length === 0` (via `page.waitForFunction`) before any box is measured.

## Verification

Run in the main checkout (`workflow.use_worktrees` not used; edits and commits were made directly on `main`, as the orchestrator instructed).

- `pnpm check`: lint, typecheck and vitest passed (22 files, 351 tests).
- `pnpm build:e2e && pnpm exec playwright test e2e/sink.spec.ts`: 10 of 10 passed. No baselines were regenerated. The two `disconnect-dialog-destructive-*.png` and four `sink-*.png` baselines are unchanged, since the fix only alters hover styling.

Note: WR-01 and the hover ring are not exercised by any automated test (axe and the screenshots do not hover). The change is a styling edit, not a logic change.

---

_Fixed: 2026-11-01T00:00:00Z_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
