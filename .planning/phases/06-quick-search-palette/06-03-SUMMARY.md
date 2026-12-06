---
phase: 06-quick-search-palette
plan: 03
subsystem: ui
tags: [mv3, iframe-overlay, popover, top-layer, hostile-pages, playwright, vitest, privacy]

requires:
  - phase: 06-quick-search-palette
    provides: Overlay shell, injected frame, palette fixtures (06-01)
provides:
  - Palette frame drawn in the top layer (popover manual + showPopover) above fullscreen elements
  - Frame mounted inside the top-most open host modal dialog, else under html
  - tests/palette-host.test.ts, vm-context unit tests of the injected script (12 tests)
  - e2e/palette-hostile.spec.ts, hostile-page fixtures for the Host frame contract (11 tests)
  - PRIVACY-NOTES "Quick search palette" section with D-10 and D-11
affects: [06-04, 06-05, 06-06, 06-11]

actuals:
  tokens: 6700
  tasks: 3
  commits: 3
plan_head_before: 9fb4c65c7feaaf78fbe8a80f99fcb5f88e230eca
plan_head_after: af2ce1f5fb1755da8fe428644be04a52538ddadb
commits: 3

tech-stack:
  added: []
  patterns:
    - "Injected classic script is unit-tested by running its source in a node:vm context with a recording fake document"
    - "Hostile-page e2e pages are served per test through startFakeHost and the shared palette fixtures, with no edits to the fixtures file"

key-files:
  created:
    - tests/palette-host.test.ts
    - e2e/palette-hostile.spec.ts
  modified:
    - public/palette-host.js
    - .planning/PRIVACY-NOTES.md

key-decisions:
  - "Both Task 1 parent choice and top layer live in the injected script only; the frame document (src/entrypoints/palette/index.html) needed no change because wheel scrolling already stays contained by its overscroll-none root"
  - "The D-11 focus-trap fixture asserts only the toggle and the intact host DOM; the typing outcome is annotated and recorded in PRIVACY-NOTES"

requirements-completed: [QS-03]

coverage:
  - id: D1
    description: "With a fullscreen div or video, the palette panel is drawn above it (centre pixel is the panel colour, not the fullscreen element's) and typed keys reach only the palette"
    requirement: QS-03
    verification:
      - kind: e2e
        ref: "e2e/palette-hostile.spec.ts#the palette draws above a fullscreen div and keys reach only the palette (QS-03, T-06-08)"
        status: pass
      - kind: e2e
        ref: "e2e/palette-hostile.spec.ts#the palette draws above a fullscreen video and keys reach only the palette (QS-03, T-06-08)"
        status: pass
    human_judgment: false
  - id: D2
    description: "With a host native modal dialog open, the frame is mounted inside it, typing reaches the palette, the host records no key, and closing leaves the host dialog open"
    requirement: QS-03
    verification:
      - kind: e2e
        ref: "e2e/palette-hostile.spec.ts#a host modal dialog holds the frame, the palette takes the keys, and the dialog survives the toggle (D-11)"
        status: pass
    human_judgment: false
  - id: D3
    description: "On a color-scheme dark host the page shows through the frame (each channel within 85 to 100 percent of the host pixel), never a slab"
    requirement: QS-03
    verification:
      - kind: e2e
        ref: "e2e/palette-hostile.spec.ts#on a color-scheme dark host the page shows through the frame, never a slab (Host frame contract 1)"
        status: pass
    human_judgment: false
  - id: D4
    description: "At html font-size 6px and 40px with an aggressive reset and a hidden-iframe rule the panel is 640px wide and the field text is 16px"
    requirement: QS-03
    verification:
      - kind: e2e
        ref: "e2e/palette-hostile.spec.ts#with html font-size: 6px and an aggressive reset the panel is 640px wide and the field is 16px (Host frame contract 2, T-06-08)"
        status: pass
      - kind: e2e
        ref: "e2e/palette-hostile.spec.ts#with html font-size: 40px and an aggressive reset the panel is 640px wide and the field is 16px (Host frame contract 2, T-06-08)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Under a strict page CSP (default-src 'self'; frame-src 'none') the palette opens, its field is focused and typing works"
    requirement: QS-03
    verification:
      - kind: e2e
        ref: "e2e/palette-hostile.spec.ts#under a strict page CSP the palette opens, is focused and takes typing (Host frame contract 3)"
        status: pass
    human_judgment: false
  - id: D6
    description: "On a page with capture- and bubble-phase handlers for j, k, /, ?, space and f, typing 'jk/? f' fills the palette field and the host records and fires nothing"
    requirement: QS-03
    verification:
      - kind: e2e
        ref: "e2e/palette-hostile.spec.ts#a page that listens for j, k, /, ?, space and f never hears them typed in the palette (QS-03)"
        status: pass
    human_judgment: false
  - id: D7
    description: "Opening and closing the palette leaves html and body class and style attributes, body overflow and scroll position unchanged, and wheel over and outside the panel never scrolls the host"
    requirement: QS-03
    verification:
      - kind: e2e
        ref: "e2e/palette-hostile.spec.ts#the palette leaves the host html, body, overflow and scroll as they were, and wheel never scrolls the host (Host frame contract 4 and 5, T-06-10)"
        status: pass
    human_judgment: false
  - id: D8
    description: "Closing restores focus without a page error when nothing was focused and when an input inside a host modal had focus; a JS focus-trap host still toggles closed with its DOM intact"
    verification:
      - kind: e2e
        ref: "e2e/palette-hostile.spec.ts#closing gives focus back without a page error: nothing focused before, and an input inside a host modal (D-08)"
        status: pass
      - kind: e2e
        ref: "e2e/palette-hostile.spec.ts#a host with a JS focus trap: the toggle still closes and the host DOM survives; the typing outcome is measured (D-11)"
        status: pass
    human_judgment: false
  - id: D9
    description: "The injected script's toggle, unsupported pages, parent choice, showPopover failure, focus restore and single message listener behave as specified against a fake document"
    verification:
      - kind: unit
        ref: "tests/palette-host.test.ts"
        status: pass
    human_judgment: false
  - id: D10
    description: "D-10: during real fullscreen video the first Esc exits fullscreen and the palette stays open until a second Esc, a scrim click or the shortcut"
    verification: []
    human_judgment: true
    rationale: "CDP cannot reproduce a real Esc exiting fullscreen (RESEARCH A1); it is checked in the headed UAT of 06-11 and documented as expected behaviour in PRIVACY-NOTES"

