---
phase: 04-youtube-x-and-linkedin
plan: 02
subsystem: ui
tags: [platforms-sheet, disconnect-dialog, header-attention, result-row, playwright, shadcn]
requires:
  - phase: 04-youtube-x-and-linkedin
    provides: PlatformInfo descriptors, PLATFORM_COPY, paused status kind, importingCopy, LIST_LABELS (04-01)
provides:
  - Per-platform Platforms sheet row container (own useSyncStatus, descriptor-driven handlers)
  - Generic Sync all (skips autoSync false, resumes paused, per-platform skip notes)
  - Platform-generic DisconnectDialog, SyncIndicator (attention labels) and attentionText
  - App.tsx attention and importing wording aggregated across every platform
  - ResultRow hides media for every real item; YouTube lists/duration context and approximate-date tooltip
affects: [04-03, 04-04, 04-05, 04-06, 04-07, 04-08, 04-09, 04-10, 04-11, 04-12]
tech-stack:
  added: []
  patterns:
    - "Sheet body mounts only while the sheet is open; each row is a container reading its own live query, one aggregate hook for cross-platform decisions"
    - "All row, dialog and header wording is a PLATFORM_COPY / status.ts lookup; components hold no platform literals"
key-files:
  created:
    - e2e/real-rows.spec.ts
  modified:
    - src/components/platforms-sheet.tsx
    - src/components/platform-row.tsx
    - src/components/disconnect-dialog.tsx
    - src/components/sync-indicator.tsx
    - src/components/result-row.tsx
    - src/entrypoints/app/App.tsx
    - src/entrypoints/kitchen-sink/KitchenSink.tsx
    - src/hooks/use-sync-status.ts
    - src/sync/status.ts
    - src/lib/dates.ts
    - e2e/platforms.spec.ts
key-decisions:
  - "The Platforms sheet body is its own component inside SheetContent, so the live queries and the minute timer exist only while the sheet is open and closing it unmounts the rows (declined note and armed login-refocus sync clear with them)"
  - "Cross-platform decisions (Sync all, header attention, importing names) read one useAllDerivedStatus live query; a single row still reads useSyncStatus(info.id)"
  - "ALERT_KINDS in status.ts is derived from a Record<ErrorKind, true>, so a new error kind cannot be left without the alert icon"
  - "A real YouTube row derives its context from lists and media.duration at render and ignores item.context; demo YouTube rows keep their stored channel context"
  - "An empty author renders no author span (and no 'u/' prefix for Reddit), so X and LinkedIn rows without an author have no stray gap"
requirements-completed: [SYNC-04, SYNC-08]
duration: 35min
completed: 2026-11-12
status: complete
commits: 3
plan_head_before: 0cd5fecb9d55cb15f9448373c058b98c7ca4e14a
plan_head_after: cd722004f1563fa13fa6efa9ee5f5a9b3c6c5430
actuals:
  tokens: 36000
  tasks: 3
  commits: 3
---

# Phase 4 Plan 02: Platform-generic UI and thumbnail guard Summary

The Platforms sheet, disconnect dialog, header indicator and result rows are now descriptor-driven: each row reads its own platform's state and shows `Paused after repeated errors` with a `Try again for {L}` button, header attention names one platform or counts several, and no real item from any platform can render or request a remote thumbnail. Reddit output is unchanged.

## What was built

- **Task 1 (tracer) - paused row end to end.** `PlatformsSheet` now renders one `PlatformRowContainer` per `PLATFORMS` entry. Each container calls `useSyncStatus(info.id)`, derives status with `platform: info.id`, and every handler uses the row's descriptor and copy: Connect requests `info.permissionOrigin` as its first async call (the `permissionOverride` test seam and gesture comment are kept), Log in opens `info.loginUrl` and arms one `sync.run` for that platform on the next tab focus, Sync now and Try again send `sync.run` for that platform, Check for updates names the platform, and the connect toast and `connectFailureMessage(kind, info.id)` come from `PLATFORM_COPY`. `Sync all` is enabled when a connected `autoSync` platform is neither syncing nor backing off (a paused one counts as runnable), reads `Syncing…` when every eligible platform syncs, and shows `Connect a platform to sync it.` when nothing is connected or the platform's `syncAllNote` for a connected opt-in platform. New hook `useAllDerivedStatus` returns every platform's row, count and status in one live query. e2e: three automatic failures (`logout(1)` plus two non-user `runSync` calls) reach the pause, the row shows `Try again for Reddit`, the header says `Reddit needs attention`, and after the fake recovers one click resumes the import to `Synced just now · 250 items`.
- **Task 2 - generic wording, dialog, header.** `PlatformRow` takes login, disconnect and connect-aria names from the status copy, labels `Sync now for {info.label}` / `Try again for {L}` / `Try syncing again for {L}`, renders `windowNote` as an extra Meta line, and derives its alert kinds from `ALERT_KINDS` in `status.ts` (paused included). `DisconnectDialog` takes a `platform` prop; title, description (with the while-syncing addition), delete label, helper, dismiss, confirms and the three toasts come from `PLATFORM_COPY` (LinkedIn later reads `Turn off LinkedIn?`). `SyncIndicator` takes `attentionLabels`; `attentionText` produces `{L} needs attention` or `{n} platforms need attention` for the indicator, the header tooltip and the button's accessible name. `App.tsx` aggregates attention and syncing across all platforms and builds the first-import name list (connected, syncing, `firstImportDone` false, no `partialImport`) for `importingCopy`, so a permanently partial YouTube row never makes the page claim it is importing; Reddit-only output is byte-identical. Kitchen-sink call sites use the new props only.
- **Task 3 - thumbnails and rows.** `ResultRow` uses `item.isDemo === 0 ? undefined : item.media`, so demo items keep local SVG thumbnails and no real item renders an `img`. A real YouTube row derives `Watch Later · Liked · 12:34` from `lists` and `media.duration` at render (nothing indexed or stored). A YouTube `posted` date keeps `Posted {when}` and its tooltip, also set as `aria-description`, reads `About March 4, 2026`; `saved` dates keep the exact-time tooltip. An empty author renders nothing. `e2e/real-rows.spec.ts` has the `i.ytimg.com` guard, the demo-thumbnail case, and one clean-row case per platform (complete plus all-optional-fields-missing rows: 128px, no `undefined`/`null`, badge, permalink href).

