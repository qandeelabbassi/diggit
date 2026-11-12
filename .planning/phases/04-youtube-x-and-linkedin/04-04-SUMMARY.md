---
phase: 04-youtube-x-and-linkedin
plan: 04
subsystem: sync
tags: [capture, mv3, scripting, content-script-main-world, x, linkedin, playwright, vitest]
requires:
  - phase: 04-youtube-x-and-linkedin
    provides: CaptureSession contract, endCaptureWalk, FAILURE_PAUSE_AT and the paused state (04-01)
provides:
  - createCaptureSession(spec): the shared capture mechanism for X and LinkedIn (tiered modes, stall detection, login walls, account extractor)
  - public/capture/x-hook.js, the observe-only MAIN-world hook (script id diggit-capture-x)
  - acquireCaptureLock / releaseCaptureLock (process-wide capture mutex, never throws)
  - reapCaptureSessions (every service worker start), closeCaptureSession(platform) (disconnect), handleCaptureTabRemoved (tabs.onRemoved)
  - e2e/fake-x-server.ts (cookie diggit_fake_x) and the S4 headless spec
affects: [04-05, 04-07, 04-09, 04-11]
tech-stack:
  added: []
  patterns:
    - "Hook registered with scripting.registerContentScripts only for the sync (persistAcrossSessions false), never in the manifest or via WXT runtime registration"
    - "Page buffer treated as hostile: entries are rebuilt field by field in the service worker; drain by seq never removes"
    - "A lost session ends its walk quietly through the runtime's own abort path, never as an error"
key-files:
  created:
    - src/sync/capture-session.ts
    - public/capture/x-hook.js
    - e2e/fake-x-server.ts
    - e2e/capture-session.spec.ts
    - tests/capture-hook.test.ts
    - tests/capture-session.test.ts
  modified:
    - src/entrypoints/background.ts
    - src/db/db.ts
    - src/connectors/types.ts
    - eslint.config.js
    - scripts/assert-build.mjs
key-decisions:
  - "CaptureSpec carries an optional abortSlice callback: the engine only ends a slice quietly when its own signal aborts, so 04-07 must pass () => abortRunning(platform) for a closed window to leave no error"
  - "The reaper keeps a stored session whose platform lease has not expired (even a dead worker's), so a quick restart re-attaches with the same epoch; an expired lease means the tab or window is closed"
  - "Visible-window mode scrolls only when something was already captured; with zero responses it just waits out stallMs, so a page that never loads its list is a stall with captured 0"
  - "Epoch is Date.now() at session creation; re-attach reuses the stored epoch"
requirements-completed: [CONN-02, CONN-05, SYNC-04]
duration: 95min
completed: 2026-11-13
status: complete
commits: 4
plan_head_before: 0cd5fecb9d55cb15f9448373c058b98c7ca4e14a
plan_head_after: 30abc8c19f223683ecc8e57448d881e0a7cca67b
actuals:
  tokens: 36000
  tasks: 3
  commits: 4
---

# Phase 4 Plan 04: Capture session and X hook Summary

A shared, observe-only capture mechanism: a MAIN-world hook registered only for the sync, an inactive tab (automatic read) or unfocused window (deep walk) that drains the page's own Bookmarks responses by sequence number, and cleanup that survives service-worker kills, closed windows and disconnects.

## What was built

