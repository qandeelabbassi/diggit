---
phase: 02-reddit-sync-end-to-end
plan: 09
subsystem: sync
tags: [incremental-sync, accumulate, stillListed, hitCap, eslint, read-only, dexie, e2e]
status: complete
requires:
  - phase: 02-04
    provides: store merge (never-degrade text, stable savedOrder) and the Reddit connector
  - phase: 02-08
    provides: error taxonomy, back-off and the fake server failure switches
provides:
  - "store.startJob / markUnlisted / allKnown and commitPage finish option (FinishJob)"
  - "engine modes backfill | incremental, startIfIdle { forceBackfill }, hitCap, stale-cursor restart"
  - "runtime: periodic and startup wake-ups start an incremental sync of a finished platform; sync.run on an idle platform starts one too"
  - "fake server drop(names) / add(n)"
  - "ESLint connector boundary and src-wide fetch / XMLHttpRequest ban"
affects: [02-10, future connectors, sync UI status copy]
tech-stack:
  added: []
  patterns:
    - "end-of-job bookkeeping (unlisting, lastFullImport, job clear) rides the final page's own transaction"
    - "engine owns job creation (startJob inside the lease), runtime only chooses when to ask"
key-files:
  created: []
  modified:
    - src/sync/engine.ts
    - src/sync/store.ts
    - src/sync/runtime.ts
    - src/db/db.ts
    - src/entrypoints/background.ts
    - e2e/fake-reddit-server.ts
    - e2e/sync.spec.ts
    - tests/sync-engine.test.ts
    - tests/sync-store.test.ts
    - tests/lint-rule.test.ts
    - eslint.config.js
key-decisions:
  - "Idle platforms get a job from the engine (startIfIdle), not the runtime: backfill until lastFullImport exists or forced, incremental after"
  - "Alarms and restarts start an incremental sync only when lastSyncedAt is at least 25 min old (INCREMENTAL_MIN_AGE_MS), so every service worker start does not hit Reddit"
  - "An empty page past the start restarts the walk once (job.restarted); the second time it ends the job and never unlists"
  - "Incremental savedOrder base is fixed at the first commit as stored max + 100000 and kept on the job (job.orderBase), so newest-first order holds across pages"
  - "connector.account() is read once per slice (it replaces the lookup getPage would have made); a new name updates accountName and drops a cursor that belonged to the old account"
requirements-completed: [SYNC-06, SYNC-01, SYNC-07]
duration: 22 min
completed: 2026-11-01
commits: 3
plan_head_before: 786e5eb9f11c7a81738b3b29a16e2a98f94d28a5
plan_head_after: c48e6e200b8211326e57c0e741129b4cc57aba0d
actuals:
  tokens: 30000
  tasks: 3
  commits: 3
coverage:
  - deliverable: "Dropped saves stay searchable and carry stillListed false after a full re-walk"
    human_judgment: false
    verification:
      - { kind: e2e, ref: "e2e/sync.spec.ts#dropped saves stay searchable after a full re-walk and are marked no longer listed", status: pass }
      - { kind: unit, ref: "tests/sync-engine.test.ts#accumulate, never mirror (SYNC-06)", status: pass }
  - deliverable: "New saves arrive through sync.run as an incremental job of at most two pages"
    human_judgment: false
    verification:
      - { kind: e2e, ref: "e2e/sync.spec.ts#new saves arrive through sync.run as an incremental job of at most two pages", status: pass }
      - { kind: unit, ref: "tests/sync-engine.test.ts#incremental mode (SYNC-01)", status: pass }
  - deliverable: "hitCap / reachedEnd boundary, stale cursor, empty listings, account switch"
    human_judgment: false
    verification:
      - { kind: unit, ref: "tests/sync-engine.test.ts#lastFullImport outcome (SYNC-06 boundary)", status: pass }
      - { kind: unit, ref: "tests/sync-engine.test.ts#stale cursor and empty listings (CONN-06)", status: pass }
      - { kind: unit, ref: "tests/sync-engine.test.ts#account switch (CONTEXT: accumulate)", status: pass }
  - deliverable: "Read-only boundary enforced by lint"
    human_judgment: false
    verification:
      - { kind: unit, ref: "tests/lint-rule.test.ts#SYNC-07 read-only boundary", status: pass }
      - { kind: command, ref: "pnpm lint", status: pass }
---

# Phase 2 Plan 09: Incremental sync, accumulate-never-mirror and the lint read-only boundary Summary

**Background syncs of a finished Reddit import now walk only what is new, items Reddit stops listing stay stored and searchable with `stillListed: false`, and any network write path or connector-to-database import fails lint.**

## Accomplishments

