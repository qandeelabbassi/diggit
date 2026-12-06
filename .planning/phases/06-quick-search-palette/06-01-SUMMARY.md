---
phase: 06-quick-search-palette
plan: 01
subsystem: ui
tags: [wxt, mv3, commands, activeTab, scripting, iframe-overlay, react, playwright]

requires:
  - phase: 01-foundation
    provides: SearchField, theme mirror (diggit-theme), diggitTestHooks pattern, assert-build gate
provides:
  - open-palette command (Ctrl+Shift+K / Command+Shift+K) injecting one extension-origin iframe through activeTab
  - public/palette-host.js (toggle, focus restore, close message, unsupported-page detection)
  - palette.html entrypoint and the Palette shell (overlay and popup variants)
  - handlePaletteCommand / browserPaletteDeps with a single no-overlay path
  - shared Phase 6 e2e fixtures (startFakeHost, hostPage, paletteCommand, tabIdFor, paletteFrame, hostKeys, pixelAt)
  - production manifest pins for activeTab, commands, the web_accessible_resources entry, minimum Chrome and no default_popup
affects: [06-02, 06-03, 06-04, 06-06, 06-11]

actuals:
  tokens: 8700
  tasks: 3
  commits: 3
plan_head_before: 4f7049828669ad15aeac60e83aa8b6b23511570a
plan_head_after: 2f0c6f7927fd8e96a51eecea00e7034a24279312
commits: 3

tech-stack:
  added: []
  patterns:
    - "Command handler takes every browser dependency through an injected deps object (unit-testable in plain Node)"
    - "Injected classic script returns its result as its last expression; one global holds the open frame for toggling"
    - "Any executeScript rejection means no overlay; error text is never read"

key-files:
  created:
    - public/palette-host.js
    - public/theme-init-palette.js
    - src/palette/command.ts
    - src/entrypoints/palette/index.html
    - src/entrypoints/palette/main.tsx
    - src/components/palette/palette.tsx
    - e2e/palette-fixtures.ts
    - e2e/palette.spec.ts
    - tests/palette-command.test.ts
  modified:
    - wxt.config.ts
    - eslint.config.js
    - src/entrypoints/background.ts
    - scripts/assert-build.mjs

key-decisions:
  - "executeScript files path is built as `/${PALETTE_HOST_FILE}` because WXT types public script paths with a leading slash; the exported constant stays 'palette-host.js' as planned"
  - "location added to the public/**/*.js lint globals alongside chrome (the host script reads location.protocol)"
  - "The no-overlay branching in handlePaletteCommand was written in Task 1 rather than Task 2, so the Task 2 unit tests passed on first run (no separate RED commit)"

patterns-established:
  - "palette fixtures are generic: later Phase 6 specs add their own pages to startFakeHost and never edit the fixtures file"
  - "e2e trigger for keyboard commands: diggitTestHooks.paletteCommand(tabId) calls the same handler the shortcut does"

requirements-completed: [QS-01, QS-03]

coverage:
  - id: D1
    description: "The open-palette command inserts exactly one iframe titled Diggit search on a normal http(s) page and the frame's search field is focused with no click"
    requirement: QS-01
    verification:
      - kind: e2e
        ref: "e2e/palette.spec.ts#the command opens one focused palette and the host page sees no key (QS-01, QS-03)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Keys typed in the palette are never seen by a capture-phase keydown listener on the host window"
    requirement: QS-03
    verification:
      - kind: e2e
        ref: "e2e/palette.spec.ts#the command opens one focused palette and the host page sees no key (QS-01, QS-03)"
        status: pass
    human_judgment: false
  - id: D3
    description: "A second press closes the palette and returns focus to the host element that had it"
    verification:
      - kind: e2e
        ref: "e2e/palette.spec.ts#a second press closes the palette and gives focus back to the host element (D-08)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Non-HTML documents, non-http(s) pages and rejected injections take one no-overlay path"
    verification:
      - kind: unit
        ref: "tests/palette-command.test.ts#handlePaletteCommand"
        status: pass
      - kind: e2e
        ref: "e2e/palette.spec.ts#a non-HTML document takes the no-overlay path and draws nothing (D-09)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Production manifest holds exactly activeTab, alarms, offscreen, scripting, storage, unlimitedStorage, one command, one dynamic-URL web resource, minimum Chrome 127, no host_permissions, content_scripts or default_popup"
    requirement: QS-01
    verification:
      - kind: other
        ref: "pnpm verify:build (scripts/assert-build.mjs)"
        status: pass
    human_judgment: false
  - id: D6
    description: "A real shortcut press grants activeTab so executeScript works in production with no host permission (RESEARCH A2)"
    requirement: QS-01
    verification: []
    human_judgment: true
    rationale: "The e2e build injects through its localhost host permissions because Playwright cannot simulate the command gesture; only a headed run of the production build proves the activeTab grant"

duration: 5min
completed: 2026-12-06
status: complete
---

# Phase 6 Plan 01: Overlay Shell Summary

**open-palette shortcut that injects one extension-origin iframe through activeTab with a focused search field, a toggle that restores host focus, one no-overlay path for pages that cannot host it, and a build gate pinning the new manifest**

## Performance

- **Duration:** 5 min
- **Started:** 2026-12-06T12:10:48Z
- **Completed:** 2026-12-06T12:15:40Z
- **Tasks:** 3
- **Files modified:** 13 (9 created, 4 modified)

## Accomplishments

