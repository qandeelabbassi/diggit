---
phase: 02-reddit-sync-end-to-end
reviewed: 2026-11-01T00:00:00Z
depth: standard
files_reviewed: 68
files_reviewed_list:
  - .gitignore
  - e2e/disconnect.spec.ts
  - e2e/fake-reddit-server.ts
  - e2e/platforms.spec.ts
  - e2e/reddit-rows.spec.ts
  - e2e/sink.spec.ts
  - e2e/spike-probe.spec.ts
  - e2e/sync-errors.spec.ts
  - e2e/sync-perf.spec.ts
  - e2e/sync.spec.ts
  - eslint.config.js
  - package.json
  - scripts/assert-build.mjs
  - scripts/sanitize-reddit-fixture.d.mts
  - scripts/sanitize-reddit-fixture.mjs
  - src/components/disconnect-dialog.tsx
  - src/components/platform-row.tsx
  - src/components/platforms-button.tsx
  - src/components/platforms-sheet.tsx
  - src/components/result-list.tsx
  - src/components/result-row.tsx
  - src/components/state-message.tsx
  - src/components/sync-indicator.tsx
  - src/components/ui/alert-dialog.tsx
  - src/components/ui/checkbox.tsx
  - src/components/ui/item.tsx
  - src/components/ui/separator.tsx
  - src/components/ui/sheet.tsx
  - src/connectors/reddit/classify.ts
  - src/connectors/reddit/index.ts
  - src/connectors/reddit/normalize.ts
  - src/connectors/reddit/schema.ts
  - src/connectors/types.ts
  - src/db/db.ts
  - src/db/items.ts
  - src/entrypoints/app/App.tsx
  - src/entrypoints/background.ts
  - src/entrypoints/kitchen-sink/KitchenSink.tsx
  - src/hooks/use-sync-status.ts
  - src/lib/dates.ts
  - src/lib/test-hooks.ts
  - src/messaging/protocol.ts
  - src/sync/backoff.ts
  - src/sync/engine.ts
  - src/sync/registry.ts
  - src/sync/runtime.ts
  - src/sync/spike-probe.ts
  - src/sync/status.ts
  - src/sync/store.ts
  - src/sync/transport-fallback.ts
  - src/sync/transport-fetch.ts
  - src/sync/transport-tab.ts
  - tests/backoff.test.ts
  - tests/dates.test.ts
  - tests/db.test.ts
  - tests/lint-rule.test.ts
  - tests/reddit-connector.test.ts
  - tests/sanitize-fixture.test.ts
  - tests/status.test.ts
  - tests/sync-connect.test.ts
  - tests/sync-disconnect.test.ts
  - tests/sync-engine.test.ts
  - tests/sync-runtime-alarm.test.ts
  - tests/sync-store.test.ts
  - tests/transport-fallback.test.ts
  - tests/transport-tab.test.ts
  - tests/transport.test.ts
  - wxt.config.ts
findings:
  critical: 0
  warning: 0
  info: 6
  total: 6
status: issues_found
---

# Phase 2: Code Review Report (third pass)

**Reviewed:** 2026-11-01
**Depth:** standard
**Files Reviewed:** 68
**Status:** issues_found

## Summary

This pass checks the three pass-2 fixes (commits c43c1d5, 6a39c93, ff98754). Line-level attention went to `src/connectors/types.ts`, `src/sync/runtime.ts`, `src/sync/engine.ts`, `src/sync/store.ts`, `src/sync/transport-fetch.ts`, `transport-tab.ts`, `transport-fallback.ts` and `background.ts`. `vitest run` passes (22 files, 351 tests). `tsc --noEmit` and `eslint src tests` are clean. Tests, e2e specs, `KitchenSink.tsx`, `App.tsx` and the shadcn `ui/*` primitives were only skimmed.

No Critical or Warning issues were found. The six Info items from the previous pass are all still present and unchanged.

### Verification of the pass-2 fixes

| Previous ID | Verdict | Notes |
|-------------|---------|-------|
| WR-01 (`toErrorKind`) | Correct | `types.ts:81-85` maps `ConnectorError` to its kind, a `TimeoutError` DOMException to `network`, and everything else to `unknown`. A bare `TypeError` is `unknown`. Connection failures are converted at the source. `transport-fetch.ts` wraps both the `fetch()` rejection and the `res.text()` body-read rejection. `transport-tab.ts` wraps tab query, script and no-result failures. The remaining plain `Error` ("Transport: blocked request") and a `TypeError` from `new URL()` correctly become `unknown`. An abort from a disconnect is rewrapped as `network` by the fetch transport, but both catch sites test `signal.aborted` first (`engine.ts:165`), and `connectPlatform` uses only `AbortSignal.timeout`. Covered by the new test at `tests/sync-engine.test.ts:303`. |
| WR-02 (`pauseUntil` / `recordError` guard) | Correct | `pauseUntil` (`store.ts:459-466`) reads the row, checks `connected` and reads `attempts` inside one `rw` transaction. It no longer creates a row. `engine.ts:160-161` maps `false` to `aborted`, and the runtime then sees no back-off and takes the clear branch. `recordError` takes `onlyIfConnected` and the engine catch passes it. `connectPlatform` leaves it off, which is right because the row is not connected yet. The `.catch(() => undefined)` on the engine's `recordError` only hides a failed write, not the original error, which is still returned. |
| WR-03 (alarm armed before the slice) | Correct | `runtime.ts:235` creates `RESUME_ALARM` after the three async resolvers and just before `runSlice`. The post-slice branches are mutually exclusive and ordered correctly: a future back-off sets a `when` alarm (unless `done`), `more` / `leased` set 0.5 min, and everything else clears. |