- **Incremental mode closes the 02-07 gap.** `runSlice` takes `startIfIdle`; on an idle connected platform the engine opens a backfill job (no `lastFullImport`, or `forceBackfill`) or an incremental one. An incremental walk commits each page and stops after the first page whose items are all already stored (checked by id in Dexie), or at the end of the listing. `runPlatform` always passes `startIfIdle`, so `sync.run` on an idle platform now really syncs; `resumeIfNeeded` (alarm, startup, install) also starts an incremental sync when `lastFullImport` exists and `lastSyncedAt` is 25+ minutes old.
- **Dropped saves are never removed.** `markUnlisted(platform, startedAt)` runs inside the final page's own transaction (the finishing `commitPage`) and only for a complete backfill (`next === null`, not an empty-past-start end) with items seen. It touches only real (`isDemo 0`) items of that platform with `lastSeenAt < startedAt`, and never deletes. Partial, failed, budget-ended and incremental walks mark nothing; a rolled-back finishing commit leaves job, items and `stillListed` untouched (tested). A reappearing item gets `stillListed: true` through the existing merge.
- **Boundary rules.** `lastFullImport.outcome` is `hitCap` when the walk reaches `after: null` at 10+ pages or 900+ items (899 items over 9 pages is `reachedEnd`). An empty page at `pageIndex > 0` restarts the walk from the top once (persisted as `job.restarted`); a second one ends the job with no unlisting. An empty first page or a zero-save account finishes `reachedEnd` with `stillListed` untouched. Incremental new items get `savedOrder` above the stored max, newest highest, via `job.orderBase`; backfill slots never change for known items; an item on two adjacent pages is stored once.
- **Account switch accumulates.** The engine reads `connector.account()` once per slice (the Reddit connector caches the name, so this replaces the lookup its first `getPage` would have made, no extra request), updates `accountName` and keeps every earlier item.
- **Lint-enforced read-only (SYNC-07).** `src/connectors/**` may not import `@/db`, `dexie`, `@/sync` or another connector (only `@/connectors/types` and its own files), nor use `fetch`, `XMLHttpRequest`, `WebSocket`, `browser` or `chrome`. Across `src/**` `fetch` and `XMLHttpRequest` are banned except in `transport-fetch.ts` and `transport-tab.ts`. `pnpm lint` passes on the real tree.
- **Fake server** gained `drop(names)` and `add(n)`; the two new E2E tests retake their own snapshot after the switches and assert read-only (GET only, allowed paths, cookie present) at the end.

## Task Commits

1. Task 1 (tracer): `770dbd7` feat(02-09): incremental sync and unlisting that never deletes
2. Task 2: `9ce7d3c` feat(02-09): hitCap, stale-cursor restart, incremental ordering and account switch
3. Task 3: `c48e6e2` feat(02-09): lint-enforced read-only boundary for connectors and network access

Tracer gate (auto-style): `pnpm check && pnpm build:e2e && playwright test e2e/sync.spec.ts` passed (3/3) before Task 2 started; re-run with sync-resume and sync-errors after Task 2 (9 passed, 1 pre-existing skip).

## Deviations from Plan

### Auto-fixed / scope additions

**1. [Rule 3 - Blocking] `src/db/db.ts` and `src/entrypoints/background.ts` touched (not in files_modified)**
- **Found during:** Tasks 1 and 2
- **Issue:** the stale-cursor "happens once" flag and the incremental order base must live on the persisted job, and the `runSync` test hook must accept `forceBackfill`.
- **Fix:** two optional fields on the `SyncStateRow.job` type (`restarted`, `orderBase`; type-only, no Dexie schema change, the table is not indexed on them) and the hook's opts type. No behaviour change in production paths beyond the plan.
- **Commits:** 770dbd7, 9ce7d3c

**2. [Rule 2 - Missing critical] Account switch drops the old account's cursor**
- **Found during:** Task 2
- **Issue:** a job in progress with a cursor from account A would be replayed against account B's listing.
- **Fix:** when `accountName` changes and the job has a cursor, the job restarts from the top (items kept).
- **Commit:** 9ce7d3c

**3. [Rule 1 - Design] 25-minute staleness gate on periodic incremental starts**
- **Issue:** `wake()` also runs on every service worker start, startup and install; starting an incremental sync each time would hit Reddit needlessly.
- **Fix:** `INCREMENTAL_MIN_AGE_MS` (25 min, under the 30 min alarm period). A user `sync.run` ignores it.
- **Commit:** 770dbd7

**Total deviations:** 3 (1 blocking-scope, 1 missing-critical, 1 design). **Impact:** none on the plan's behaviour; all additive.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or trust-boundary file access. T-02-22 and T-02-23 are mitigated as planned (accumulate-only merge, atomic unlisting, E2E drop test; lint boundary and tests).

## Open items for later plans

- Live Reddit: a stale `after` cursor reportedly returns a full page rather than an empty one, so the empty-page restart may not trigger there; id dedup keeps the walk harmless (it just re-reads). The roughly 1000-item cap is unconfirmed (the live walk ended at 271 items), so `hitCap` is a heuristic on 10 pages / 900 items.
- An incremental walk that stops at an all-known page cannot revive an unlisted item that reappears deeper in the list; a forced backfill (`runSync` hook) does.
- 02-10 can read `lastFullImport.outcome === 'hitCap'` and `stillListed` for status copy.

## Self-Check: PASSED

- Commits 770dbd7, 9ce7d3c, c48e6e2 exist on this branch.
- `pnpm check` passed (313 tests); `pnpm build:e2e` and `playwright test e2e/sync.spec.ts e2e/sync-resume.spec.ts e2e/sync-errors.spec.ts` passed (9 passed, 1 pre-existing skip).