## Verification

- `pnpm lint`, `pnpm typecheck` clean. Playwright (headless): `platforms`, `sync-errors`, `disconnect`, `sync`, `results`, `reddit-rows`, `real-rows` all pass (the Task 2 and Task 3 runs together cover the plan's verification set). `e2e/disconnect.spec.ts` is unmodified (`git diff --numstat 2d16c62` prints nothing).
- All acceptance greps hold: `useSyncStatus(info.id)` 1, `useSyncStatus('reddit')` 0, `REDDIT_LOGIN_URL` 0 in the sheet; `'Reddit needs attention'` 0, `useDerivedStatus('reddit')` 0, `platform: 'reddit'` 0 in the dialog, `for Reddit` 0 in the row, Reddit importing literals 0 and `importingCopy` 2 in App; `isReddit && item.isDemo === 0` 0, `About ` 1 in the result row, `i.ytimg.com` 3 in the spec.
- Environment: this worktree had no `node_modules`; `pnpm install --frozen-lockfile --offline` restored them from the existing lockfile and the gitignored `public/models` and `public/ort` were copied from the main checkout to allow the e2e build. No packages were added.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] `useDerivedStatus(platform)` ignored its argument**
- **Found during:** Task 1
- **Issue:** the hook called `deriveStatus` without `platform`, so any non-Reddit caller would have been derived with Reddit's copy.
- **Fix:** passes `platform` through.
- **Files modified:** src/hooks/use-sync-status.ts
- **Commit:** 30611e4

**2. [Rule 1 - Bug] `PlatformRow` derived status without its platform**
- **Found during:** Task 2
- **Issue:** `deriveStatus(row, {...})` in the row defaulted to Reddit, so an X or YouTube row would show Reddit sentences.
- **Fix:** passes `platform: info.id`.
- **Files modified:** src/components/platform-row.tsx
- **Commit:** c2fd31b

**3. [Rule 2 - Missing critical] Empty author rendered a stray element and a bare `u/`**
- **Found during:** Task 3
- **Issue:** X and LinkedIn rows without an author (required by the missing-fields cases) rendered an empty span, and a Reddit empty author rendered `u/`.
- **Fix:** an empty author renders nothing.
- **Files modified:** src/components/result-row.tsx
- **Commit:** cd72200

### Interpretation choices (not rule deviations)

- The `open` prop planned for the row container was dropped: `SheetContent` unmounts when closed, so the rows' own cleanup effect clears the declined note and login-refocus listener.
- The Reddit-only first-import-finished toast in `App.tsx` was left as is (plan scope); it now reads Reddit's row from the aggregate hook.
- The UI-SPEC `Lists:` Meta line and the importing e2e assertion for X are not in this plan's tasks and are not built here (no connector can import X yet).

## Known Stubs

None.

## Threat Flags

None. T-04-04 is mitigated (`isDemo === 0` hides media for every platform; the e2e records no `i.ytimg.com` request and no non-local HTTP request), T-04-05 holds (Connect requests the descriptor's `permissionOrigin` as the first async call; the runtime still re-checks `permissions.contains`). No packages installed.

## Issues Encountered

- `tests/search-bench.test.ts` and `tests/lint-rule.test.ts` are timing-sensitive and fail intermittently when the full vitest suite runs under load (first full run passed; later full runs failed these two only); both pass when run alone. Same flakes as noted in 04-01.
- `e2e/sink.spec.ts` "meaning search rows, status lines and tooltips" (light and dark) fails on a 163-pixel diff in the semantic tooltip, where the model name text differs from the baseline. It is outside this plan's files (the other 12 sink cases, including the header and platform-row baselines, pass unchanged) and was not touched.

## Self-Check: PASSED

- Files: e2e/real-rows.spec.ts, src/components/platforms-sheet.tsx, platform-row.tsx, disconnect-dialog.tsx, sync-indicator.tsx, result-row.tsx, src/hooks/use-sync-status.ts present.
- Commits 30611e4, c2fd31b, cd72200 are ancestors of HEAD.
