---
phase: 02-reddit-sync-end-to-end
plan: 01
subsystem: database
tags: [dexie, indexeddb, sync, connectors, vitest]

requires:
  - phase: 01-foundation
    provides: Dexie v1 schema (items, meta), seedDemo/removeDemo, bumpSeq pattern
provides:
  - Shared connector contract types (ErrorKind, RawResponse, Transport, NormalizedItem, Page, ConnectorError, Connector)
  - Dexie v2 with syncState table and [platform+isDemo] index, widened Item, SyncStateRow
  - Exported bumpSeq
  - Page store (getSyncState, upsertSyncState, mergeItems, commitPage) committing items, job cursor and meta.seq atomically
  - zod version decision for 02-02 (4.4.3, not 4.6.7)
affects: [02-02, 02-03, 02-05, 02-07]

actuals:
  tokens: 9500
  tasks: 3
  commits: 2

tech-stack:
  added: []
  patterns:
    - "One rw Dexie transaction over items, syncState and meta per page; only Dexie calls awaited inside"
    - "Test-only throw seam (seam.afterMerge) mirroring seedDemo's afterChunk"

key-files:
  created:
    - src/connectors/types.ts
    - src/sync/store.ts
    - tests/sync-store.test.ts
  modified:
    - src/db/db.ts
    - src/db/items.ts
    - tests/db.test.ts

key-decisions:
  - "Dexie v2 has no upgrade function and no versionchange handler; version(1) is untouched"
  - "mergeItems keeps stored text when incoming text is empty (never degrade)"
  - "zod 4.6.7 rejected by the user; 4.4.3 approved for exact-pinned install in 02-02"

patterns-established:
  - "Known rows keep savedOrder, sortDate, dateKind and isDemo as first written; other fields refresh from incoming data"

requirements-completed: [CONN-06, SYNC-06]

coverage:
  - id: D1
    description: "A normalised page, its job cursor and meta.seq commit in one transaction, idempotently, with no text degradation, and an aborted commit leaves everything unchanged"
    requirement: "CONN-06"
    verification:
      - kind: unit
        ref: "tests/sync-store.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Phase 1 demo data survives the Dexie v1 to v2 upgrade; real and demo rows stay independent"
    requirement: "SYNC-06"
    verification:
      - kind: unit
        ref: "tests/db.test.ts#Dexie v1 to v2 upgrade"
        status: pass
    human_judgment: false

plan_head_before: b32546cd6a3148f75bf5bbabcd2a0f1853578f82
plan_head_after: e8bfc08fee2ef4a348a5eb5682fb701fd1b1dbee
duration: 20min
completed: 2026-11-01
status: complete
---

# Phase 2 Plan 01: Page Store and Dexie v2 Summary

**Atomic page commit (items, job cursor and reindex counter in one Dexie rw transaction) on a Dexie v2 schema that keeps Phase 1 data, plus the shared connector contract types.**

## Performance

- **Duration:** about 20 min
- **Tasks:** 3 of 3 (Task 3 was the human gate)
- **Files modified:** 6

## Accomplishments

- `commitPage` writes a page's items, the job's cursor/pageIndex/itemsSeen and `meta.seq` in a single transaction. Committing the same page twice yields no duplicates and `seq` +1 per commit. An abort mid-transaction leaves items, cursor and `seq` unchanged.
- New rows get `isDemo 0`, `lastSeenAt`, `stillListed true` and `savedOrder = -(pageIndex*100 + indexInPage)`. Known rows keep their `savedOrder` and keep stored text when incoming text is empty.
- Dexie v2 adds `syncState` and `[platform+isDemo]`. A database created at v1 with demo items reopens through v2 with every item intact and an empty `syncState`. `removeDemo` never touches `isDemo 0` rows.
- `pnpm check` passes (lint, typecheck, 93 tests).

## Task Commits

1. Task 1 (tracer): atomic page commit, Dexie v2, connector types - `3b20a24`
2. Task 2: v1 to v2 upgrade and real/demo independence tests - `e8bfc08`
3. Task 3: zod legitimacy gate - no commit (verification only); outcome recorded below

## zod approval

Task 3 gate (blocking-human, not auto-approved). The user's replies, recorded verbatim:

- Q1 "Do you approve the exact-pinned install of zod 4.6.7 in 02-02?" -> "Reject — use older version"
- Q2 "Which older zod version should 02-02 pin exactly instead of 4.6.7?" -> "4.4.3 (Recommended)" (published 2026-05-04)

**Outcome: zod 4.6.7 is REJECTED. zod 4.4.3 is APPROVED for `pnpm add zod@4.4.3 --save-exact` in 02-02. 02-02 must not install 4.6.7.**

Registry facts the orchestrator showed the user for 4.4.3: maintainer colinhacks, repository github.com/colinhacks/zod, no install scripts.

Note for 02-02: the plan text and CLAUDE.md stack table name zod 4.6.7; the user's decision above supersedes them. 02-02's Task 1 approval check should look for 4.4.3.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] `-0` savedOrder on page 0**
- **Found during:** Task 1 (tests)
- **Issue:** `-(job.pageIndex * 100)` evaluates to `-0` at page 0, which fails `Object.is` comparisons and is stored as `-0`.
- **Fix:** `orderBase: 0 - job.pageIndex * 100` in `commitPage`.
- **Files modified:** src/sync/store.ts
- **Commit:** 3b20a24

### Additions beyond the literal plan text

- `upsertSyncState` runs in its own rw transaction and creates a default disconnected row (`connected: false`, `firstImportDone: false`, `skipped: 0`) if none exists; `commitPage` fills the same defaults when no row exists.
- `mergeItems` refreshes `author`, `context`, `title`, `url`, `kind` and `nsfw` on known rows (with fall back to the stored value when incoming is undefined). `savedOrder`, `sortDate`, `dateKind`, `isDemo` stay as first written.
- Task 2's three tests passed on first run because the Task 1 schema already satisfied them, so no RED phase was observed and `src/db/db.ts` needed no change in Task 2.
- The worktree had no `node_modules`; `pnpm install --frozen-lockfile` installed lockfile dependencies only (no new package).

## Note for the orchestrator (MVP mode)

The ROADMAP Goal for this phase is not written as a user story, and none was invented in this plan (as flagged in the plan objective).

## Known Stubs

None.

## Threat Flags

None. T-02-01 and T-02-02 are mitigated by the tests above; T-02-SC is resolved by the gate (4.6.7 rejected, 4.4.3 approved).

## Self-Check: PASSED

- FOUND: src/connectors/types.ts, src/sync/store.ts, tests/sync-store.test.ts
- FOUND commits: 3b20a24, e8bfc08
