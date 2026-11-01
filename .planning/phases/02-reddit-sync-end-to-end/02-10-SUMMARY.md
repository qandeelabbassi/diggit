---
phase: 02-reddit-sync-end-to-end
plan: 10
subsystem: ui
tags: [platforms-sheet, connect, sync-status, shadcn, e2e]
requires: [02-04, 02-08]
provides: [PlatformsButton, PlatformsSheet, PlatformRow, SyncIndicator, useSyncStatus, permissionOverride]
affects: [src/entrypoints/app/App.tsx]
key-files:
  created:
    - src/hooks/use-sync-status.ts
    - src/components/platforms-button.tsx
    - src/components/platforms-sheet.tsx
    - src/components/platform-row.tsx
    - src/components/sync-indicator.tsx
    - e2e/platforms.spec.ts
  modified:
    - src/sync/registry.ts
    - src/lib/test-hooks.ts
    - src/entrypoints/app/App.tsx
    - scripts/assert-build.mjs
decisions:
  - "Permission seam: permissionOverride() in test-hooks resolves the Connect request granted in --mode e2e builds and declined after diggitPageHooks.denyPermission(); null in production, where browser.permissions.request is the first async call in the click handler"
requirements: [CONN-01, SYNC-02, SYNC-03]
status: complete
commits: 2
plan_head_before: 786e5eb9f11c7a81738b3b29a16e2a98f94d28a5
plan_head_after: e5b4845
actuals:
  tasks: 3
  commits: 2
---

# Phase 2 Plan 10: Platforms sheet and sync status Summary

Platforms sheet with Connect Reddit (site access requested inside the click), the `u/{account}` line, Sync now / Sync all, every deriveStatus state, a header indicator with attention icon and a one-time import-finished toast.

## What was built
- `useSyncStatus` (live Dexie row + `[platform+isDemo]` count), `useNow`, `useDerivedStatus`.
- `PlatformRow` renders only `deriveStatus` wording; Coming-soon badge rows for X, YouTube, LinkedIn.
- `PlatformsSheet`: Connect, Sync now, Sync all (with `Connect a platform to sync it.`), Log in to Reddit (new tab plus one sync on refocus), Check for updates (5 s lock, two toasts), declined copy that clears on close.
- `SyncIndicator` (`Syncing…` > attention text > nothing, 500 ms throttle), `PlatformsButton` with `TriangleAlert` when attention, header `busy` ORs in syncing, finish toast fires once on `firstImportDone` false to true.
- Permission seam (plan-checker warning): `permissionOverride()` returns true in e2e builds, false after `denyPermission`, null in production. `scripts/assert-build.mjs` now also rejects `denyPermission`; `pnpm verify:build` passes.

## Verification
`pnpm check` (lint, typecheck, 269 unit tests) passes; `pnpm verify:build` passes; `playwright test e2e/platforms.spec.ts e2e/sync.spec.ts`: 8 passed (connect reaching `Synced just now · 250 items` with `u/diggit_tester`, declined, nothing connected, logged out, schema change with update toast, rate limit, header syncing/idle/attention, finish toast once).

## Deviations from Plan
- **[Rule 3 - extra file]** `scripts/assert-build.mjs` edited to add `denyPermission` to the production hook-string ban (needed to prove the new seam does not ship).
- **Task commits**: Tasks 1-3 touch the same files and were implemented together; committed as two commits (seam + hook, then UI + e2e) rather than one per task.
- **Disconnect**: `disconnect` actions from `deriveStatus` are not rendered (the disconnect dialog belongs to a later plan, not in this plan's files).
- Task 2/3 `files_modified` entries `src/components/header.tsx` was not changed (App passes children and `busy` as before).

## Known Stubs
None.

## Threat Flags
None. Host access is requested only inside the Connect click handler for `https://www.reddit.com/*`; the SW still re-checks `permissions.contains`.

## Self-Check: PASSED
