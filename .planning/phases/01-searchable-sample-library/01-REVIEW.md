---
phase: 01-searchable-sample-library
reviewed: 2026-11-01T00:00:00Z
depth: standard
files_reviewed: 62
files_reviewed_list:
  - .gitignore
  - .nvmrc
  - components.json
  - e2e/fixtures.ts
  - e2e/infra.spec.ts
  - e2e/perf.spec.ts
  - e2e/results.spec.ts
  - e2e/search.spec.ts
  - e2e/sink.spec.ts
  - e2e/skeleton.spec.ts
  - e2e/theme-demo.spec.ts
  - eslint.config.js
  - package.json
  - playwright.config.ts
  - public/theme-init.js
  - scripts/assert-build.mjs
  - scripts/render-icons.mjs
  - src/assets/style.css
  - src/components/demo-switch.tsx
  - src/components/header.tsx
  - src/components/pickaxe-mark.tsx
  - src/components/result-list.tsx
  - src/components/result-row.tsx
  - src/components/sample-item-view.tsx
  - src/components/search-field.tsx
  - src/components/state-message.tsx
  - src/components/status-line.tsx
  - src/components/theme-control.tsx
  - src/components/ui/*.tsx
  - src/db/db.ts
  - src/db/items.ts
  - src/demo/generator.ts
  - src/demo/standard-library.ts
  - src/entrypoints/app/App.tsx
  - src/entrypoints/app/index.html
  - src/entrypoints/app/main.tsx
  - src/entrypoints/background.ts
  - src/entrypoints/kitchen-sink/KitchenSink.tsx
  - src/entrypoints/kitchen-sink/index.html
  - src/entrypoints/kitchen-sink/main.tsx
  - src/entrypoints/offscreen/index.html
  - src/entrypoints/offscreen/main.ts
  - src/hooks/use-browse-ids.ts
  - src/hooks/use-route.ts
  - src/hooks/use-rows.ts
  - src/hooks/use-search.ts
  - src/hooks/use-theme.ts
  - src/lib/dates.ts
  - src/lib/format.ts
  - src/lib/highlight.tsx
  - src/lib/notify.ts
  - src/lib/safe-href.ts
  - src/lib/snippet.ts
  - src/lib/test-hooks.ts
  - src/lib/utils.ts
  - src/messaging/protocol.ts
  - src/search/engine.ts
  - src/search/search.worker.ts
  - src/search/tokenize.ts
  - tests/*.test.ts
  - tsconfig.json
  - vitest.config.ts
  - wxt.config.ts
findings:
  critical: 1
  warning: 4
  info: 6
  total: 11
status: issues_found
---

# Phase 1: Code Review Report

**Reviewed:** 2026-11-01
**Depth:** standard
**Files Reviewed:** 62 (shadcn-owned `components/ui/*`, kitchen sink, KitchenSink/e2e specs, `style.css`, `pickaxe-mark.tsx`, `render-icons.mjs` and the unit tests were skimmed or reviewed lightly)

## Summary

The phase is well structured. Message handlers verify `sender.id`. Test hooks are gated on `import.meta.env.MODE` and asserted absent from production builds. `safeHref` limits hrefs to the app's own sample pages and https. The seed runs as a single transaction. Highlighting is built from React elements, not HTML strings.

The main defect is in the search worker's error handling. One rejected `reconcile()` permanently wedges the index. Because the offscreen bridge never rejects or times out, the UI then waits on "Getting search ready..." with no error shown. That conflicts with the "connector failures are isolated and clearly reported" resilience constraint. Secondary issues are stale index content for re-used ids, error and stale-response state in `useSearch` that is not reset, a component-state leak across virtualized rows, and a user-visible "1 weeks ago" grammar bug that a unit test locks in.

No security vulnerabilities were found. There are no hardcoded secrets, no `innerHTML`, and no injection paths. Permissions are exactly `offscreen`, `storage` and `unlimitedStorage`.

## Critical Issues

### CR-01: A single failed `reconcile()` permanently wedges search and surfaces no error

**File:** `src/search/search.worker.ts:19-39,75-79` (also `src/entrypoints/offscreen/main.ts:12-28`)
**Issue:**
- `reconcile()` appends to a shared promise chain: `chain = chain.then(async () => {...}); return chain;`. If any step throws (Dexie `primaryKeys`/`bulkGet` error, `engine.add` throwing, quota or transient IDB failure), `chain` becomes a permanently rejected promise. Every later `chain.then(...)` skips its callback, so no later `reconcile()` ever runs again. The index never catches up, even after the underlying fault clears.
- The boot path `void reconcile().then(() => { ready = true; postMessage({kind:'ready'}); liveQuery(...).subscribe(...) })` has no rejection handler. If the first reconcile fails, `ready` is never posted, so the `liveQuery` subscription is never created. In `offscreen/main.ts` every `search.query` does `await booted`, which never resolves, so the query hangs forever.
- `requestReconcile()` also calls `void reconcile()` with no catch. `liveQuery(...).subscribe({ next })` has no `error` callback, so a Dexie live-query error silently ends change tracking.
- `offscreen/main.ts` `call()` returns a promise that can only resolve. There is no `worker.onerror`/`onmessageerror` handling and no timeout. A crashed or failed-to-load Worker leaves every `pending` entry unresolved.
- Result: `useSearch` never sees `failed`. `search.status` still answers (it does not await `booted`), but `seq` stays below `pageSeq`, so the UI sits permanently in `building` ("Getting search ready...") instead of the designed error state.

**Fix:**
```ts
// search.worker.ts
function reconcile(): Promise<void> {
  const run = chain.then(async () => { /* ...existing body... */ });
  chain = run.catch(() => {});      // a failure must not poison later runs
  return run;                        // callers still see the failure
}

