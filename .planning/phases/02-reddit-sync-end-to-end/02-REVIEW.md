---
phase: 02-reddit-sync-end-to-end
reviewed: 2026-11-01T00:00:00Z
depth: standard
files_reviewed: 66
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
  - tests/sync-disconnect.test.ts
  - tests/sync-engine.test.ts
  - tests/sync-store.test.ts
  - tests/transport-fallback.test.ts
  - tests/transport-tab.test.ts
  - tests/transport.test.ts
  - wxt.config.ts
findings:
  critical: 1
  warning: 7
  info: 4
  total: 12
status: issues_found
---

# Phase 2: Code Review Report

**Reviewed:** 2026-11-01
**Depth:** standard
**Files Reviewed:** 66
**Status:** issues_found

## Summary

Review was concentrated on the production source (`src/sync/*`, `src/connectors/*`, `src/db/*`, `src/entrypoints/background.ts`, the Platforms sheet and disconnect components). Tests, e2e specs, `KitchenSink.tsx`, `App.tsx`, the shadcn `ui/*` primitives and the result list/row components were only skimmed (not line-audited) because of review budget; treat them as lightly covered.

The architecture is solid: read-only transport with an origin and path allowlist, atomic page commit with the `connected` re-check inside the transaction, lease compare-and-set, zod validation at the connector boundary, test hooks gated on `MODE` and verified by `assert-build.mjs`, committed fixtures are sanitized. The main defect is that real network failures never reach the `network` error kind, which defeats the resilience design for the most common failure (offline or flaky connection). Remaining items are robustness and silent-failure issues.

## Critical Issues

### CR-01: Network failures and request timeouts are recorded as `unknown`, which permanently stops automatic sync

**File:** `src/sync/engine.ts:145-156` (also `src/sync/runtime.ts:105-115`, `src/sync/transport-fetch.ts:24-32`, `src/sync/transport-fallback.ts:26-33`)
**Issue:** `fetch()` rejects with a `TypeError` when offline or on DNS/connection failure, and `AbortSignal.timeout()` rejects with a `TimeoutError` `DOMException`. Neither is a `ConnectorError`, and nothing along the chain converts them. In production the transport is `sw-fetch+tab`: the primary throws `TypeError`, the tab fallback throws `ConnectorError('network','no-reddit-tab')`, and `createFallbackTransport` rethrows the original `TypeError`. The engine catch then maps every non-`ConnectorError` to `'unknown'` (line 149). In `recordError`, `unknown` increments `consecutiveUnknown` and after 3 non-user failures sets no backoff, and `isAutoRetryStopped` then makes alarms and startup skip the platform until the user clicks Sync. A laptop waking before Wi-Fi is up (alarms fire on wake) can burn the three allowed failures and silently stop syncing. The UI also shows "Something went wrong" plus the header attention icon instead of the intended "Diggit couldn't reach Reddit ... will try again at {time}" copy, which is never produced for real outages. The `connectPlatform` catch has the same mapping. Unit tests pass because they inject `ConnectorError` directly.
**Fix:** Classify in one place and use it in both catch sites, for example in the engine and `connectPlatform`:
```ts
function toKind(error: unknown): ErrorKind {
  if (error instanceof ConnectorError) return error.kind;
  if (error instanceof TypeError) return 'network'; // fetch network failure
  if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) return 'network';
  return 'unknown';
}
```
Alternatively wrap `fetch(...)` in `createFetchTransport` and throw `new ConnectorError('network', ...)`, so the connector contract is honoured at the source. Add an engine test where the transport rejects with `new TypeError('Failed to fetch')` and expect `error.kind === 'network'` with a backoff.

## Warnings

### WR-01: `lightenMarkdown` has quadratic regex behaviour on hostile or odd input, contrary to its stated bound

**File:** `src/connectors/reddit/normalize.ts:26`
**Issue:** `/!?\[([^\]]*)\]\([^)]*\)/g` is unbounded. For an input of many `[` (or `[x](`) with no closing, every start position scans to the end of the 50,000-char slice and then backtracks, so cost is O(n^2) (about 10^9 steps for 40k chars, which Reddit selftext allows). This runs in the service worker for every child, so one crafted saved post can stall the sync (and the worker) for seconds. The comment on `MAX_RAW_CHARS` claims a hostile body "cannot cost much".
**Fix:** Bound the quantifiers and exclude newlines, e.g. `/!?\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/g`, and add a test with 40k `[` characters asserting it completes quickly.

### WR-02: Page `skipped` count is computed but never persisted (SYNC-05 counting is dead)

**File:** `src/sync/store.ts:170-230` (writer missing), `src/db/db.ts:65`, `src/connectors/types.ts:51-52`
**Issue:** The connector returns `Page.skipped` and `childCount`, and `SyncStateRow.skipped` exists, but `commitPage` never reads `page.skipped`; the row field is only ever initialised to 0. Items skipped as unknown kind or invalid are therefore invisible, and the "counted" requirement in the comments cannot be surfaced.
**Fix:** In `commitPage`, set `skipped: (job.pageIndex === 0 ? 0 : current.skipped) + page.skipped` (or accumulate on the job), reset it at job start, and cover it with a store test.

### WR-03: Failed connect is silent; UI shows plain "Not connected" and a misleading "declined" state on message errors

**File:** `src/components/platforms-sheet.tsx:46-56` (with `src/sync/runtime.ts:104-116`)
**Issue:** After the permission is granted, `sync.connect` can return `{ ok: false }` (logged out, 429, schema change, network). `connect()` ignores `ok: false`: no toast, and the row stays `connected: false`, which `deriveStatus` renders as "Not connected" because it never looks at `row.error` for a disconnected row. The user gets no hint they need to log in. Separately, the `catch` (for example the service worker failing to respond) sets `declined = true`, showing "Diggit needs access to reddit.com ... Nothing was connected", which is wrong because access was granted. The granted permission also stays held after a failed connect.
**Fix:** On `ok: false`, `notify` a reason derived from the row error kind (or surface `row.error` in `deriveStatus` for disconnected rows); only set `declined` when `permissions.request` resolved false; consider `browser.permissions.remove` on a failed first connect.