- **Task 1 (tracer) - first Bookmarks response in an inactive tab.** `public/capture/x-hook.js` wraps `XMLHttpRequest.prototype.open` (load listener) and `window.fetch` (response clone), buffers `{seq, url, status, text, rateReset}` only for `/graphql/<id>/Bookmarks`, calls the originals with their original arguments and returns their original results, keeps the wrapped functions' name and length, and installs once under a non-enumerable `Symbol.for('diggit.capture')` key. `createCaptureSession` registers it (world MAIN, document_start, `persistAcrossSessions: false`), opens an inactive tab, persists `syncState.session {tabId, epoch, startedAt, mode, captured}` and drains with `scripting.executeScript` in the MAIN world. A fake X server (`e2e/fake-x-server.ts`) serves a bookmarks page whose own XHR loads 20-tweet pages on load and near the bottom. Tracer verified end to end headless before expansion.
- **Task 2 - tiers, stalls, login walls, tab close.** First-response mode never scrolls and returns `{drained: true}` only after at least one captured response has been fully read; zero responses within `stallMs` is `{stalled: true, captured: 0}`. Visible-window mode opens `windows.create({type: 'normal', focused: false, state: 'normal'})`, scrolls one viewport per `next()` with nothing buffered, and reports `{stalled: true, captured: n}`. A login or checkpoint tab URL wins over any stall (`auth_required` / `platform_blocked`). `accountExtractor` runs once in the ISOLATED world after load. `acquireCaptureLock` returns false when another platform holds it. `open()` re-attaches to a live tab with the same epoch after a service-worker restart (captured count persisted) and starts a new epoch when the tab is gone. `tabs.onRemoved` aborts the running slice.
- **Task 3 - reaper, close, build gates.** `dispose(status)` keeps the session for `more` and closes it otherwise; a lost session ends its walk through `endCaptureWalk` (no error, no strike). `reapCaptureSessions()` runs once per service worker start before `resumeIfNeeded`. `closeCaptureSession(platform)` is idempotent and works between slices. `assert-build.mjs` requires `capture/x-hook.js` and fails on `.send(`, `new XMLHttpRequest` or `chrome-extension://` in any `capture/*-hook.js`, and on the new probe hook strings in production JS.

## Verification

- `pnpm lint` and `pnpm typecheck` clean. `pnpm exec vitest run tests/capture-session.test.ts tests/capture-hook.test.ts`: 48 passed (9 hook cases, 39 session cases).
- `pnpm verify:build` passes ("capture hooks present (capture/x-hook.js) and none starts a request of its own").
- `pnpm build:e2e && playwright test e2e/capture-session.spec.ts` (headless): 7/7 pass. Reddit specs (`sync`, `sync-errors`, `disconnect`, `sync-resume`): 13 passed, 1 skipped (pre-existing skip).
- `DIGGIT_PHASE_BASE=0cd5fec pnpm exec vitest run tests/reddit-untouched.test.ts` passes; no Reddit file touched.
- All acceptance greps hold (persistAcrossSessions false, one `Symbol.for('diggit.capture')`, zero `.send(`/`new XMLHttpRequest` in the hook, zero `registration: 'runtime'`, stalled >= 2, drained >= 1, zero `end: true`, focused: false, zero window-note wording, reapCaptureSessions in background.ts, one `export async function closeCaptureSession`).
- `pnpm check` full run: 671 passed, 2 failed. The two failures are `tests/search-bench.test.ts` (latency budget) and `tests/lint-rule.test.ts` (5 s timeout); both pass when run on their own (`vitest run tests/lint-rule.test.ts tests/search-bench.test.ts`: 24 passed) and are the same load-sensitive pair 04-01 recorded. Unrelated to this plan.

## TDD Gate Compliance

Task 2 (`tdd="true"`): RED `0a1f060` (`test(04-04)`), GREEN `b17372b` (`feat(04-04)`). RED run: 11 of 19 session cases failed on assertions or missing exports (`releaseCaptureLock`, `acquireCaptureLock`, `handleCaptureTabRemoved`, `accountExtractor`, visible-window mode, login walls, cross-restart re-attach); the 8 Task 1 behaviours passed against the harness, which confirms it. All 9 hook cases passed at RED (they test the Task 1 hook). Workflow `tdd_mode` is off, so the `check tdd-red-evidence` classifier was not run. Tasks 1 and 3 are not TDD tasks.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Test hook placed in background.ts, not src/lib/test-hooks.ts**
- **Found during:** Task 1
- **Issue:** `src/lib/test-hooks.ts` is page-side (imports React and the messaging protocol); a service-worker capture probe there would pull React into the background bundle, and `sw.evaluate` can only reach `diggitTestHooks` on the service worker.
- **Fix:** the probe (`captureOpen`, `captureNext`, `captureTab`, `captureDispose`, `captureState`, `captureOrphan`, `captureReap`, `captureClose`) sits in the existing non-production `diggitTestHooks` block of `src/entrypoints/background.ts`. `src/lib/test-hooks.ts` is untouched. `assert-build.mjs` now also forbids `captureOpen` / `captureState` in production JS.
- **Commit:** deb759f, 30abc8c

