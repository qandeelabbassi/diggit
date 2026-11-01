---
phase: 02-reddit-sync-end-to-end
plan: 11
subsystem: sync
tags: [disconnect, alert-dialog, permissions, dexie, e2e]
requires: [02-09, 02-10]
provides: [sync.disconnect, disconnectPlatform, markDisconnected, handleAccessRemoved, DisconnectDialog]
affects: [src/components/platforms-sheet.tsx]
key-files:
  created:
    - src/components/disconnect-dialog.tsx
    - e2e/disconnect.spec.ts
    - tests/sync-disconnect.test.ts
  modified:
    - src/messaging/protocol.ts
    - src/entrypoints/background.ts
    - src/sync/runtime.ts
    - src/sync/store.ts
    - src/components/platform-row.tsx
    - src/components/platforms-sheet.tsx
    - tests/sync-store.test.ts
key-decisions:
  - "disconnectPlatform is one rw transaction over items, syncState and meta; the delete is scoped to [platform, 0] so demo and other platforms never change"
  - "commitPage reads syncState.connected inside its own transaction and writes nothing (no items, no seq bump) unless the platform is connected; a missing row counts as not connected"
  - "permissions.onRemoved handler ignores a stale event when the access has been granted again (permissions.contains), and is a no-op when the row is already disconnected"
  - "Per-platform AbortController sets in runtime; disconnect aborts every running slice, which the engine already treats as a normal end"
requirements-completed: [SET-02, CONN-01]
status: complete
commits: 4
plan_head_before: 1c606740f12426448adb5a5e47fdc0e4e93353ed
plan_head_after: 27fcbd803303da3aded8ead363a68e11aa7a5284
actuals:
  tasks: 2
  commits: 4
duration: 25 min
completed: 2026-11-01
---

# Phase 2 Plan 11: Disconnect Reddit Summary

Disconnect Reddit from its row with an AlertDialog whose optional, unticked-by-default checkbox deletes only Reddit's real items in one Dexie transaction, aborts any running slice, gives back the optional host permission, and survives races, repeats and external site-access revokes.

## What was built
- `sync.disconnect { platform, deleteData } -> { deleted }` with the sender-id check; `runtime.disconnect` aborts the running slice, runs `disconnectPlatform`, then `permissions.remove` (skipped in e2e builds, where localhost is a required permission; `false` or rejection tolerated).
- `store.disconnectPlatform`: one rw transaction clears job, lease, back-off, error markers and account name; with `deleteData` it deletes `[platform, 0]`, forgets import history and bumps `meta.seq`. A second delete removes 0 and does not throw.
- `commitPage` re-reads `connected` inside its transaction, so a page already in flight when the user disconnects writes nothing.
- `store.markDisconnected` / `runtime.handleAccessRemoved`: `permissions.onRemoved` (registered synchronously in the service worker) marks Reddit disconnected and keeps items, idempotent with our own remove.
- `DisconnectDialog` (UI-SPEC copy verbatim): `Keep Reddit connected` has initial focus, checkbox omitted at 0 items, helper in an `aria-live="polite"` Meta line while ticked, `The current sync will stop.` when syncing, confirm switches to the destructive `Disconnect Reddit and delete items` only while ticked, both buttons disabled while running, success toasts and the failure toast `Couldn't finish disconnecting Reddit. Try again.`. Wired from the row's ghost `Disconnect Reddit` button through `PlatformsSheet`.
- Non-production hook `demoCount` for e2e; e2e failpoint `disconnect` makes the handler throw before anything changes.

## Tracer verification
Task 1 (tracer) verified end to end before expansion: `pnpm check`, `pnpm build:e2e` and `playwright test e2e/disconnect.spec.ts` (delete and keep cases) passed.

## TDD (Task 2)
- RED (`7b0c3a0`): `tests/sync-store.test.ts` and `tests/sync-disconnect.test.ts` run: 7 failed, of which 2 `commitPage` tests failed on their planned assertions (`expected 3 to be 0`) and 5 failed with `TypeError: ... is not a function` for the not-yet-existing `markDisconnected` / `handleAccessRemoved`. Semantic assessment: the named targets executed and failed because the feature is absent, not through syntax, import or fixture faults; the TypeError form is the missing-function shape of RED, not an assertion mismatch. The `disconnectPlatform` idempotency and `permissions.remove` tolerance tests already passed (they characterise Task 1 behaviour), as expected.
- GREEN (`abddb10`): all 328 unit tests pass.
- REFACTOR: none.

## Verification
- `pnpm check`: lint, typecheck, 328 unit tests pass (20 files).
- `pnpm build:e2e` then `playwright test e2e/disconnect.spec.ts`: 4 passed (delete keeps demo and removes search hits; keep leaves items searchable, row `Not connected`, reconnect gives 250 with no duplicates; mid-import disconnect leaves no error row, job, lease or growing count over 3 s; failed disconnect shows the toast and keeps the row).
- `playwright test e2e/platforms.spec.ts e2e/sync.spec.ts e2e/sync-resume.spec.ts e2e/sync-errors.spec.ts`: 16 passed, 1 skipped (pre-existing).
- `pnpm build` and `node scripts/assert-build.mjs` pass (no test hooks in the production bundle; no new permissions).

## Deviations from Plan
**1. [Rule 3 - blocking] `src/components/platforms-sheet.tsx` also modified.** The dialog needs a host that knows the Reddit count and syncing flag; `PlatformRow` stays presentational, so the sheet owns the open state and renders `DisconnectDialog`. Not in the plan's `files_modified`, not owned by sibling plan 02-12.

**2. [Rule 1 - bug avoided] Existing store tests seed a connected row.** Because `commitPage` now writes only for a connected platform, `tests/sync-store.test.ts` `beforeEach` seeds `connected: true` (the engine tests already did). Behaviour of all prior tests is unchanged.

**3. Extra test file.** `tests/sync-disconnect.test.ts` covers `runtime.disconnect` (permissions.remove true/false/reject, unknown platform) and `handleAccessRemoved`; the plan only named `tests/sync-store.test.ts`.

**4. Mid-import e2e pacing is 1500 ms, not 500 ms,** so the slice is provably still running when the dialog opens.

**Total deviations:** 4 (1 blocking-fix, 1 test-seed, 2 additive). **Impact:** none on scope or behaviour.

## Known Stubs
None.

## Threat Flags
None beyond the plan's threat model. T-02-27 (delete scoped to `[platform, 0]`, only with the ticked dialog, sender-id check), T-02-28 (abort plus connected re-read in `commitPage`) and T-02-29 (`permissions.remove`, `onRemoved`) are all mitigated and covered by tests.

## Self-Check: PASSED
- Created files present: `src/components/disconnect-dialog.tsx`, `e2e/disconnect.spec.ts`, `tests/sync-disconnect.test.ts`.
- Commits `25aafed`, `7b0c3a0`, `abddb10`, `27fcbd8` are ancestors of HEAD; measured count 4.
- All task acceptance criteria re-run and passing.