### WR-04: Disconnect can be undone by an in-flight slice (ghost job on a disconnected row)

**File:** `src/sync/engine.ts:103-106, 120, 93`; `src/sync/store.ts:19-36`
**Issue:** `upsertSyncState` is an unconditional merge and does not check `connected`. If `disconnect()` lands between the engine's `signal.aborted` check and these writes (for example right after `getPage` resolves in the empty-past-start branch at line 120, or the account-switch write at 103), the engine rewrites `job` / `accountName` / `lastRequestAt` onto the freshly cleared, disconnected row. `commitPage` guards against this correctly; these three writes do not. The ghost job is later overwritten on reconnect, but the row can transiently carry stale state and `resumeIfNeeded` (guarded by `connected`) is the only protection.
**Fix:** Route these writes through a `connected`-guarded helper (read `connected` inside the same transaction and no-op when false), or re-check `signal.aborted` immediately before each write.

### WR-05: Lease is not renewed while waiting, so a slow iteration can outlive its 45 s lease

**File:** `src/sync/engine.ts:69-71, 87-113`; `src/sync/store.ts:198-202`
**Issue:** The lease is only renewed inside `commitPage`. One iteration can spend up to 5 s pacing + 20 s `account()` (first iteration) + 20 s `getPage` = 45 s before its first commit, equal to `leaseMs`. The budget check happens only at the loop top, so a slice can also run well past `budgetMs`. If the lease expires, a second runner (alarm, manual sync) can acquire it for the same platform and both walk the same job and cursor.
**Fix:** Renew the lease before each network request (cheap CAS in `acquireLease` with the same holder), or set `leaseMs` to at least `pacing.maxMs + 2 * REQUEST_TIMEOUT_MS + margin`.

### WR-06: `connectPlatform` has no timeout, leaves stale failure markers, and fires un-caught background promises

**File:** `src/sync/runtime.ts:101-128, 147`
**Issue:** (a) `connector.account(controller.signal)` uses a controller that is never aborted and has no timeout; a hung Reddit request leaves the Connect button on "Connecting..." indefinitely (the sheet awaits the message). (b) A failed connect writes `backoff`/`consecutive403`/`error` onto a not-connected row; a later successful connect only resets `error`, so those counters and an old `backoff` carry into the first sync (the 403-block escalation can trigger sooner than intended). (c) `void runPlatform(...)` (lines 128, 147) and `runPlatformSlice`'s `buildConnector`/`getSyncState` have no `.catch`, so any failure there is an unhandled rejection with no recorded state.
**Fix:** Use `AbortSignal.timeout(20_000)` in connect; spread the same idle-marker reset used by `disconnectPlatform` (export `IDLE_MARKERS`) in the connect upsert; append `.catch(() => undefined)` or log to the `void` call sites.

### WR-07: Sheet "Log in" adds a never-removed window focus listener that triggers a sync on any later focus

**File:** `src/components/platforms-sheet.tsx:63-67`
**Issue:** Each click on "Log in to Reddit" registers another `focus` listener (`once: true`) on `window` that is not cleaned up on unmount, so repeated clicks queue multiple `sync.run` messages, and the sync fires on the next focus whether or not the user logged in or the sheet is still open. A dropped `sendMessage` rejection is unhandled.
**Fix:** Keep one listener in a ref (remove the previous one before adding), remove it in the unmount cleanup, and append `.catch(() => undefined)` to the sends (also on `syncNow`).

## Info

### IN-01: `account()` and the first `getPage()` are sent back-to-back, bypassing pacing

**File:** `src/sync/engine.ts:93-114`
**Issue:** `lastRequestAt` is written once per loop iteration, but the first iteration makes two requests (me.json then saved.json) with no gap, and `connectPlatform` already called `account()` seconds earlier. This is at odds with the stated 2-5 s politeness pacing.
**Fix:** Apply the pacing wait before each network call, or skip the engine's `account()` when `row.accountName` was set within the last few minutes.

### IN-02: Store uses `Date.now()` while the engine uses the injected clock

**File:** `src/sync/store.ts:195`, compared in `markUnlisted` (`src/sync/store.ts:127`) against `job.startedAt` from the injected `now()`
**Issue:** `lastSeenAt` is stamped with `Date.now()` but compared with a `startedAt` produced by the injected clock; harmless in production, but fake-clock tests can silently mis-mark items.
**Fix:** Pass `now` into `commitPage` options and use it for `lastSeenAt`.

### IN-03: Silent error swallowing in the background entrypoint

**File:** `src/entrypoints/background.ts:24, 30`
**Issue:** `wake()` and the `permissions.onRemoved` handler end in `.catch(() => undefined)`, so a failing resume (for example a Dexie upgrade error) leaves no trace anywhere, which hurts diagnosing the "clearly reported" resilience criterion.
**Fix:** At least `console.error` the error (no payload data), or record an `unknown` error row.

### IN-04: "Check for updates" always reports "up to date" for `throttled`

**File:** `src/components/platforms-sheet.tsx:73-77`
**Issue:** `requestUpdateCheck` returns `throttled` when called too often, and a rejection is also mapped to "not found"; both show "Diggit is up to date", which can be false when a fix is actually pending.
**Fix:** Distinguish `throttled` and errors with a neutral message ("Couldn't check right now. Try again later.").

---

_Reviewed: 2026-11-01_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