- The tracer passes end to end in a real browser: the SW hook (the function the shortcut calls) opens one `Diggit search` frame, `#search-input` is focused with no click, typed text lands only in the field, and the host page's capture-phase keydown listener records `[]`.
- `public/palette-host.js` toggles (second press removes the frame and refocuses the previously focused host element), returns `unsupported` for non-HTML documents and non-http(s) pages, never focuses the frame itself, and closes on `{ diggitPalette: 'close' }`.
- Every outcome other than opened or closed (unsupported, no result, any inject rejection, no tab) goes through one `noOverlay(tabId)` function (currently `openApp()`; 06-04 swaps in the popup). The handler is unit-tested with 12 cases and never branches on error text.
- Production manifest gained exactly `activeTab`, the `open-palette` command, one `web_accessible_resources` entry with `use_dynamic_url`, and `minimum_chrome_version: 127`; no host permissions, content scripts or default popup. `assert-build.mjs` pins all of it, requires the three palette files, and scans `palette-host.js` for network calls and the window message API.
- Shared e2e fixtures (`startFakeHost`, `hostPage`, `paletteCommand`, `tabIdFor`, `paletteFrame`, `hostKeys`, `pixelAt`) are generic so 06-02, 06-03 and 06-11 add pages without editing them.

## Task Commits

1. **Task 1: End-to-end overlay shell (tracer)** - `7f49317` (feat)
2. **Task 2: Toggle and no-overlay path with command unit tests** - `f2682e0` (test)
3. **Task 3: Pin the palette manifest in the production build gate** - `2f0c6f7` (chore)

**Plan metadata:** committed with this SUMMARY (docs: complete plan)

Tracer feedback gate: the tracer `<verify>` is automated-only, so it was re-run end to end after Task 2 (`pnpm check`, `pnpm build:e2e`, `playwright test e2e/palette.spec.ts`: 3 passed) before Task 3. Logged: Tracer verified end-to-end, expanding.

## Files Created/Modified

- `public/palette-host.js` - injected classic script: toggle, `HOST_FRAME_STYLE`, focus restore, close message
- `public/theme-init-palette.js` - theme script for the frame that sets `.dark` only (never a root color scheme)
- `src/palette/command.ts` - `PALETTE_COMMAND`, `PALETTE_HOST_FILE`, `PALETTE_CLOSE_MESSAGE`, `handlePaletteCommand`, `browserPaletteDeps`
- `src/entrypoints/palette/index.html`, `main.tsx` - the `palette.html` frame page (transparent canvas)
- `src/components/palette/palette.tsx` - `Palette` shell: overlay panel and popup variants, focused field, `palette-ready` mark
- `src/entrypoints/background.ts` - synchronous `commands.onCommand` listener and the non-production `paletteCommand` test hook
- `wxt.config.ts`, `eslint.config.js`, `scripts/assert-build.mjs` - manifest entries, lint globals (`chrome`, `location`), build pins
- `e2e/palette-fixtures.ts`, `e2e/palette.spec.ts`, `tests/palette-command.test.ts` - fixtures and tests

## Decisions Made

- `executeScript` gets `/palette-host.js` (template of the exported constant) because WXT types public script paths with a leading slash; Chrome resolves it against the extension root, confirmed by the e2e run.
- The no-overlay branches were implemented in Task 1's `command.ts` (the plan said Task 2 adds them), so the Task 2 tests were green on first run.
- `.output/chrome-mv3` (production) was rebuilt by `pnpm verify:build`; the e2e build in `.output/chrome-mv3-e2e` is separate and was not affected.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] ScriptPublicPath type rejected `'palette-host.js'`**
- **Found during:** Task 1
- **Issue:** `tsc` failed: WXT types `executeScript` files as `/`-prefixed public paths.
- **Fix:** `files: [\`/${PALETTE_HOST_FILE}\` as const]`; ran `wxt prepare` to regenerate the type list.
- **Files modified:** src/palette/command.ts
- **Verification:** typecheck clean, e2e opens the palette
- **Committed in:** 7f49317

**2. [Rule 3 - Blocking] ESLint flagged `location` and an unused catch binding in the injected script**
- **Found during:** Task 1
- **Fix:** added `location: 'readonly'` next to `chrome: 'readonly'` in the `public/**/*.js` globals; used `catch {`.
- **Files modified:** eslint.config.js, public/palette-host.js
- **Committed in:** 7f49317

---

**Total deviations:** 2 auto-fixed (both Rule 3, tooling)
**Impact on plan:** None on behaviour; one ordering note (no-overlay branches landed in Task 1, so no separate RED run for Task 2).

## Issues Encountered

None.

## Human-Check Items

- RESEARCH A2 (HIGH risk): a real Ctrl+Shift+K press on a production build must grant `activeTab` so the palette draws with no host permission. Playwright cannot simulate the command gesture and no headed browser was opened, so this is left for the 06-11 headed UAT.

## Known Stubs

- `Palette` field `onKeyDown` is a no-op and `expanded={false}` with no list: results, keys, Esc and `onClose` arrive in 06-02 by design. `noOverlay` currently opens the full page; 06-04 routes it to the popup.

## Threat Flags

None. The new surface (activeTab injection, one web_accessible_resource, one command) is the plan's own threat model (T-06-01, T-06-02, T-06-05, T-06-06, T-06-07), all mitigated and pinned by the build gate.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

06-02 (search in the frame) and 06-03 (hostile pages) can start from this slice: the frame page, the `Palette` shell, the host script and the shared fixtures are in place. `package.json` and `pnpm-lock.yaml` are unchanged (T-06-SC).

## Self-Check: PASSED

All created files exist; commits `7f49317`, `f2682e0`, `2f0c6f7` are on `phase-6-palette`; `pnpm check`, `pnpm verify:build`, `playwright test e2e/palette.spec.ts` (3 passed) and `vitest run tests/palette-command.test.ts` (12 passed) all green.

---
*Phase: 06-quick-search-palette*
*Completed: 2026-12-06*
