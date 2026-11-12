---
phase: 04-youtube-x-and-linkedin
plan: 07
subsystem: sync
tags: [x, capture-session, runtime, manifest, assert-build, playwright, vitest]
requires:
  - phase: 04-youtube-x-and-linkedin
    provides: capture session, x hook, capture lock, closeCaptureSession (04-04); X connector and xAccountExtract (04-05); platform-generic runtime seams and the YouTube factory (04-06)
provides:
  - connectorFactories.x with capture-tier selection (chooseCaptureMode) and the capture lock (takeCaptureLock, CaptureLockBusy), both exported for the LinkedIn factory in 04-09
  - FactoryContext (userInitiated, budgetMs) passed to every connector factory
  - PLATFORMS x available true with its bookmarks path; x.com as an optional host permission
  - assert-build gates: no twitter.com host pattern in any manifest host field, no X transaction-id header name, no hard-coded Bookmarks query id
  - fake X server controls (setLayout, addNewOnTop, rateLimit) and e2e/x.spec.ts (11 cases), tests/capture-lock-runtime.test.ts (10 cases)
affects: [04-09, 04-10, 04-11]
tech-stack:
  added: []
  patterns:
    - "A factory receives who started the run; the capture tier follows from that, never from import progress"
    - "Lock contention is a thrown sentinel (CaptureLockBusy) that the runtime turns into a quiet 'leased' end: no lease, slice, error, status change or strike"
key-files:
  created:
    - e2e/x.spec.ts
    - tests/capture-lock-runtime.test.ts
  modified:
    - src/sync/runtime.ts
    - src/sync/registry.ts
    - src/sync/capture-session.ts
    - src/entrypoints/background.ts
    - e2e/fake-x-server.ts
    - e2e/platforms.spec.ts
    - e2e/sink.spec.ts
    - e2e/sink.spec.ts-snapshots/sink-{light,dark,narrow-light,narrow-dark}-chromium-darwin.png
    - wxt.config.ts
    - scripts/assert-build.mjs
key-decisions:
  - "Capture tier (04-UI-SPEC open item 4, plan revision 4): visible-window only when a person started the run (Connect, Sync now, Try again, Sync all) or when it re-attaches to a stored visible-window session whose tab is still open; every other automatic run is first-response in an inactive tab. Reason: the visible window is for when the user is present, so Diggit never opens one by itself and no deep walk runs unattended (T-04-31). This replaces the earlier rule that also opened a window while no backfill had completed"
  - "Capture lock contention: an automatic run is skipped (runPlatform returns 'leased', nothing written); a user-started run polls every 2 s up to the slice budget, and a Connect that never gets the lock returns ok:false without an error row"
  - "X pacing, budget and cadence come from the descriptor (5-10 s jitter, 120 s budget, 30 min alarm); the capture stall wait (30 s visible window, 20 s first-response) has a non-production override e2e.captureStallMs"
patterns-established:
  - "Non-production override key per tunable (e2e.pacingMs, e2e.captureStallMs) read from storage.local, ignored in production builds"
requirements-completed: [CONN-02, SYNC-08]
duration: 75min
completed: 2026-11-13
status: complete
commits: 3
plan_head_before: 5b4f2b5f1532e7f7bf9eea8a74b2b72f0a8d2702
plan_head_after: d0594f0cb6fbf18c98c4661f433d47484a8ba7dd
actuals:
  tokens: 31000
  tasks: 3
  commits: 3
---

# Phase 4 Plan 07: X wired into the runtime Summary

X is a live platform: Connect X opens an unfocused Diggit window and walks the bookmarks through the page's own responses, automatic syncs read one response in an inactive tab and never open a window, and the manifest asks only for x.com.

## What was built

