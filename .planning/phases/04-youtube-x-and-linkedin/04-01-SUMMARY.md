---
phase: 04-youtube-x-and-linkedin
plan: 01
subsystem: sync
tags: [sync, registry, failure-isolation, status-copy, dexie, vitest]
requires:
  - phase: 02-reddit-connector
    provides: runtime, engine, store and status seams that were Reddit-only
provides:
  - PlatformInfo descriptors for all four platforms plus getPlatform(id)
  - connectorFactories record and per-platform parallel resume (Promise.allSettled)
  - consecutiveFailures counter, FAILURE_PAUSE_AT 3, untimed connector platform_blocked
  - engine options (capHint, requestTimeoutMs) and Page.exhausted / drained / partial
  - lists union and media carry, endCaptureWalk, CaptureSession contract
  - PLATFORM_COPY (every 04-UI-SPEC per-platform string), paused status, importingCopy, LIST_LABELS
  - SC5 mechanical check (tests/reddit-untouched.test.ts, DIGGIT_PHASE_BASE)
affects: [04-02, 04-03, 04-04, 04-05, 04-06, 04-07, 04-08, 04-09, 04-10, 04-11, 04-12]
tech-stack:
  added: []
  patterns:
    - "Descriptor-driven platform registry; a new platform is one descriptor, one factory, one PLATFORM_COPY entry"
    - "Per-platform try/catch around every resume path so one failure cannot reach another platform"
key-files:
  created:
    - tests/sync-isolation.test.ts
    - tests/reddit-untouched.test.ts
  modified:
    - src/sync/registry.ts
    - src/sync/runtime.ts
    - src/sync/store.ts
    - src/sync/engine.ts
    - src/sync/status.ts
    - src/connectors/types.ts
    - src/db/db.ts
    - tests/sync-disconnect.test.ts
    - tests/sync-engine.test.ts
    - tests/sync-store.test.ts
    - tests/status.test.ts
key-decisions:
  - "A drained finish leaves partialImport as it was; only a partial finish sets it and any other ending walk clears it"
  - "A repeated schema_changed under the version that already pinned it is one event and does not bump consecutiveFailures (keeps the existing SYNC-05 idempotence test green)"
  - "An exhausted page is an authoritative end, so a complete backfill ended by it may mark absent items unlisted; a bare empty page past the start still proves nothing"
  - "status.ts imports FAILURE_PAUSE_AT from store.ts (single source); the sheet bundle already carries Dexie"
requirements-completed: [SYNC-04, SYNC-08]
duration: 70min
completed: 2026-11-12
status: complete
commits: 6
plan_head_before: 1da275e536b6c1c23ede9484f99ee7bcb834ca1c
plan_head_after: e2fb87c6184f29b68a136846e4c7ec3ec859da5a
---

# Phase 4 Plan 01: Per-platform sync seams and failure isolation Summary

Reddit-only sync seams are now per-platform: a descriptor registry, a connector factory record, parallel isolated resume, a 3-strike pause that stops only the failing platform, engine options for capture and two-list platforms, and a `PLATFORM_COPY` status layer with a `paused` state. Reddit's files and strings are unchanged.

## What was built

