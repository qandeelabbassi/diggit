---
phase: 02-reddit-sync-end-to-end
fixed_at: 2026-11-01T21:55:00Z
review_path: .planning/phases/02-reddit-sync-end-to-end/02-REVIEW.md
iteration: 2
findings_in_scope: 3
fixed: 3
skipped: 0
status: all_fixed
---

# Phase 2: Code Review Fix Report

**Fixed at:** 2026-11-01
**Source review:** .planning/phases/02-reddit-sync-end-to-end/02-REVIEW.md
**Iteration:** 2

**Summary:**
- Findings in scope: 3 (Critical and Warning only; the 6 Info findings were out of scope)
- Fixed: 3
- Skipped: 0

**Verification:** run in the main checkout on `main` (no worktree). `pnpm check` passes: eslint clean, `tsc --noEmit` clean, vitest 22 files / 351 tests passing (342 before this iteration).

## Fixed Issues

### WR-01: `toErrorKind` classifies every `TypeError` as `network`

**Files modified:** `src/connectors/types.ts`, `src/sync/transport-fetch.ts`, `tests/sync-engine.test.ts`, `tests/transport.test.ts`
**Commit:** c43c1d5
**Applied fix:** `toErrorKind` now returns the `ConnectorError` kind, `network` for a `TimeoutError` DOMException only, and `unknown` for everything else (a bare `TypeError` and an `AbortError` no longer map to `network`). The fetch transport now converts every rejection of `fetch()` and of the body read into `ConnectorError('network')` at the source, so offline and DNS failures still back off. Tests: the old "raw TypeError is network" engine test now asserts a transport `ConnectorError('network')` backs off, a new test asserts an ordinary connector `TypeError` records `unknown` (count 1), and a new transport test covers a body-read failure. Logic change, so flagged: requires human verification.

### WR-02: Two bookkeeping writes can still land on a disconnected row

**Files modified:** `src/sync/store.ts`, `src/sync/engine.ts`, `tests/sync-store.test.ts`
**Commit:** 6a39c93
**Applied fix:** `pauseUntil` now reads the row inside its transaction, writes only when the platform is `connected` (it no longer creates a row), carries the attempt count over, and returns whether it wrote; the engine ends the slice `aborted` when the write is refused. `recordError` gained an `onlyIfConnected` option (it returns `undefined` and writes nothing when the row is not connected), which the engine's catch path sets. Connect-time failures in `runtime.ts` leave it off because the row is not connected yet. Four new store tests cover both guards. Logic change, so flagged: requires human verification.

### WR-03: No wake-up armed while a slice runs

**Files modified:** `src/sync/runtime.ts`, `tests/sync-runtime-alarm.test.ts` (new)
**Commit:** ff98754
**Applied fix:** `runPlatformSlice` creates `RESUME_ALARM` (1 minute) before `runSlice`. After the slice, the existing back-off and `more`/`leased` branches replace it as before; on any other end (`done`, `aborted`, `error` without a back-off) the alarm is cleared, but only when no other slice in this service worker is running, since the alarm name is shared. New test file asserts the alarm exists before the first request, is cleared on `done`, and stays armed on `more`. Logic change, so flagged: requires human verification.

---

_Fixed: 2026-11-01_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 2_