- **Task 1 (tracer).** `connectorFactories.x` builds `createCaptureSession` (hook `capture/x-hook.js`, script id `diggit-capture-x`, `matches` without a port, login and checkpoint URL patterns, `xAccountExtract`, `abortSlice: () => abortRunning('x')`) and `createXConnector`; its `dispose` disposes the session and releases the lock. Registry: X `available: true`, path `/i/bookmarks`. The fake X server gained `setLayout` (pages, empty-page tail), `addNewOnTop` and `rateLimit`. Tracer: connect X, wait for synced, search a tweet phrase and find it. Verified end to end before expansion.
- **Task 2.** `FactoryContext` carries `userInitiated` and the slice budget to every factory. `chooseCaptureMode` and `takeCaptureLock` implement the tier and lock rules above; `disconnect` calls `closeCaptureSession` after aborting the slice and before the row is wiped. `tests/capture-lock-runtime.test.ts` covers "lock contention consumes no strike", "automatic run never opens a window", the user-started wait, and the four mode cases. `e2e/x.spec.ts` covers the full 60-item walk, the one-request automatic run with 3 new tweets, logged out, 429, the update-needed state, the three-strike pause, the closed window, the importing text and the disconnect.
- **Task 3.** `https://x.com/*` in `optional_host_permissions` (and in the spike build's host list); no twitter.com host in any mode. `assert-build.mjs` fails on any twitter.com host pattern in `host_permissions`, `optional_host_permissions`, `content_scripts` or `web_accessible_resources` (the check runs before the exact-list comparison so the message names the pattern), and on the X transaction-id header name or a `/graphql/<id>/Bookmarks` literal in any built script (the header needle is built by concatenation). `platform-row.tsx` needed no change: the window note, first-import note and automatic-sync note were already driven by 04-01/04-02 status copy. `e2e/platforms.spec.ts` asserts the X Not connected fine print, the toast "X connected. Importing your bookmarks." and the synced automatic-sync note; X "Coming soon" assertions in platforms and sink specs became live-row assertions.

## Planted-host run

With `https://twitter.com/*` temporarily added to `optional_host_permissions`, `pnpm verify:build` exited non-zero: `assert-build FAILED: manifest host pattern "https://twitter.com/*" names twitter.com; x.com is X's only host`. Restored; `pnpm verify:build` passes, and the guards `grep -rnE "x-client-transaction-id|/graphql/[A-Za-z0-9_-]+/Bookmarks" src public` and `grep -v '^\s*//' wxt.config.ts | grep -c twitter.com` both return 0.

## Verification

- `pnpm lint`, `pnpm typecheck` clean. `pnpm test`: 844 passed, 2 failed (`tests/lint-rule.test.ts`, `tests/search-bench.test.ts`, the known load flakes); both pass alone (24 passed). `tests/reddit-untouched.test.ts` passes with `DIGGIT_PHASE_BASE=5b4f2b5`.
- `pnpm build:e2e` then Playwright: `x`, `youtube`, `sync`, `platforms`, `disconnect`, `sync-errors`: 35 passed; `capture-session`: 7 passed (after the hook fix below); sink: the four full-page baselines refreshed and passing.
- Pre-existing, not caused by this plan (screenshots of meaning-search status blocks, unrelated to X rows): four `e2e/sink.spec.ts` cases ("meaning search states..." and "meaning search rows, status lines and tooltips", light and dark) fail on small pixel diffs (for example 557 px on `status-520-building-webgpu`). I did not re-run them at the base commit, so "pre-existing" is inferred from the diffs touching only non-X blocks.
- Image review: the four refreshed sink baselines grew by about 118 px in height each (15126 to 15244 at 1280 px), which is the X row changing from a Coming soon badge to a Connect row. The images are 15,000 px tall and were not inspected pixel by pixel.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A closed capture window was recorded as an error**
- **Found during:** Task 2 (closed-window e2e)
- **Issue:** `markLost` woke the waiting session call (`wake.abort()`) and awaited a Dexie write before calling `abortSlice`. The woken call threw at once, and the engine, whose signal was not yet aborted, recorded an `unknown` error ("Something went wrong while syncing X").
- **Fix:** `markLost` now calls `abortSlice` before waking the call. Comment explains the order.
- **Files modified:** src/sync/capture-session.ts (a 04-04 file, outside this plan's list). `tests/capture-session.test.ts` still passes (39).
- **Commit:** 432a535

**2. [Rule 3 - Blocking] 04-04's capture probe hooks collided with the live X runtime**
- **Found during:** Task 3 (full e2e run)
- **Issue:** `captureOpen` (seedJob) and `captureOrphan` seed a connected X row with an unfinished job. With X now `available`, the service worker's own resume pass picked that row up and started a real run, retiring the probe's session: 3 of 7 `capture-session.spec.ts` cases failed.
- **Fix:** both hooks also seed a one-hour back-off, which `resumePlatform` honors, so the resume pass leaves the row alone.
- **Files modified:** src/entrypoints/background.ts (non-production hook block only).
- **Commit:** d0594f0

**3. [Plan conflict, test adjusted] "Three no-bookmarks-request runs show Paused after repeated errors"**
- **Found during:** Task 2
- **Issue:** a no-bookmarks-request run is `schema_changed`; by 04-01's SYNC-05 rule the same format failure under the same extension version is one event, not a new strike, so three runs leave `consecutiveFailures` at 1 and the X row reads "Diggit needs an update for X" (the update state), never the pause sentence.
- **Fix:** the no-bookmarks e2e asserts the true behaviour (lastSyncedAt unchanged, `schema_changed`, update-needed sentence on the X row only). The three-strike pause is proven with a counted kind: three automatic runs after the session is logged out show "Paused after repeated errors" on the X row only. Store logic was not changed.

**4. [Rule 3 - Blocking] Factory signature and a stall override**
- `ConnectorFactory` gained an optional `FactoryContext` argument (existing zero-argument factories and test stubs still type-check), because the tier and lock rules need to know who started the run. `E2E_STALL_KEY` (non-production only) lets the e2e runs shorten the stall wait; production ignores it.

**Total deviations:** 4 (1 bug fix, 2 blocking fixes, 1 plan conflict resolved in the test). No Rule 4 triggers.

### Interpretation choices

- Connect reads the account in one session and the import then opens a second one (the connect step disposes its handle, as YouTube does). In a real browser that is one extra window flash at Connect; not optimised here.
- A user-started Sync now that cannot get the lock before the budget ends returns `leased` and arms the normal resume alarm; it records nothing.
- The plan's "logged-out mode" on the fake server is simply the absence of the `diggit_fake_x` cookie (the page redirects to `/i/flow/login`), which already existed.

## Auth Gates

None.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model. T-04-15 (no Diggit-originated request; `assertReadOnly` on every x.spec case, build gate on the header name and query id), T-04-16, T-04-26 (planted-host run), T-04-28 (unit test "lock contention consumes no strike") and T-04-31 (unit test "automatic run never opens a window", closed-window e2e) are implemented and covered. No packages were installed.

## Next Phase Readiness

- **04-09 (LinkedIn):** reuse `takeCaptureLock`, `chooseCaptureMode`, `CaptureLockBusy` and the `FactoryContext` from `src/sync/runtime.ts`; LinkedIn is `autoSync: false`, so every LinkedIn run is user-started and always takes the visible-window tier.
- **04-10 / 04-11 (spike S2):** headless cannot show hidden-tab stalls (RESEARCH Pitfall 1). Live checks still open: the real x.com page loads its Bookmarks request in an inactive tab, the `SideNav_AccountSwitcher_Button` account read, and that an unfocused window keeps scrolling. If the real handle read fails the row shows "X account".

## Self-Check: PASSED

- Files present: e2e/x.spec.ts, tests/capture-lock-runtime.test.ts, src/sync/runtime.ts, scripts/assert-build.mjs, wxt.config.ts.
- Commits fc99763, 432a535, d0594f0 are ancestors of HEAD.