function requestReconcile(): void {
  if (held) { queued = true; return; }
  reconcile().catch((error) => scope.postMessage({ kind: 'failed', error: String(error) }));
}

reconcile()
  .then(() => { ready = true; scope.postMessage({ kind: 'ready' }); })
  .catch((error) => scope.postMessage({ kind: 'failed', error: String(error) }))
  .finally(() =>
    liveQuery(() => db.meta.get('seq')).subscribe({
      next: requestReconcile,
      error: (error) => scope.postMessage({ kind: 'failed', error: String(error) }),
    }));
```
In `offscreen/main.ts`, handle `kind === 'failed'` and `worker.onerror` by rejecting `booted` and every pending call. Add a timeout to `call()`. `search.query` and `search.status` can then reject, which `useSearch` already maps to the error view.

## Warnings

### WR-01: Index reconciliation compares ids only, so changed content under an existing id is never re-indexed

**File:** `src/search/search.worker.ts:23-35`, `src/search/engine.ts:38-45`
**Issue:**
- `reconcile()` adds `keys` not in `indexed` and removes ids that disappeared. A row whose id exists in both the DB and the index is never refreshed.
- `engine.add` also skips any id the index already has (`if (this.ms.has(item.id)) continue;`).
- Re-seeding the demo library regenerates identical ids (`x:demo-01`..., `*:demo-gNNNNN`) with a new `now`, so `sortDate` changes. The `sortDate` stored in the index (the search tie-break) goes stale.
- If the seed or remove happens between two reconcile passes, the removed and re-added rows are coalesced and nothing is updated.
- The same flaw will silently drop any edited text or title in Phase 2 when connectors re-sync items.

**Fix:** On seed or remove, make reconcile remove-then-add for all rows touched, or track a per-item version/hash. For example, store `[id, sortDate]` in the `indexed` map and treat a mismatch as changed. Alternatively, bump a library "generation" counter in `meta` and rebuild the index when it changes.

### WR-02: `useSearch` never clears its `failed` flag or stale response when the query is emptied

**File:** `src/hooks/use-search.ts:79-104`, `src/entrypoints/app/App.tsx:93`
**Issue:**
- `failed` is reset only inside a successful response. If a search fails, then the user clears the field, `status` is still `'error'` (the `failed` check precedes the `trimmed === ''` check). `App` shows the full-page error state in browse mode, hiding the list that browse could still show.
- `response` state is not cleared on an empty query. After "abc", clear, then "x", the hook returns the old "abc" response with `status: 'ready'` until the new reply arrives. For about one round trip the UI shows "N results for 'x'" and highlights the old terms. If the new query fails or is slow, the stale results persist.

**Fix:**
```ts
if (trimmed === '') {
  latest.current += 1;
  setFailed(false);
  setResponse(null);
  return;
}
// and when a new non-empty query starts, setFailed(false) (and optionally keep response only if intentional)
```

### WR-03: Per-row component state leaks between items because virtual rows are keyed by index

**File:** `src/components/result-list.tsx:81`, `src/components/result-row.tsx:41-43`
**Issue:**
- `key={virtualRow.key}` is the row index. When `ids` changes (new query, library change), React reuses the `ResultRow` and `MediaSlot` at the same index for a different item.
- `MediaSlot` holds `failed` state. Once one thumbnail errors, every later item rendered at that index shows the grey placeholder instead of its own thumbnail.
- The demo thumbnails are local SVGs, so this is rare now. It will bite once real remote thumbnails are used.

**Fix:** Key by item identity, for example `<MediaSlot key={item.id} media={item.media} />`, or key the whole `ResultRow` by `item?.id ?? virtualRow.index`.

### WR-04: Relative dates render "1 weeks ago", and rounding mislabels recent items

**File:** `src/lib/dates.ts:11-18` (locked in by `tests/dates.test.ts:27-30`)
**Issue:**
- `Math.round(days / 7)` yields 1 for 7-10 days, so users see "Saved 1 weeks ago". This is a user-visible grammar bug. The test asserts the wrong string "exactly as the sketch does".
- `Math.round((now - sortDate) / DAY_MS)` rounds elapsed time instead of using calendar or whole days. A post from 13 hours ago reads "yesterday", and 36 hours ago reads "2 days ago". The doc comment says "whole days".

**Fix:**
```ts
const days = Math.floor((now - sortDate) / DAY_MS);
...
const weeks = Math.round(days / 7);
return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} ago`;
```
Update the test expectation for 7 and 10 days to "1 week ago". Note that `Math.floor` changes the boundary, so adjust the other boundaries and tests accordingly.