#### Shared-alarm clearing (`runtime.ts:211-219, 260-264`)

- A slice registers its controller in `running` synchronously in `runPlatform` (`runtime.ts:203`), before any `await`. A concurrent slice is therefore visible to `otherSlicesRunning()` from the moment it is called. The caller's own controller is still registered when the count is taken (it is removed in the `finally`), so `total - 1` is exactly "other slices". `Math.max(0, ...)` is only defensive.
- Slice A deciding to clear while slice B is registered but has not yet armed its alarm: A skips the clear, B arms its own alarm. If B were to register after A's clear call was issued, B's `create` is issued later still, because B first awaits `buildConnector`, `resolvePacing` and `resolveFailpoint`. The order of the two calls holds.
- Slice A ending `more` overwrites B's 1-min alarm with a 0.5-min one. Both are wake-ups, so this is fine.
- A slice that outlives the 1-min safety alarm (worst case roughly 25 s budget + 5 s pacing + two 20 s requests) triggers `wake`, and `resumeIfNeeded` sees the live lease, re-arms 0.5 min and continues. Harmless.
- Today only `reddit` is available, so the multi-slice case is hypothetical anyway. The logic is still correct for it.
- `running` and the `RESUME_ALARM` name are module state in one service worker. After a service worker restart the map is empty and a leftover alarm is simply handled by `wake`.

## Info

### IN-01: `account()` and the first `getPage()` are still sent back-to-back, so the pacing gap is not applied between them

**File:** `src/sync/engine.ts:102-130`
**Issue:** `lastRequestAt` is written once per iteration, before both requests. In the first iteration `me.json` and `saved.json` go out with only a lease write between them, and `connectPlatform` already called `account()` moments earlier. The next iteration's gap is measured from the start of the previous iteration rather than from the end of its last request, so a slow response shortens the effective politeness gap. This contradicts the 2-5 s pacing the engine states.
**Fix:** Write `lastRequestAt` after each network call returns, and apply the wait before each call (or skip the engine's `account()` when `row.accountName` was confirmed recently).

### IN-02: Store stamps `lastSeenAt` with `Date.now()` while jobs use the injected clock

**File:** `src/sync/store.ts:212` (compared in `markUnlisted`, `src/sync/store.ts:144`, with `job.startedAt`)
**Issue:** `mergeItems` is called with `now: Date.now()`, but `job.startedAt` comes from the engine's injected `now()`. Harmless in production. Under a fake clock, items can be wrongly marked unlisted or wrongly kept listed.
**Fix:** Pass `now` through `commitPage` options and use it for `lastSeenAt`.

### IN-03: Silent error swallowing in the background entrypoint

**File:** `src/entrypoints/background.ts:24`, `src/entrypoints/background.ts:30`
**Issue:** `wake()` and the `permissions.onRemoved` handler end in `.catch(() => undefined)`. A failing resume (for example a Dexie upgrade error or `buildConnector` throwing) leaves no trace anywhere. `runInBackground` logs the error name, so this is inconsistent.
**Fix:** Log `error instanceof Error ? error.name : 'unknown'` in both handlers, as `runInBackground` does.

### IN-04: "Check for updates" reports "up to date" for throttled and failed checks

**File:** `src/components/platforms-sheet.tsx:103-112`
**Issue:** `requestUpdateCheck` returns `throttled` when called too often, and a rejection is mapped to `false` too. Both show "Diggit is up to date. A fix for Reddit isn't released yet.", which can be false when a fix is actually pending.
**Fix:** Branch on `result.status === 'throttled'` and on the rejection, and show a neutral "Couldn't check right now. Try again later."

### IN-05: `commitPage` does not verify that the committing slice still owns the job

**File:** `src/sync/store.ts:200-248`
**Issue:** Inside the transaction `commitPage` checks only `current.connected`. It does not compare `current.job?.id` with `job.id`, nor the lease holder. After a disconnect followed by a quick reconnect, a slice that already holds a fetched page could write its stale `advanced` job over the freshly created backfill job. The window is very small (disconnect aborts the slice, and a reconnect needs a permission prompt), so this is hardening rather than a live bug.
**Fix:** Add `if (current.job?.id !== job.id) return;` next to the `connected` check (the job id is already unique per job).

### IN-06: `SyncStateRow.skipped` is persisted but never read, and an incremental walk overwrites the full-import count

**File:** `src/sync/store.ts:236`, `src/db/db.ts:65`
**Issue:** No UI or status code reads `skipped` (a grep of `src` outside the connectors finds only writers and the type), so SYNC-05's "counted" requirement is still not visible to anyone. Because the count resets on `pageIndex === 0`, each incremental sync replaces the number from the full import with the (usually zero) count of the latest walk.
**Fix:** Either surface it in the status fine print (and decide which walk it describes), or document it as diagnostics-only and keep a separate lifetime counter.

---

_Reviewed: 2026-11-01_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