- **Task 1 (tracer) - isolation and pause.** `PlatformInfo` gained origin, permission, paths, transport, autoSync, pacing, budget, capHint, consent and login URL; Reddit's entry reuses the `REDDIT_*` constants, X/YouTube/LinkedIn are filled with `available: false`. `connectorFactories` replaces the Reddit-only throw; `runPlatformSlice` builds the connector inside its own try so a factory throw is recorded on that platform only; `resumeIfNeeded` runs platforms with `Promise.allSettled`, each wrapped. `recordError` counts `consecutiveFailures` for auth_required, schema_changed, platform_blocked and unknown (never network or rate_limited); a committed page clears it in the same transaction; `isAutoRetryStopped` stops at `FAILURE_PAUSE_AT` (3). A connector-raised `platform_blocked` is stored untimed (no backoff, no retryAt) and never retried automatically; Reddit's 403 escalation keeps its back-off. `requestRun('all')` skips `autoSync: false` (LinkedIn). Capture platforms with a stale or missing `lastSyncedAt` get the automatic cheap read on the alarm. `disconnect` and `handleAccessRemoved` use the platform's own `permissionOrigin`.
- **Task 2 - engine and persistence.** `capHint` (null = never labelled hitCap), `requestTimeoutMs`, `Page.exhausted` (authoritative end, no restart), `Page.drained` (first-response read: lastSyncedAt only, job cleared, returns done even in a backfill), `Page.partial` (items commit, `partialImport` recorded, nothing finished/unlisted/counted). `lists` is an ordered set union on the item and on the sync row; `media` is carried. `endCaptureWalk(platform, now)` ends a closed-window walk with no error. `CaptureSession`, `CapturedResponse`, `CaptureMode` added to the connector types.
- **Task 3 - copy, paused state, SC5.** `PLATFORM_COPY` holds every per-platform string from the 04-UI-SPEC (Reddit's derive byte-identically; the old status tests pass unmodified). `deriveStatus` gained a `paused` kind (primary "Try again"), the untimed checkpoint sentence, `windowNote`, the YouTube partial note, per-platform account lines (`u/`, `@` only on a bare X handle, fixed fallback labels), and an `Off` row with no primary action for opt-in LinkedIn. `importingCopy(labels)`, `connectFailureMessage(kind, platform)`, `LIST_LABELS`, `e2eOriginKey`, `resolveOrigin` added. `tests/reddit-untouched.test.ts` reads `DIGGIT_PHASE_BASE` and is skipped when unset.

## TDD Gate Compliance

All three tasks have a `test(04-01)` commit before the `feat(04-01)` commit:

| Task | RED | GREEN |
|------|-----|-------|
| 1 | eb26616 | ecfc11a |
| 2 | 9b1fbb8 | 84cd59f |
| 3 | c25fc53 | e2fb87c |

RED evidence and semantic assessment (workflow `tdd_mode` is off, so the `check tdd-red-evidence` classifier was not run):

- Task 1: all 18 cases failed because the seam under test (`connectorFactories`, `FAILURE_PAUSE_AT`) did not exist yet. That is a setup crash rather than an assertion on behavior, so this RED is weaker than the classifier would accept. The behaviors were then verified by the GREEN run (all 30 tests in the four Task 1 files passed).
- Task 2: 15 cases failed on assertions for the planned behavior (for example `expected 'hitCap' to be 'reachedEnd'`, `expected [null,'100',null,'100'] to deeply equal [null,'100']`, `lists` undefined) plus `endCaptureWalk is not a function` for the new export. Valid RED.
- Task 3: 20+ status cases failed on assertions or missing exports (`importingCopy`, `PLATFORM_COPY`, `e2eOriginKey`); `handleAccessRemoved` for YouTube already passed from Task 1.

## Verification

- `pnpm check` (lint + typecheck + 625 vitest tests) passes. Two timing-sensitive tests (`tests/search-bench.test.ts`, `tests/lint-rule.test.ts`) flaked once under full parallel load and passed on rerun; unrelated to this plan.
- `DIGGIT_PHASE_BASE=2d16c62 pnpm exec vitest run tests/reddit-untouched.test.ts` passes; without the variable the case is skipped.
- Reddit e2e (`pnpm build:e2e && playwright test e2e/sync.spec.ts e2e/sync-errors.spec.ts`, headless): 6/6 pass. The gitignored `public/models` and `public/ort` were copied from the main checkout into this worktree to allow the build; they are not tracked.
- Acceptance greps from the plan all hold (FAILURE_PAUSE_AT, Promise.allSettled, connectorFactories, autoSync in requestRun, platform_blocked in isAutoRetryStopped, CaptureSession, endCaptureWalk, partialImport, lists in commitPage, PLATFORM_COPY, Paused after repeated errors, Intl.ListFormat, importingCopy, windowNote). `git diff --numstat 2d16c62` on `tests/sync-engine.test.ts`, `tests/sync-store.test.ts` and `tests/status.test.ts` shows 0 deleted lines. `git diff --name-only 2d16c62` on src/connectors/reddit and Reddit's three test files prints nothing.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Repeated schema_changed bumped consecutiveFailures and broke an existing test**
- **Found during:** Task 1 (`pnpm check`)
- **Issue:** `tests/sync-engine.test.ts` "schema_changed twice leaves identical state" failed because the second identical failure incremented the new counter.
- **Fix:** a schema_changed under the version that already pinned `failedVersion` (not user-initiated) counts as one event and leaves `consecutiveFailures` unchanged. The new isolation test varies the version per call so the counter path is still covered.
- **Files modified:** src/sync/store.ts, tests/sync-isolation.test.ts
- **Commit:** ecfc11a

**2. [Rule 3 - Blocking] Literal narrow no-break space in status.ts**
- **Found during:** Task 3 (lint)
- **Issue:** rewriting the file turned the `\u202f` escape in `timeOf` into the literal character, failing `no-irregular-whitespace`.
- **Fix:** restored the escape sequence.
- **Commit:** e2fb87c

### Interpretation choices (not rule deviations)

- A drained finish leaves `partialImport` untouched (the plan says only lastSyncedAt is recorded); every other ending walk clears it, a partial finish sets it.
- An exhausted page lets a complete backfill mark absent items unlisted; a bare empty page past the start still does not.
- `connectPlatform` allows an unavailable platform only when `import.meta.env.MODE === 'test'`.
- `DerivedStatus` also carries `loginLabel`, `disconnectLabel` and `connectAriaLabel` (additive) so 04-02 reads all wording from one place.
- A Reddit row that reaches three counted failures now reads `paused` rather than its last error sentence, as the 04-UI-SPEC defines paused for any automatic platform. No existing Reddit test or e2e case hits that path.

## Known Stubs

None. The X, YouTube and LinkedIn descriptors have empty `paths` and `available: false` by design; each platform plan fills them and flips `available`.

## Threat Flags

None. No new network endpoints, auth paths or schema changes at a trust boundary. T-04-01, T-04-02, T-04-29 and T-04-30 mitigations are implemented and covered by `tests/sync-isolation.test.ts`. No packages were installed.

## Self-Check: PASSED

- Files: src/sync/registry.ts, runtime.ts, store.ts, engine.ts, status.ts, src/connectors/types.ts, src/db/db.ts, tests/sync-isolation.test.ts, tests/reddit-untouched.test.ts all present.
- Commits eb26616, ecfc11a, 9b1fbb8, 84cd59f, c25fc53, e2fb87c are ancestors of HEAD.
