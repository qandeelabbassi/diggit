---
phase: 06-quick-search-palette
reviewed: 2026-12-06T00:00:00Z
depth: standard
files_reviewed: 49
files_reviewed_list:
  - .github/workflows/update-snapshots.yml
  - e2e/palette-fixtures.ts
  - e2e/palette-hostile.spec.ts
  - e2e/palette-perf.spec.ts
  - e2e/palette-popup.spec.ts
  - e2e/palette-visual.spec.ts
  - e2e/palette.spec.ts
  - e2e/shortcut.spec.ts
  - e2e/sink-palette.spec.ts
  - eslint.config.js
  - public/palette-host.js
  - public/theme-init-palette.js
  - scripts/assert-build.mjs
  - src/components/palette/palette-footer.tsx
  - src/components/palette/palette-row.tsx
  - src/components/palette/palette.tsx
  - src/components/result-row.tsx
  - src/components/search-field.tsx
  - src/components/shortcut-hint.tsx
  - src/components/status-line.tsx
  - src/components/ui/dialog.tsx
  - src/components/ui/popover.tsx
  - src/entrypoints/app/App.tsx
  - src/entrypoints/background.ts
  - src/entrypoints/kitchen-sink/KitchenSink.tsx
  - src/entrypoints/kitchen-sink/Phase6Sink.tsx
  - src/entrypoints/palette-popup/index.html
  - src/entrypoints/palette-popup/main.tsx
  - src/entrypoints/palette/index.html
  - src/entrypoints/palette/main.tsx
  - src/hooks/use-recent-ids.ts
  - src/hooks/use-route.ts
  - src/hooks/use-shortcut.ts
  - src/hooks/use-sync-status.ts
  - src/lib/app-url.ts
  - src/lib/safe-href.ts
  - src/lib/shortcut.ts
  - src/lib/test-hooks.ts
  - src/messaging/protocol.ts
  - src/palette/command.ts
  - src/palette/messages.ts
  - tests/importing-labels.test.ts
  - tests/lint-rule.test.ts
  - tests/palette-command.test.ts
  - tests/palette-host.test.ts
  - tests/palette-messages.test.ts
  - tests/route.test.ts
  - tests/shortcut.test.ts
  - wxt.config.ts
findings:
  critical: 0
  warning: 5
  info: 9
  total: 14
status: issues_found
---

# Phase 6: Code Review Report

**Reviewed:** 2026-12-06
**Depth:** standard
**Files Reviewed:** 49
**Status:** issues_found

## Summary

Phase 6 adds the quick-search palette: a host script injected by `activeTab`, an extension-origin iframe, a popup fallback, service-worker message handlers, and the full-page query hand-over. I traced the injection and toggle path, the message handlers and their sender checks, the URL allow-list, the state machine in `palette.tsx`, the hash hand-over to `App.tsx`, the manifest and build assertions, and the CI workflow.

The security-critical paths hold up. `onPaletteOpen` re-validates the URL against an https and app-page allow-list. Every handler checks `sender.id`. `palette-host.js` opens no channel to the host page. The manifest keeps no host permissions and no declared content script, and `assert-build.mjs` pins all of that. I found no Critical issues.

The Warnings are:
- A close latch that can leave the overlay stuck on screen.
- A wrong "top-most modal" choice in the host script.
- A CI concurrency bug that cancels snapshot runs.
- Modifier-click paths that bypass the validated open path.
- A silent failure when opening an item.

No `<structural_findings>` or external reviewer evidence was supplied.

## Warnings

### WR-01: The `closed` latch is never reset, so a failed `palette.close` leaves the overlay stuck

**File:** `src/components/palette/palette.tsx:392-410`, `src/entrypoints/palette/main.tsx:12`
**Issue:** `close()` sets `closed.current = true` before calling `onClose()` and never clears it. In the overlay, `onClose` is `bgMsg.sendMessage('palette.close').catch(() => undefined)`. The frame cannot remove itself; only the host script can. If that message fails, the palette stays on screen with the latch set:
- The message can fail when the extension context is invalidated or the service worker is unreachable.
- `onPaletteClose` can also throw "Rejected: not the palette frame".

After that, Esc, the scrim click and Enter on a result all call `close()` and return immediately. The `Dialog` is hard-wired `open`, so it never hides. The frame is a full-viewport, max-z-index, transparent iframe, so it blocks the whole host page until the user presses the shortcut again or reloads. The rejection is swallowed, so nothing is logged or shown.
**Fix:** Make `onClose` return a promise and release the latch when it fails, so a later Esc or click retries:
```tsx
const close = useCallback(() => {
  if (closed.current) return;
  closed.current = true;
  Promise.resolve(onClose()).catch(() => {
    closed.current = false;
  });
}, [onClose]);
```
In `main.tsx`, pass `onClose={() => bgMsg.sendMessage('palette.close')}` without the `.catch`. Also have the frame retry once before giving up.

