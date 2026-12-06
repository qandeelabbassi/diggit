---
phase: 06-quick-search-palette
plan: 04
subsystem: ui
tags: [mv3, action-popup, fallback, react, playwright, vitest]

requires:
  - phase: 06-quick-search-palette
    provides: handlePaletteCommand and browserPaletteDeps.noOverlay (06-01), the shared Palette with its popup variant (06-02)
provides:
  - createPopupFallback, PALETTE_POPUP_FILE, POPUP_CLOSE_MESSAGE in src/palette/command.ts
  - palette-popup.html, the extension popup page showing the same Palette
  - the no-overlay path (chrome://, PDFs, rejected injections, Web Store) now opens the popup for one press and one tab
affects: [06-05, 06-06, 06-11]

actuals:
  tokens: 5300
  tasks: 2
  commits: 2
plan_head_before: 9bb13e21141725b7611b457d6dc9dc99e9c0ac7d
plan_head_after: 05222dce6d0175a9aab424478496a5353c8f87e2
commits: 2

tech-stack:
  added: []
  patterns:
    - "Tab-scoped action.setPopup for one attempt, cleared in finally; never a global popup and no default_popup"
    - "One in-flight promise serializes the fallback so a clear can never land between another press's set and open"
    - "A raw { diggitPopup: 'close' } runtime message (no type/id key) closes the popup, so it never reaches the typed messaging listeners"

key-files:
  created:
    - src/entrypoints/palette-popup/index.html
    - src/entrypoints/palette-popup/main.tsx
    - e2e/palette-popup.spec.ts
  modified:
    - src/palette/command.ts
    - tests/palette-command.test.ts
    - scripts/assert-build.mjs

key-decisions:
  - "The popup entrypoint folder is palette-popup, never popup: WXT turns a popup entrypoint into the manifest's toolbar default_popup"
  - "popupOpen() failing is treated as 'no popup open', so a getContexts error still lets the fallback try to open one (and then the full page)"
  - "e2e finds a chrome:// tab as the active tab, not by url: the extension cannot read a restricted tab's url"

patterns-established:
  - "Popup surface: Palette variant=popup with onClose=window.close and a raw-message close listener in the entry"

requirements-completed: []

coverage:
  - id: D1
    description: "On a chrome:// page the shortcut opens the popup showing the palette, and afterwards the tab's popup setting and the global popup setting are empty again"
    requirement: QS-04
    verification:
      - kind: e2e
        ref: "e2e/palette-popup.spec.ts#on a chrome:// page the shortcut opens the popup and leaves the toolbar button untouched, and the popup page searches (QS-04)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The popup page lists the full page's first 8 results for a query in the same order, and Enter opens the item in a new tab and closes the popup"
    requirement: QS-04
    verification:
      - kind: e2e
        ref: "e2e/palette-popup.spec.ts#on a chrome:// page the shortcut opens the popup and leaves the toolbar button untouched, and the popup page searches (QS-04)"
        status: pass
    human_judgment: false
  - id: D3
    description: "On an http PDF the shortcut opens the popup and draws no overlay (D-09)"
    requirement: QS-04
    verification:
      - kind: e2e
        ref: "e2e/palette-popup.spec.ts#a PDF gets the popup instead of an overlay (D-09, QS-04)"
        status: pass
    human_judgment: false
  - id: D4
    description: "A second press while the popup is open closes it and opens no second one"
    requirement: QS-04
    verification:
      - kind: e2e
        ref: "e2e/palette-popup.spec.ts#a second press closes the popup and opens no second one (D-08 for the popup)"
        status: pass
      - kind: unit
        ref: "tests/palette-command.test.ts#createPopupFallback closes a popup that is already open"
        status: pass
    human_judgment: false
  - id: D5
    description: "The popup is set for one tab and one attempt then cleared; a rejection of openPopup or of the clear leaves the toolbar untouched and opens the full page; two overlapping presses share one attempt"
    requirement: QS-04
    verification:
      - kind: unit
        ref: "tests/palette-command.test.ts#createPopupFallback"
        status: pass
    human_judgment: false
  - id: D6
    description: "The production build requires palette-popup.html and still has no default_popup"
    requirement: QS-04
    verification:
      - kind: other
        ref: "pnpm verify:build"
        status: pass
    human_judgment: false
  - id: D7
    description: "On the real Web Store, and on a real PDF or chrome:// tab in a headed window, the shortcut shows the popup, a second press closes it, and the 592px popup is not clipped at 100% and 125% zoom"
    requirement: QS-04
    verification: []
    human_judgment: true
    rationale: "Headless proves the POPUP context only; the Web Store e2e is opt-in (DIGGIT_E2E_WEBSTORE) and needs network, and real popup visibility, toggle-close and zoom clipping (RESEARCH A3, UI-SPEC item 14) are headed checks in 06-11"
  - id: D8
    description: "If the service worker is killed between setting and clearing a tab's popup, Chrome resets the tab-scoped value on that tab's next navigation"
    requirement: QS-04
    verification: []
    human_judgment: true
    rationale: "Backstop truth verified only by reasoning and the phase spike; no automated evidence can kill the worker at that instant"

duration: 12min
completed: 2026-12-06
status: complete
---

# Phase 6 Plan 04: Popup Fallback Summary

**Where the overlay cannot run (chrome:// pages, PDFs, any rejected injection) the shortcut opens the extension popup with the same Palette, set for one tab and one attempt and always cleared, a second press closes it, and any failure opens the full page**

## Performance

- **Duration:** 12 min
- **Completed:** 2026-12-06
- **Tasks:** 2
- **Files modified:** 6

## Accomplishments
- `createPopupFallback` in `src/palette/command.ts`: sets the tab's popup to `palette-popup.html`, calls `openPopup()`, clears the tab's popup in `finally`; an open popup is closed instead; presses made while an attempt runs share one promise; any rejection opens the full page with no error UI. `browserPaletteDeps().noOverlay` now uses it.
- `palette-popup.html` (entrypoint folder `palette-popup`): the same `Palette` in its popup variant (640 wide, fixed-height list), `window.close()` on Esc/open, and a raw `{ diggitPopup: 'close' }` message listener for the toggle.
- Build gate: `assert-build.mjs` requires `palette-popup.html`; the production manifest still has no `default_popup`.
- Tests: 23 unit tests in `tests/palette-command.test.ts` (15 new for the fallback), and `e2e/palette-popup.spec.ts` (chrome://, popup page search + Enter, PDF, toggle, opt-in Web Store).

## Task Commits

1. **Task 1: End-to-end popup fallback on a chrome:// page, and the popup page searching** - `a63faf5` (feat)
2. **Task 2: PDFs, popup toggle, one in-flight attempt, unit tests, Web Store opt-in, build gate** - `05222dc` (feat)

**Plan metadata:** recorded in the docs commit that follows this summary.

## Files Created/Modified
- `src/palette/command.ts` - constants, `createPopupFallback`, popup-backed `noOverlay`
- `src/entrypoints/palette-popup/index.html` - popup document (theme-init.js, overflow-hidden, bg-popover)
- `src/entrypoints/palette-popup/main.tsx` - renders `Palette variant="popup"`, closes on the raw close message
- `tests/palette-command.test.ts` - fallback unit tests
- `scripts/assert-build.mjs` - requires `palette-popup.html`
- `e2e/palette-popup.spec.ts` - popup e2e (chrome://, popup page, PDF, toggle, Web Store opt-in)

## Decisions Made
- Folder name `palette-popup`, never `popup` (WXT would make it the toolbar default popup).
- `popupOpen()` rejecting is treated as "not open" so the fallback still tries the popup and then the full page.
- The e2e finds the chrome:// tab as the active tab of the focused window, since a restricted tab's url is hidden from the extension.

## Deviations from Plan

The plan's Task 2 "adds the open-popup toggle and the single in-flight promise" to `createPopupFallback`. They were written together with the function in Task 1 (same small function, one coherent unit), so Task 1's commit already contains them; Task 2's commit adds their unit tests, the popup-side close listener, the PDF/toggle/Web Store e2e and the build gate. The Task 1 tracer verify passed at that commit. No behaviour differs from the plan.

**Total deviations:** 1 (ordering only). **Impact on plan:** none.

## Issues Encountered
- First e2e run failed with "No tab is showing chrome://version/": `tabs.query` hides a restricted tab's url from the extension. Fixed in the spec by using the active tab of the focused window.

## Known Stubs
None.

## Threat Flags
None. The only new surface is the popup page (extension origin) and the raw close message, both covered by T-06-15 and T-06-16.

## User Setup Required
None - no external service configuration required.

## Human-check items for 06-11 (headed UAT, not run here)
- Real shortcut press on chrome://, a PDF and the Chrome Web Store opens the popup; also run the opt-in e2e with `DIGGIT_E2E_WEBSTORE=1`.
- Second press with the popup open closes it in a real window.
- The 592px popup is not clipped at 100% and 125% zoom (if it is, the popup list drops to `h-100`).
- Toolbar click after a fallback still opens the full page.

## Next Phase Readiness
- The no-overlay path is complete; 06-05 can add modified-click and background-open behaviour and 06-06 can move the popup Esc handling to a window-level handler.
- QS-04 stays Pending: 06-11 still owns its headed verification.

## Self-Check: PASSED

- Files exist: `src/entrypoints/palette-popup/index.html`, `src/entrypoints/palette-popup/main.tsx`, `e2e/palette-popup.spec.ts` (FOUND).
- Commits `a63faf5` and `05222dc` are ancestors of HEAD (FOUND).
- Acceptance criteria re-run: all PASS (`PALETTE_POPUP_FILE`, `createPopupFallback`, no global `setPopup`, no `src/entrypoints/popup`, `palette-popup.html` built and no `default_popup`, test/e2e string checks, `diggitPopup`, `assert-build` entry).
- Verification: `vitest run tests/palette-command.test.ts` 23 passed; `pnpm check` exit 0; `pnpm verify:build` passed; `playwright test e2e/palette-popup.spec.ts e2e/palette.spec.ts` 8 passed, 1 skipped (Web Store opt-in); `git diff --quiet package.json pnpm-lock.yaml` exit 0.

---
*Phase: 06-quick-search-palette*
*Completed: 2026-12-06*
