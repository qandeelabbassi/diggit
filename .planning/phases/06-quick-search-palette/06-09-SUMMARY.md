---
phase: 06-quick-search-palette
plan: 09
subsystem: ui
tags: [mv3, chrome-commands, shadcn, base-ui, playwright, react]

requires:
  - phase: 06-quick-search-palette
    provides: parseShortcut, useShortcut, ShortcutHint inline variant and the shortcuts.open message (06-07); PaletteFooter, PaletteView and Palette with the list states (06-06, 06-08)
provides:
  - ShortcutHint footer variant (key caps plus Change shortcut) wired into PaletteFooter
  - the unassigned line "No shortcut set · Set one" in both places, with no banner, toast or icon
  - hideWhenNarrow on ShortcutHint, set by the full page while the semantic unavailable sentence shows
  - shortcutOverride() and diggitPageHooks.setShortcut (non-production test seam for the live re-read)
  - Change shortcut closes the overlay and the popup after Chrome's page opens
affects: [06-10, 06-11]

actuals:
  tokens: 4750
  tasks: 2
  commits: 2
plan_head_before: c2b2fa72df66df34b247af77c4c4c8eeb75f5248
plan_head_after: cda4d182da4d4fc5ce1d58a597576535ad9210a0
commits: 2

tech-stack:
  added: []
  patterns:
    - "A test seam that replaces a browser answer lives on diggitPageHooks behind the MODE !== 'production' guard and replaces only the value; the real re-read path (focus, visibilitychange) still runs"
    - "The hint hides whole at narrow widths with @max-narrow:hidden, never truncated; the footer keeps its button and drops only the key caps"

key-files:
  created: []
  modified:
    - src/components/shortcut-hint.tsx
    - src/components/palette/palette-footer.tsx
    - src/components/palette/palette.tsx
    - src/hooks/use-shortcut.ts
    - src/lib/test-hooks.ts
    - src/entrypoints/app/App.tsx
    - e2e/shortcut.spec.ts

key-decisions:
  - "The palette closes through its once-only close() (not the raw onClose) after Change shortcut, so a racing Esc or scrim click cannot close twice"
  - "The footer key caps are one role=img group named 'Quick search shortcut: {spoken}', hidden with the caps at narrow widths"
  - "The results listbox got tabIndex={-1}: Chrome made the scrolling container a tab stop between the field and the footer, so Tab from the field did not reach Change shortcut"

patterns-established:
  - "Palette footer right slot: ShortcutHint variant=footer at ml-auto, fed by a state override (kitchen sink) or the live read"

requirements-completed: []

coverage:
  - id: D1
    description: "The palette footer shows the live key caps and Change shortcut; Tab from the field reaches it, Shift+Tab returns, and Enter opens chrome://extensions/shortcuts and removes the overlay frame"
    requirement: QS-05
    verification:
      - kind: e2e
        ref: "e2e/shortcut.spec.ts#the palette footer shows the live shortcut; Change shortcut is one Tab away, opens Chrome settings and closes the overlay"
        status: pass
    human_judgment: false
  - id: D2
    description: "When the command is unassigned both the status row and the palette footer show 'No shortcut set · Set one' with no alert, toast or banner, and Set one opens Chrome's shortcut settings"
    requirement: QS-05
    verification:
      - kind: e2e
        ref: "e2e/shortcut.spec.ts#unassigned: one quiet line with Set one, no banner, toast or alert, and it opens Chrome settings"
        status: pass
      - kind: e2e
        ref: "e2e/shortcut.spec.ts#the palette footer says No shortcut set · Set one when Chrome left the command unassigned"
        status: pass
    human_judgment: false
  - id: D3
    description: "Returning to the page (window focus) after a changed binding shows the new keys without a reload"
    requirement: QS-05
    verification:
      - kind: e2e
        ref: "e2e/shortcut.spec.ts#returning to the page after changing the shortcut shows the new keys without a reload"
        status: pass
    human_judgment: false
  - id: D4
    description: "At 520px 'from any page' hides and the key caps stay; while the semantic unavailable sentence shows at 520px the whole hint hides and returns at 1280px; the hint is visible while the field is disabled on first run"
    requirement: QS-05
    verification:
      - kind: e2e
        ref: "e2e/shortcut.spec.ts#narrow: from any page hides and the key caps stay; the whole hint gives way to the unavailable sentence"
        status: pass
      - kind: e2e
        ref: "e2e/shortcut.spec.ts#the hint stays visible while the field is disabled on first run"
        status: pass
    human_judgment: false
  - id: D5
    description: "The footer's narrow-width look (key caps dropped, Change shortcut kept) and the unassigned line's spacing and underline read well in light and dark"
    verification: []
    human_judgment: true
    rationale: "Pixel look was not screenshot-reviewed; headed UAT and baselines are 06-11. A real Windows or Linux shortcut string sample is also a 06-11 check (RESEARCH A5)"

duration: 20min
completed: 2026-12-06
status: complete
---

# Phase 6 Plan 09: Shortcut hint in the palette footer and the unassigned state Summary