### WR-02: The host script picks the last `dialog:modal` in DOM order, which is not the top-most modal

**File:** `public/palette-host.js:40-47`
**Issue:** The code comments say "the top-most open one", but `querySelectorAll('dialog:modal')` returns elements in document order. Top-layer stacking follows the order `showModal()` was called, not DOM position. With two open modals where the later one in the DOM was opened first, the frame is appended to the lower dialog. Everything outside the top-most modal is inert, so the palette cannot be focused, typed into or clicked. The unit test (`tests/palette-host.test.ts:148`) only asserts "last in the list", which encodes the wrong assumption.
**Fix:** Prefer the modal that holds the focused element, then fall back to the list:
```js
var active = document.activeElement;
var holder = active && active.closest ? active.closest('dialog:modal') : null;
if (holder) parent = holder;
else if (modals.length > 0) parent = modals[modals.length - 1];
```
The holder may be nested inside a lower modal; walk up to the outermost `:modal` ancestor only if that does not make it inert. Add an e2e case with two modals opened in reverse DOM order.

### WR-03: `concurrency` in the snapshot workflow lets any label event cancel a running snapshot job

**File:** `.github/workflows/update-snapshots.yml:44-46`, `:54`
**Issue:** The workflow triggers on every `pull_request: labeled` event. The `if: ... label.name == 'update-snapshots'` check is on the job, but `concurrency` is evaluated at workflow level, before the job `if`. With `group: update-snapshots-<PR number>` and `cancel-in-progress: true`, adding any unrelated label to the PR (for example `bug`) starts a new run in the same group. That run cancels the in-progress 45-minute snapshot job, and its own job is then skipped. The baselines are lost without any failure signal.
**Fix:** Make the group depend on the label, so unrelated label runs land in a separate group:
```yaml
concurrency:
  group: update-snapshots-${{ github.event.pull_request.number || github.ref }}-${{ github.event.label.name == 'update-snapshots' || github.event_name == 'workflow_dispatch' }}
  cancel-in-progress: true
```
Alternatively, put the `labeled` filter in a job that gates the real one, with `concurrency` set on the job instead of the workflow.

### WR-04: Shift- and Alt-click and the context menu fall through to the native anchor, bypassing the validated open path

**File:** `src/components/palette/palette.tsx:568-573`, `src/components/palette/palette-row.tsx:85-100`
**Issue:** The design comment says opening goes through one validated service-worker path, "never the anchor's own". `onRowClick` returns early for `event.shiftKey || event.altKey` without `preventDefault`, so the native `<a target="_blank">` runs inside the extension frame. This causes two problems:
1. For demo and sample items, `safeHref` returns the relative `/app.html#/sample/...`. In the overlay that resolves against the frame's dynamic extension URL, and `app.html` is not a web-accessible resource, so Shift-click opens a blocked or blank tab. The same happens with the context menu's "Open link in new tab/window".
2. For https items, Shift-click opens a new window and Alt-click starts a download, neither through the worker's re-validation.

**Fix:** Handle every primary-button click in `onRowClick`, treating Shift as a foreground open and Alt as a plain open. Do not return early:
```tsx
if (event.button !== 0) return;
event.preventDefault();
open(item, event.ctrlKey || event.metaKey);
```
In the overlay variant, also emit an extension-absolute href for sample rows, or suppress `onContextMenu` on rows.

### WR-05: A failed foreground open silently closes the palette, and a saved http URL silently opens the library page

**File:** `src/components/palette/palette.tsx:523-529`, `src/lib/safe-href.ts:8-16`
**Issue:** On a foreground open the code does `sent.catch(() => undefined).finally(close)`. If the worker rejects the open, the palette closes and nothing opens. The user gets no feedback and the query is lost. Rejections happen when the URL is refused, `tabs.create` fails, or the opener tab is gone.

Separately, `safeHref` maps any non-https URL, including a legitimately saved `http://` post, to `/app.html`. Enter or click on that result therefore opens the Diggit library page instead of the item. That is a wrong-target open, not an error.
**Fix:** Close only after a successful send. On failure keep the palette open and announce it through the existing hidden polite region, for example "Couldn't open that item".
```tsx
void sent.then(close, () => setAnnouncement('Could not open that item'));
```
For http items, either upgrade `http:` to `https:` before opening, or show the row as not openable.

## Info

### IN-01: `palette.openApp` takes an unbounded query, and `encodeURIComponent` throws on a lone surrogate

**File:** `src/lib/app-url.ts:9`, `src/palette/messages.ts:45-48`
**Issue:** `appQueryHash` calls `encodeURIComponent(query)`, which throws `URIError` on an unpaired surrogate, for example a malformed paste into the field. The throw happens inside the service worker's `openApp`. The message then rejects, and the palette's `.catch(() => undefined).finally(close)` closes it with nothing opened. The handler also accepts a query of any length.
**Fix:** Use `query.toWellFormed()` (Chrome 111+) before encoding, and cap the length, for example `query.slice(0, 500)`, in `onPaletteOpenApp`.