duration: 9min
completed: 2026-12-06
status: complete
---

# Phase 6 Plan 03: Hostile Pages Summary

**The palette frame is a manual popover in the top layer, mounted inside the top-most host modal dialog (else under html), so it draws above fullscreen video and dialogs; 12 vm unit tests and 11 hostile-page e2e tests show it stays transparent, 640px and 16px, key-isolated and non-invasive on dark, 6px/40px-root, reset, strict-CSP and global-hotkey hosts**

## Performance

- **Duration:** 9 min
- **Started:** 2026-12-06T12:22:50Z
- **Completed:** 2026-12-06T12:32:00Z
- **Tasks:** 3
- **Files modified:** 4 (2 created, 2 modified)

## Accomplishments

- Tracer: with a fullscreen `div` and a fullscreen `video`, `paletteCommand` returns `opened`, the field is focused, the panel's centre pixel is the panel colour (every channel at least 245, not the page's green) and typed keys reach only the palette. With a host `showModal()` dialog the iframe's parent is that dialog, typing reaches the palette, the host records no key, and the second command closes the frame and leaves `d.open` true.
- `public/palette-host.js` sets `popover="manual"` before insertion and calls `showPopover()` inside a try/catch (a fixed iframe is the fallback), and appends into the last `dialog:modal` else `document.documentElement`. It never exits fullscreen and never appends into the fullscreen element.
- `tests/palette-host.test.ts` runs the real script in a `node:vm` context against a recording fake: PDF and four non-http(s) protocols return `unsupported` with nothing created, every style declaration is `!important`, the last of two modal dialogs wins, a throwing `showPopover` still returns `opened`, close restores the remembered element's focus with `preventScroll`, the message listener registers once across five toggles and only `{ diggitPalette: 'close' }` closes.
- Hostile fixtures: dark `color-scheme` with a coloured host (frame pixel stays within 85 to 100 percent of the host), `font-size: 6px` and `40px` with `* { all: revert }` and `iframe { display: none !important }`, strict CSP with `frame-src 'none'`, and a page that handles `j k / ? space f` in capture and bubble phases.
- Host left untouched: `html` and `body` class and style, body `overflow` and scroll y 300 are identical before, during and after; `mouse.wheel` over the panel and over the dimmed area leaves scroll at 300 (a baseline page without the palette scrolls 400, so the check can fail).
- PRIVACY-NOTES gained `## Quick search palette`: the one iframe, exactly what the script reads, no page writes, `activeTab` only, the `app.html#/?q=...` hash handoff, D-10 and D-11.

