---
phase: 02-reddit-sync-end-to-end
plan: 08
subsystem: sync
tags: [backoff, error-taxonomy, rate-limit, schema-change, dexie, e2e]
requires:
  - phase: 02-07
    provides: lease, pacing, budget, alarms in engine/store/runtime
provides:
  - "src/sync/backoff.ts nextDelay / blockedDelay"
  - "store.recordError, store.pauseUntil, store.isAutoRetryStopped"
  - "fake Reddit server switches logout / rateLimit / schemaChange / restore"
  - "persisted, honest outcome for every failure kind with no data loss"
affects: [02-09, 02-10, sync UI status copy]
tech-stack:
  added: []
  patterns:
    - "engine persists its own failure (recordError) before releasing the lease"
    - "pure eligibility predicate (isAutoRetryStopped) shared by runtime and tests"
key-files:
  created:
    - src/sync/backoff.ts
    - tests/backoff.test.ts
    - e2e/sync-errors.spec.ts
  modified:
    - src/sync/engine.ts
    - src/sync/store.ts
    - src/sync/runtime.ts
    - src/connectors/reddit/index.ts
    - src/db/db.ts
    - src/entrypoints/background.ts
    - e2e/fake-reddit-server.ts
    - tests/reddit-connector.test.ts
    - tests/sync-engine.test.ts
key-decisions:
  - "Escalation counters live on the syncState row (consecutive403, consecutive403UserRuns, consecutiveUnknown), no Dexie schema bump (not indexed)"
  - "unknown backs off only for the first two failures; the third removes the back-off and sets the auto-retry stop (isAutoRetryStopped), lifted by any user-initiated run"
  - "Rate-limit header pause reuses backoff.until with attempts untouched; the slice ends with status more"
  - "A Retry-After above 24 h is capped at 24 h (nextDelay)"
requirements-completed: [SYNC-05, SYNC-01]
duration: 40 min
completed: 2026-11-01
status: complete
commits: 3
plan_head_before: 973a8afba731358af3d4f614a72899e2f37d7dc6
plan_head_after: 9861bcfd25e27a34aadde94ccc320b4d41a6d6d1
actuals:
  tokens: 30000
  tasks: 2
  commits: 3
coverage:
  - deliverable: "Back-off maths (Retry-After 0/NaN absent, 60 s doubling to 1 h, jitter, blocked 1 h to 6 h)"
    verification:
      - { kind: unit, ref: "tests/backoff.test.ts", status: pass }
    human_judgment: false
  - deliverable: "Logged out, schema change and 429 land in persisted error state with the item count unchanged"
    verification:
      - { kind: e2e, ref: "e2e/sync-errors.spec.ts", status: pass }
    human_judgment: false
  - deliverable: "Per-child 20% rule, rate-limit header pause, 403 escalation, unknown stop, idempotent schema_changed"
    verification:
      - { kind: unit, ref: "tests/reddit-connector.test.ts, tests/sync-engine.test.ts", status: pass }
    human_judgment: false
---

# Phase 2 Plan 8: Error taxonomy, back-off and no-data-loss Summary

**Every Reddit failure (logged out, 429, 5xx, blocked, unknown, changed format) now lands in a persisted, bounded-retry state in Dexie that never touches stored items and never shows a fake zero.**

## Accomplishments

- `src/sync/backoff.ts`: `nextDelay` = max(Retry-After if finite and above 0, 60 s x 2^(n-1) capped at 3600 s) plus up to 10% jitter; `blockedDelay` 1 h doubling to 6 h.
- `store.recordError` (one transaction, keeps job and cursor, error row holds only `{ kind, at, retryAt }`), `pauseUntil`, `isAutoRetryStopped`; `commitPage` clears error, backoff, consecutive403 counters, consecutiveUnknown and failedVersion in the same atomic page write.
- Engine records `ConnectorError` kinds itself and honours `Page.rateHint` (remaining below 2 pauses until reset, capped at 10 min, no failure counted).
- Runtime passes the manifest version and a user-initiated flag, arms a one-shot `diggit-resume` at `backoff.until`, and skips platforms that are backing off, have `failedVersion` equal to the running version, or are `unknown`-stopped; `sync.run` and connect are user-initiated and still try.
- Connector: a non-empty page where nothing is usable is `schema_changed`; the 20% rule is pinned (exactly 20% skips, more than 20% fails); `rateHint` read from `x-ratelimit-remaining` / `x-ratelimit-reset` when both parse.
- Fake server switches take an `afterSaved` page count so a spec lets exactly N pages through; `sync-errors.spec.ts` proves auth_required, schema_changed (count stays 100, cursor and failedVersion stable on re-run) and 429 (backoff persisted, resume alarm armed, `sync.run` returns `[]`).

## Task Commits

1. Task 1 (tracer): `01b0dc0` feat(02-08): persist sync errors with back-off and no data loss
2. Task 2 RED: `0eb4a4e` test(02-08): failing tests (8 failing)
3. Task 2 GREEN: `9861bcf` feat(02-08): per-child 20% rule, rate hints, 403 escalation and unknown stop

Tracer verified end to end before expansion: `vitest backoff`, `pnpm check`, `build:e2e`, `playwright sync-errors` all green.

## Verification

- `pnpm check`: lint, typecheck, 269 Vitest tests pass.
- `pnpm build:e2e && playwright test e2e/sync-errors.spec.ts e2e/sync-resume.spec.ts e2e/sync.spec.ts`: 7 passed, 1 pre-existing `fixme` skipped.

## Deviations from Plan

### Auto-fixed / additive

**1. [Rule 2 - Missing critical] Retry-After upper bound**
- **Issue:** `classify` accepts up to 9 digits, so a hostile header could pin a platform for decades (T-02-19).
- **Fix:** `nextDelay` caps the header at 24 h; covered by a test.
- **Files:** src/sync/backoff.ts

**2. [Rule 3 - Blocking] Extra files outside files_modified**
- `src/db/db.ts` (three optional `SyncStateRow` counters; not indexed, no schema version bump), `src/entrypoints/background.ts` (test hook `alarm` so the E2E can prove the resume alarm), plus the `afterSaved` parameter on the fake-server switches.

**3. Interpretation: "logged out after import"**
- There is no incremental sync for a finished platform yet (a later plan), so a finished platform has no job to fail. The E2E logs out after the first page of an import (`logout(1)`) instead; the asserted outcome (auth_required, count unchanged, no back-off) is the same.

**Total deviations:** 1 Rule 2, 1 Rule 3, 1 interpretation. **Impact:** none on behaviour.

## Known Stubs

None.

## Deferred / Not done

- Optional SW-vs-tab request-distinguishing E2E (from 02-06) was not built; not cheap with the current fake server and not required by the plan.
- Chrome clamps alarms to a 30 s minimum for packed extensions; a rate-hint pause shorter than that resumes at the clamp, which only makes the wait longer.

## Threat Flags

None. No new endpoints, auth paths or schema at a trust boundary.

## Next Phase Readiness

Ready for 02-09. UI status copy (status.ts) already reads `error`, `backoff` and the timed kinds persisted here.

## Self-Check: PASSED

- Files exist: src/sync/backoff.ts, tests/backoff.test.ts, e2e/sync-errors.spec.ts
- Commits 01b0dc0, 0eb4a4e, 9861bcf are ancestors of HEAD