### IN-02: The throttle logic is duplicated

**File:** `src/components/palette/palette.tsx:57-74`, `src/components/status-line.tsx:6-54`
**Issue:** `useThrottledText` copies the 500 ms announce throttle in `StatusLine` (the comment even says "as StatusLine"). The two copies can drift.
**Fix:** Extract one `useThrottledText` hook, for example to `src/hooks/use-throttled-text.ts`, and use it in both places.

### IN-03: The `open` parameter shadows the `open` function

**File:** `src/components/palette/palette.tsx:626` (shadowed function at `:523`)
**Issue:** `onOpenChange={(open) => !open && close()}` shadows the component's `open(item, background)` function. It is harmless today but invites a wrong edit.
**Fix:** Rename the parameter, for example `(isOpen) => !isOpen && close()`.

### IN-04: The host script re-focuses `previous` on every close and keeps stale state

**File:** `public/palette-host.js:55-74`, header comment `:1-6`
**Issue:**
- `G.__diggitPalette` is never cleared after close. A duplicate or late `{ diggitPalette: 'close' }` message calls `close()` again and re-focuses `previous` even though the user has moved on.
- If the extension reloads or updates while the overlay is open, the frame's extension context is invalidated, but the full-viewport iframe stays in the host DOM. A fresh injection runs in a new isolated world, finds no `__diggitPalette`, and stacks a second frame. The dead frame cannot be dismissed until the page reloads.
- The header says the script reads only `contentType`, `protocol` and the focused element. It also queries `dialog:modal`.

**Fix:** Set `G.__diggitPalette = undefined` in `close()` and return early when the frame is already disconnected. Tag the frame with a data attribute and remove any leftover tagged frame before opening. Correct the comment.

### IN-05: ARIA references can point at missing elements

**File:** `src/components/palette/palette-row.tsx:36-47`, `src/components/palette/palette.tsx:304-305`, `src/components/search-field.tsx:75`
**Issue:**
- `aria-activedescendant` names `optionId(listId, selected)`, but a not-yet-loaded row renders `SkeletonPaletteRow`, which takes no `id`. The reference briefly dangles.
- `aria-controls` always names the listbox, which does not exist in the pending, first-run, error and no-match states.

**Fix:** Give the skeleton row the `id`, or set `activeDescendant` only after the item is loaded. Omit `aria-controls` when the list is not rendered.

### IN-06: Strict perf assertions can flake on slow CI

**File:** `e2e/palette-perf.spec.ts:140`, `:170`
**Issue:**
- `expect(typing.long).toEqual([])` fails on any single long task over 50 ms. A noisy shared runner can produce one unrelated to the palette.
- The paint loop treats "top-5 hrefs equal the recent-saves signature" as "not yet painted". A query whose top five match the recent list would spin for 400 frames and record infinity.

**Fix:** Allow a small tolerance, or assert on the p95 and the count of long tasks. Compare against the previous query's signature plus the query text rather than the recent list.

### IN-07: The hostile focus-trap case is neither mitigated nor asserted

**File:** `e2e/palette-hostile.spec.ts:308-349`
**Issue:** A host with a `focusin` trap can steal focus from the frame. The user keeps typing into the host input while the palette is visible, and the spec only records the outcome as an annotation (D-11). The palette's re-focus runs only on the frame window's `focus` event. A known limitation is therefore untested, so a regression in either direction would not fail.
**Fix:** Document it in the privacy and limitations notes and assert the measured behaviour. Alternatively, have the host script call `frame.focus()` when the page steals focus, with a test that asserts the result.

### IN-08: `WORD_MODIFIERS` and `MAC_MODIFIERS` are plain objects used as maps

**File:** `src/lib/shortcut.ts:49-61`
**Issue:** `WORD_MODIFIERS[part.toLowerCase()]` and `chars[0]! in MAC_MODIFIERS` look up plain objects, so a segment named `constructor` or `tostring` would hit an inherited property. Chrome never reports such a key, so this cannot happen today.
**Fix:** Use `Map`s, or `Object.hasOwn(WORD_MODIFIERS, key)`.

### IN-09: The dynamic-URL rationale is overstated

**File:** `wxt.config.ts:40-41`, `scripts/assert-build.mjs:123-125`
**Issue:** The comments say the dynamic URL "stops a page framing the palette". The host script sets `frame.src` to that URL, so the page can read the live dynamic URL from the DOM while the palette is open and frame it too. What `use_dynamic_url` really gives is protection against fingerprinting the extension by a fixed id, and a URL that is only valid for the session. The practical risk is low, because the page cannot read the frame's contents and cannot type into it. The comments should say what is actually guaranteed.
**Fix:** Reword the comments. If a stronger guarantee is wanted, check `window.top === window.parent` and `location.ancestorOrigins` in the palette's entrypoint, and refuse to run when it is framed by a page other than the injected host.

---

_Reviewed: 2026-12-06_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