**2. [Rule 3 - Blocking] Additive type fields in db.ts and connectors/types.ts**
- **Found during:** Task 1
- **Issue:** the plan persists `captured` next to `epoch` in `syncState.session` and has the hook record `rateReset`, but neither field existed on `SyncStateRow['session']` or `CapturedResponse`.
- **Fix:** added optional `captured?: number` (db.ts, unindexed so no Dexie version bump) and `rateReset?: number` (types.ts). Neither file was in the plan's files list.
- **Commit:** deb759f

**3. [Rule 3 - Blocking] tabs.onRemoved listener wired in Task 2, not Task 3**
- **Found during:** Task 2 (e2e)
- **Issue:** the "closing the capture window ends the walk" e2e cannot pass without the listener, which the plan lists under Task 3.
- **Fix:** the listener was added in the Task 2 commit; Task 3 added the reaper call, `closeCaptureSession` and the build gates.
- **Commit:** b17372b

**4. [Rule 2 - Missing critical] abortSlice callback on CaptureSpec**
- **Found during:** Task 2
- **Issue:** the engine ends a slice quietly only when its own `signal.aborted`; a capture session cannot abort a signal it was handed, so a lost window would have been recorded as an error.
- **Fix:** `CaptureSpec.abortSlice` is called when the session tab is lost; the runtime must wire it to its slice controller (see Next Phase Readiness). Without it the session still throws an AbortError, but the engine would record an error.
- **Commit:** b17372b

**Total deviations:** 4 auto-fixed (3 blocking, 1 missing critical). **Impact:** none on scope; the plan's behaviours are all delivered.

### Interpretation choices (not rule deviations)

- The CaptureSession `next()` returns one response per call (the lowest seq after `afterSeq`); the connector walks the buffer by calling again.
- The reaper treats a stored session as live while its row has an unexpired lease, whatever worker wrote it, which is what lets a service-worker restart within the 45 s lease re-attach. Once the lease lapses the tab or window is closed and the field cleared; the job stays and the next run restarts the walk in a new epoch.
- `closeCaptureSession` unregisters `diggit-capture-<platform>` by convention plus the live session's own script id.

## Auth Gates

None.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model. T-04-08 (entries rebuilt field by field in `sanitize`), T-04-09 (`persistAcrossSessions: false`, dispose, reaper, tabs.onRemoved, closeCaptureSession), T-04-10 (hook scan in assert-build, unit test of identical arguments) and T-04-27 (zero responses is `stalled captured 0`, never drained; e2e no-bookmarks-request mode) are implemented and covered. No packages were installed (the worktree's `node_modules` is a symlink to the main checkout's and `public/models`, `public/ort` were copied; all gitignored).

## Next Phase Readiness

- **04-05 (X connector):** map `{stalled, captured: 0}` to `ConnectorError('schema_changed', 'capture-no-response')`, `captured > 0` to `ConnectorError('network', 'capture-stalled')`, and `{drained: true}` to `Page.drained`. Parse `response.text` with zod only (T-04-08); `response.rateReset` is available. Cursor format `"<epoch>:<seq>"`; restart from the top when the epoch changed.
- **04-07 (runtime wiring):** build the session from the platform descriptor (`loginPatterns`, `blockedPatterns`, `matches` without a port), pass `abortSlice: () => abortRunning(platform)`, call `session.dispose` from the factory's `dispose`, take `acquireCaptureLock` before the slice and `releaseCaptureLock` after, and call `closeCaptureSession(platform)` in `disconnect` BEFORE the transaction that wipes the row (it reads the stored session first). The status layer already shows the window note from `session.mode === 'visible-window'`.
- **04-09 (LinkedIn):** a second hook (`public/capture/linkedin-hook.js`) is picked up by the assert-build `capture/*-hook.js` scan automatically.

## Self-Check: PASSED

- Files present: src/sync/capture-session.ts, public/capture/x-hook.js, e2e/fake-x-server.ts, e2e/capture-session.spec.ts, tests/capture-hook.test.ts, tests/capture-session.test.ts.
- Commits deb759f, 0a1f060, b17372b, 30abc8c are ancestors of HEAD.
