---
phase: 02-reddit-sync-end-to-end
plan: 07
subsystem: sync
tags: [reddit, lease, pacing, alarms, resume, service-worker]
status: complete

requires:
  - phase: 02-reddit-sync-end-to-end
    provides: "02-03 engine/store, 02-05/06 transports (sw-fetch + tab fallback)"
provides:
  - "runSlice with 45 s CAS lease (per-swId staleness), 2-5 s persisted pacing, 25 s budget, failpoints, abort"
  - "store.acquireLease / releaseLease; commitPage renews the lease in the same transaction"
  - "runtime.ensureAlarms / resumeIfNeeded / runPlatform / requestRun / SW_ID; alarms diggit-sync (30 min) and diggit-resume (0.5 min)"
  - "sync.run message; idempotent sync.connect"
affects: [02-08]

actuals:
  tokens: 45000
  tasks: 3
  commits: 3
plan_head_before: 45746fe9975de528b2718f1919dcfd70f0c1c398
plan_head_after: 49af081ec08f793f95b298bb538bb96517c61aa1

tech-stack:
  added: []
  patterns:
    - "Lease = compare-and-set in one Dexie rw transaction; a lease under a different swId (dead SW instance) is stale at once"
    - "Wake-ups (alarm, onStartup, onInstalled, top-level) share one single-flight resumeIfNeeded pass"

key-files:
  created: [e2e/sync-resume.spec.ts, tests/sync-engine.test.ts]
  modified: [src/sync/engine.ts, src/sync/store.ts, src/sync/runtime.ts, src/entrypoints/background.ts, src/messaging/protocol.ts, e2e/fixtures.ts, tests/sync-store.test.ts]

key-decisions:
  - "Resume relies on id dedup (commitPage upserts by id), not on cursor validity: a stale or restarted `after` cursor only costs a repeated page"
  - "runSlice returns {status} and never throws for fetch/commit errors; runPlatform records the error row and arms diggit-resume on 'more'/'leased'"
  - "requestRun takes only the target (no userInitiated flag): the flag had no effect yet and tripped no-unused-vars"

requirements-completed: [CONN-06, SYNC-01]
duration: 40 min
completed: 2026-11-01
---

# Phase 2 Plan 07: Resume, lease and pacing Summary

An interrupted Reddit import now resumes by itself: a persisted 45 s lease keyed by service worker instance, 2-5 s persisted request pacing, a 25 s slice budget, and `diggit-sync` / `diggit-resume` alarms re-armed on every SW start. Proven in Chromium by closing and relaunching the profile mid-import (1,000 items, no duplicates) and in plain Node for every interruption point.

## Accomplishments

- **Engine/store**: `runSlice` acquires the lease (else `leased`), waits for `lastRequestAt + jittered gap`, fetches with a 20 s timeout, commits (renewing the lease), releases the lease on every exit path. Abort returns `aborted` with no error row.
- **Runtime/SW**: `SW_ID`, `ensureAlarms` (`alarms.get` then create `diggit-sync`, 30 min, `persistAcrossSessions`), single-flight `resumeIfNeeded`, `runPlatform`. `alarms.onAlarm`, `onStartup`, `onInstalled` are registered first in `background.ts`, before any await, and `wake()` is also called at top level.
- **sync.run**: eligibility from Dexie only (connected, no live lease of this SW, not backing off), PLATFORMS order, returns `started`; `connectPlatform` on a connected row keeps job id, lease, account and items.
- **Test seams (non-production only)**: storage keys `e2e.pacingMs`, `e2e.failpoint`; hooks `setPacing`, `failAt`, `syncState`, `runSync`.

## Task Commits

1. Task 1 (tracer): `9d54334` - lease, pacing, budget, alarms, resume; Chrome-close relaunch e2e
2. Task 2: `32647a8` - Vitest interruption/lease/pacing/budget/abort edges (store + engine)
3. Task 3: `49af081` - `sync.run`, idempotent connect, e2e eligibility cases

## Verification

- `pnpm check`: lint, typecheck, 18 files / 242 tests pass.
- `pnpm build:e2e && playwright test e2e/sync-resume.spec.ts e2e/sync.spec.ts`: 4 passed, 1 skipped (the documented fixme).
- Acceptance: `alarms.onAlarm.addListener` is at line 23 of `background.ts`, the first `await` at line 35.

## Open gaps

- **ROADMAP SC2 restart not proven in browser for `chrome.runtime.reload()`** (the test is `test.fixme` in `e2e/sync-resume.spec.ts`). Measured in the Playwright-driven Chromium: after `chrome.runtime.reload()` on a `--load-extension` build the worker closes and no new `serviceworker` event arrives within 6 s, and `chrome-extension://<id>/app.html` fails with `ERR_BLOCKED_BY_CLIENT` (the extension is not re-enabled). CDP `ServiceWorker.stopAllWorkers` does not stop the debugger-attached worker, so no other restart mechanism was available.
  - Equivalent coverage: the browser proves the same startup path on Chrome close and relaunch (a new SW instance, new `SW_ID`, takes over the old lease, finishes at exactly 1,000 unique ids). `tests/sync-engine.test.ts` "resumes after a service worker restart" proves a live lease from a dead `swId` is taken over at once and the import ends with the exact count.
  - **Orchestrator action**: the plan asks for a STATE.md Blockers/Concerns line "ROADMAP SC2 restart not proven in browser for chrome.runtime.reload". This executor was told not to edit STATE.md, so please add it centrally.

## Deviations from Plan

**1. [Rule 3 - Blocker] The reload e2e could not run in Playwright** - Task 1. Handled as the plan's fixme branch (above); Chrome-close test passes, so not both restart tests are fixme.

**2. [Rule 1 - Lint] `requestRun` lost its `{ userInitiated }` option** - Task 3. An unused parameter failed `no-unused-vars`; the flag changed no behaviour. Files: `src/sync/runtime.ts`, `src/entrypoints/background.ts`.

**3. Test file name**: the plan names `tests/sync-engine.test.ts`; an existing `tests/engine.test.ts` covers the keyword search engine, so the new file is separate.

**4. Task 2 was not strictly red-first**: the failpoint calls and lease were written in Task 1 (the plan's Task 1 specifies them in the engine), so the Task 2 tests passed on first run.

**Total deviations:** 4 (1 blocker handled per plan, 1 lint, 2 notes). **Impact:** none on behaviour except the documented SC2 reload gap.

## Known Stubs

None. Incremental (periodic) syncs of finished platforms are not run yet: `resumeIfNeeded` only continues unfinished jobs and `sync.run` on an idle platform returns it as started while `runSlice` finds no job. This is deliberate and belongs to the incremental-sync plan.

## Threat Flags

None beyond the plan's register: sender-id check applies to `sync.run`; eligibility is read from Dexie; e2e pacing/failpoint keys are read only in non-production builds.

## Self-Check: PASSED

- Files exist: engine.ts, store.ts, runtime.ts, background.ts, protocol.ts, e2e/sync-resume.spec.ts, tests/sync-engine.test.ts.
- Commits `9d54334`, `32647a8`, `49af081` are ancestors of HEAD.