**The palette footer now shows the live quick-search key caps with a Change shortcut button that opens Chrome's page and closes the overlay; unassigned reads a quiet "No shortcut set · Set one" in both places, the keys refresh on return without a reload, and narrow widths hide the hint instead of truncating it**

## Performance

- **Duration:** 20 min
- **Started:** 2026-12-06T13:15:00Z
- **Completed:** 2026-12-06T13:35:00Z
- **Tasks:** 2
- **Files modified:** 7

## Accomplishments
- `ShortcutHint` gained the footer variant, the unassigned line and `hideWhenNarrow`; `PaletteFooter` renders it at the right end and `Palette` closes after Chrome's page opens (overlay and popup).
- Test seam `diggitPageHooks.setShortcut` and `shortcutOverride()` (non-production only) let e2e prove the real re-read path; `pnpm verify:build` confirms no hook string reaches production.
- Seven e2e cases in `e2e/shortcut.spec.ts` (tracer path, unassigned in both places, re-read to Alt Shift P, 520px rules, disabled field, footer unassigned) all pass, and `palette.spec.ts`, `semantic-status.spec.ts` and `palette-popup.spec.ts` still pass.

## Task Commits

1. **Task 1: End-to-end shortcut in the palette footer (tracer)** - `0f45a07` (feat)
2. **Task 2: The unassigned state, the live re-read seam, narrow rules, disabled field** - `cda4d18` (feat)

**Plan metadata:** recorded in the docs commit that follows this summary.

## Files Created/Modified
- `src/components/shortcut-hint.tsx` - footer variant, unassigned line, `hideWhenNarrow` (all three landed in the Task 1 commit; Task 2 wired them)
- `src/components/palette/palette-footer.tsx` - `shortcut?` and `onShortcutOpened`, `ShortcutHint variant="footer"` at the right end
- `src/components/palette/palette.tsx` - `PaletteView` passes `shortcut` and `onShortcutOpened`; `Palette` passes `close`; listbox `tabIndex={-1}`
- `src/hooks/use-shortcut.ts` - reads `shortcutOverride()` in place of `commands.getAll`
- `src/lib/test-hooks.ts` - `shortcutOverride()` and `setShortcut`
- `src/entrypoints/app/App.tsx` - `hideWhenNarrow` while the unavailable sentence shows
- `e2e/shortcut.spec.ts` - tracer plus edge-state cases

## Decisions Made
- Close through `close()`, the palette's once-only guard, rather than the raw `onClose`.
- The footer's key caps are a single `role="img"` group labelled `Quick search shortcut: {spoken}`.
- No change to `scripts/assert-build.mjs`: the seam rides on `diggitPageHooks`, already pinned.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The results listbox was a keyboard tab stop**
- **Found during:** Task 1 (tracer e2e)
- **Issue:** Tab from the field landed on the scrolling `role="listbox"` container (Chrome makes scroll containers focusable) instead of Change shortcut, so the footer was two stops away and the combobox pattern (focus stays in the field, `aria-activedescendant`) was broken for keyboard users.
- **Fix:** `tabIndex={-1}` on the listbox container.
- **Files modified:** src/components/palette/palette.tsx
- **Verification:** the tracer e2e (Tab, Shift+Tab, Tab) passes; palette.spec.ts focus-trap test still passes.
- **Committed in:** 0f45a07

---

**Total deviations:** 1 auto-fixed (1 bug)
**Impact on plan:** Needed for the plan's "Tab from the field reaches Change shortcut" truth. No scope creep.

## Issues Encountered
- Task 1's commit also carries the unassigned line and `hideWhenNarrow` inside `shortcut-hint.tsx` (one file written whole; hunk staging is not available), so the Task 2 commit holds the seam, the hook change, App wiring and the e2e cases for them.
- Four cases in `e2e/palette-hostile.spec.ts` fail on the first-run state their empty profile opens on (disabled field cannot be focused; panel centre pixel 242 vs 245). They do not touch the hint and are logged in `deferred-items.md` for 06-11.

## Known Stubs

None.

## Threat Flags

None. T-06-19 mitigated: `setShortcut` sits inside the `enabled` block and `pnpm verify:build` passes ("assert-build passed"). T-06-SC: `git diff --quiet package.json pnpm-lock.yaml` exits 0.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness
- 06-10 and 06-11 can build on the footer hint; the kitchen sink can pass `shortcut` to `PaletteView` to render each state.
- Headed checks left for 06-11: real Windows or Linux shortcut strings, light and dark look of the footer at narrow width.

## Self-Check: PASSED

- Files: all seven modified files exist; deferred-items.md exists.
- Commits `0f45a07` and `cda4d18` are ancestors of HEAD.
- Acceptance greps: `variant="footer"` 1, `onShortcutOpened` 4, `No shortcut set` 2, `Set one` 2, `setShortcut` 2, `export function shortcutOverride` 1, `hideWhenNarrow` in App.tsx 1; e2e contains "Alt Shift P", "520", "Change shortcut" and "Shift+Tab".
- `pnpm check` (1089 tests) and `pnpm verify:build` pass; Playwright: shortcut, palette, semantic-status and palette-popup specs pass (30 passed, 1 skipped).

---
*Phase: 06-quick-search-palette*
*Completed: 2026-12-06*
