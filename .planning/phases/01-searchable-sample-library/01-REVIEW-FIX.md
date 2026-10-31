---
phase: 01-searchable-sample-library
fixed_at: 2026-11-01T03:15:00Z
review_path: .planning/phases/01-searchable-sample-library/01-REVIEW.md
iteration: 1
findings_in_scope: 5
fixed: 5
skipped: 0
status: all_fixed
---

# Phase 1: Code Review Fix Report

**Fixed at:** 2026-11-01
**Source review:** .planning/phases/01-searchable-sample-library/01-REVIEW.md
**Iteration:** 1

**Summary:**
- Findings in scope: 5 (CR-01, WR-01..WR-04; Info excluded)
- Fixed: 5
- Skipped: 0

**Verification:** `pnpm check` (lint, typecheck, vitest: 10 files, 85 tests) passed in the main checkout. Edits and commits were made directly on `main` (as instructed by the caller), not in an isolated worktree. Playwright E2E specs were not run.

## Fixed Issues

### CR-01: A single failed `reconcile()` permanently wedges search and surfaces no error

**Files modified:** `src/search/search.worker.ts`, `src/entrypoints/offscreen/main.ts`, `src/messaging/protocol.ts`, `src/hooks/use-search.ts`
**Commit:** 06b415f
**Status:** fixed: requires human verification (error-handling logic, not covered by unit tests)
**Applied fix:** The reconcile chain now swallows failures for later runs while callers still see them. Boot, live-query and change-triggered reconcile failures post `{kind:'failed'}`. The live-query subscription is created even after a failed boot, and a later success flips the worker to ready. The offscreen bridge rejects boot waiters on failure and rejects all pending calls on `worker.onerror`/`onmessageerror`. `call()` has a 10 s timeout. `search.status` now returns a `failed` flag, and `useSearch` maps "behind and failed" to the error view (this goes beyond the review's suggested fix, because queries are never issued while the index is behind).

### WR-01: Index reconciliation compares ids only, so changed content under an existing id is never re-indexed

**Files modified:** `src/search/search.worker.ts`, `tests/engine.test.ts`
**Commit:** c90cc8f
**Status:** fixed: requires human verification (logic change)
**Applied fix:** `indexed` is now an `id -> sortDate` map. Reconcile reads ids and sortDates in one read transaction, removes ids that disappeared or whose sortDate changed, then re-adds them as fresh. Added an engine test for remove-then-add under the same id. Limitation: a content change under an unchanged id and sortDate is still not detected.

### WR-02: `useSearch` never clears its `failed` flag or stale response when the query is emptied

**Files modified:** `src/hooks/use-search.ts`
**Commit:** b6a9333
**Status:** fixed: requires human verification (state logic)
**Applied fix:** When the trimmed query changes, `failed` is reset, and the response is dropped when the field is emptied. This uses the adjust-state-during-render pattern because the `react-hooks/set-state-in-effect` lint rule rejects setState in an effect. Status derivation now checks the empty query first, so an old error cannot show in browse mode.

### WR-03: Per-row component state leaks between items because virtual rows are keyed by index

**Files modified:** `src/components/result-row.tsx`
**Commit:** 32656b8
**Applied fix:** `MediaSlot` is keyed by `item.id`, so its `failed` state resets when a different item reuses the same virtual row.

### WR-04: Relative dates render "1 weeks ago", and rounding mislabels recent items

**Files modified:** `src/lib/dates.ts`, `tests/dates.test.ts`
**Commit:** 49add28
**Status:** fixed: requires human verification (boundary logic)
**Applied fix:** Elapsed days use `Math.floor`. Weeks are pluralised correctly ("1 week ago"). The test now asserts "1 week ago" for 7 and 10 days, and a new test covers the whole-day boundaries (13 h is today, 36 h is yesterday, 49 h is 2 days ago).

---

_Fixed: 2026-11-01_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