## Task Commits

1. **Task 1: Top layer and modal-dialog mounting, fullscreen and modal e2e (tracer)** - `46ab30e` (feat)
2. **Task 2: Unit tests of the injected script and dark, root-size, CSP, hotkey fixtures** - `d693c33` (test)
3. **Task 3: Host untouched, wheel, focus edge cases, JS focus trap, privacy notes** - `af2ce1f` (test)

Tracer feedback gate: the tracer `<verify>` is automated-only, so it ran end to end before expansion (`pnpm check`, `pnpm build:e2e`, `playwright test e2e/palette-hostile.spec.ts e2e/palette.spec.ts`: 8 passed). Logged: Tracer verified end-to-end, expanding.

## Files Created/Modified

- `public/palette-host.js` - manual popover plus `showPopover()`, parent is the last `dialog:modal`
- `tests/palette-host.test.ts` - vm-context unit tests of the injected script
- `e2e/palette-hostile.spec.ts` - hostile fixtures and assertions for the Host frame contract
- `.planning/PRIVACY-NOTES.md` - `## Quick search palette` section

## Decisions Made

- The frame document `src/entrypoints/palette/index.html` is unchanged: the wheel test passed with its existing `overscroll-none` root, so no fix was needed there.
- The focus-trap fixture asserts only the deterministic part; the measured outcome is annotated by the test and written into PRIVACY-NOTES.
- A headless tab loses focus after `page.screenshot`, so a test that screenshots before opening calls `page.bringToFront()` first (a test-side detail, not a product defect).

## Deviations from Plan

None - plan executed exactly as written. Two notes: the plan's `files_modified` lists `src/entrypoints/palette/index.html`, which needed no change (see Decisions), and the Task 2 unit tests were green on first run because the 06-01 script already met the behaviour list, so there is no separate RED commit.

## Issues Encountered

- One `pnpm check` run reported a single unit-test failure that did not reproduce in three re-runs (1044 passed each time) and is outside this plan's files; most likely a timing-sensitive test under load. Not investigated further (out of scope).

## D-11 measured outcome

In headless Chromium with a simple `focusin` trap that refocuses its own input, the palette field kept focus and held `abc`, the trap input stayed empty and the host's capture-phase listener recorded `[]`. Traps that also react to `focusout` or poll focus may still win; this stays the documented known limitation.

## Human-Check Items

- D-10: real Esc during fullscreen video (first Esc exits fullscreen at browser level, palette stays) cannot be reproduced by CDP; covered by the headed UAT in 06-11.
- Carried from 06-01 and 06-02: a real shortcut press granting `activeTab`, and the visual look of result rows.
- The seven Host frame points were asserted on real hostile fixtures (no screenshot baselines were taken in this plan); a visual review of the panel on a dark and a fullscreen host belongs in 06-11.

## Known Stubs

None added by this plan. The stubs listed in the 06-01 and 06-02 summaries (empty-query list, popup fallback) are unchanged.

## Threat Flags

None. T-06-08 (frame styling attacks), T-06-09 (modal and focus traps) and T-06-10 (host state) are mitigated and tested; `package.json` and `pnpm-lock.yaml` are unchanged (T-06-SC).

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

The overlay now holds up on hostile pages. 06-04 (popup fallback) and 06-05 (open-all and modified clicks) can build on it; 06-11 owns the headed checks (D-10, activeTab, visuals).

## Self-Check: PASSED

Created files exist (`tests/palette-host.test.ts`, `e2e/palette-hostile.spec.ts`); commits `46ab30e`, `d693c33`, `af2ce1f` are on `phase-6-palette`; `pnpm check` (1044 tests), `vitest run tests/palette-host.test.ts` (12 passed) and `playwright test e2e/palette-hostile.spec.ts e2e/palette.spec.ts` (16 passed) are green; `git diff --quiet package.json pnpm-lock.yaml` exits 0.

---
*Phase: 06-quick-search-palette*
*Completed: 2026-12-06*