## Info

### IN-01: Enter and `aria-activedescendant` can target a row that is not in the DOM

**File:** `src/entrypoints/app/App.tsx:153-156,242`
**Issue:** The list is virtualized and rows are DOM-only when visible or in overscan. If the user arrow-selects, then wheel-scrolls far away, `document.getElementById(optionId(...))?.click()` silently does nothing on Enter. `aria-activedescendant` also points at a non-existent id, which is an invalid ARIA reference.
**Fix:** On Enter, call `listRef.current?.scrollToIndex(selected)` and activate on the next frame. Alternatively, open the URL for `ids[selected]` directly via `window.open(safeHref(...))`. Omit `aria-activedescendant` when the row is not rendered.

### IN-02: `useRows` discards its whole cache on every new `ids` array

**File:** `src/hooks/use-rows.ts:23-25`
**Issue:** Every search response and every browse live-query emission produces a new `ids` array, so all visible rows flash back to skeletons until `bulkGet` returns, per keystroke. Items are immutable per id for a given seq. Caching rows by id across `ids` changes would remove the flicker.
**Fix:** Keep one `Map<string, Item>` per seq (clear it when `meta.seq` changes) and key only the `requested` set to the current `ids`.

### IN-03: The error view's copy is wrong for search failures and hides the browsable library

**File:** `src/components/state-message.tsx:99-116`, `src/entrypoints/app/App.tsx:93,254`
**Issue:** `view = 'error'` is chosen for both `dbFailed` and `search.status === 'error'`. The message says "Diggit couldn't open its local library... turn Demo library off and on". For a search-transport failure the library is fine, and the user could still browse.
**Fix:** Separate the two cases. Show an inline "Search isn't available" alert above the browse list for search failures and keep the list.

### IN-04: Minor robustness gaps in the service worker

**File:** `src/entrypoints/background.ts:8-28,44`
**Issue:**
- Two concurrent `ensureOffscreen()` calls that share the in-flight `creating` promise both return `{ created: true }`. Only the first created the document.
- `browser.action.onClicked.addListener(() => void openApp())` leaves a rejection from `tabs.update`/`windows.update` unhandled.

**Fix:** Return `true` only for the caller that set `creating`. Add `.catch(() => browser.tabs.create({ url }))` in the click handler.

### IN-05: UTF-16 slicing can produce lone surrogates in `snippet` and `echoQuery`

**File:** `src/lib/snippet.ts:32`, `src/lib/format.ts:12-14`
**Issue:**
- `text.slice(start, start + MAX_LENGTH)` and `q.slice(0, 60)` can cut an emoji in half. The demo data deliberately contains 🚀, so this is a realistic input.
- `snippet` can also place a match beyond the 320-character window if no space precedes the match, for example after a very long unbroken token. The match then is not visible.

**Fix:** Slice with `Array.from(text).slice(...)` or check `isWellFormed`/trim a trailing high surrogate. Clamp `start` so the matched token stays inside the window.

### IN-06: Relative dates freeze at mount, and one e2e spec uses a fixed sleep

**File:** `src/components/result-list.tsx:35`, `e2e/theme-demo.spec.ts:129`
**Issue:**
- `const [now] = useState(() => Date.now())` means relative labels never advance in a long-lived tab. "today" stays "today" past midnight until a reload.
- `page.waitForTimeout(200)` is a flaky-pattern wait. `perf.spec.ts:108` also asserts a p95 frame time under 20 ms, which depends on the runner's hardware.

**Fix:** Refresh `now` on an interval (once a minute) or on `visibilitychange`. Replace the fixed sleep with a state-based assertion (`expect.poll`/`waitFor`). Treat the p95 threshold as a soft or CI-tuned budget.

---

_Reviewed: 2026-11-01_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
