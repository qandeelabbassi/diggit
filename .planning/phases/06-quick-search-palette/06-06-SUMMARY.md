---
phase: 06-quick-search-palette
plan: 06
subsystem: ui
tags: [shadcn, base-ui, dialog, react, dexie, playwright, a11y]

requires:
  - phase: 06-quick-search-palette
    provides: Palette with its listbox, keyboard model and Open all option, popup variant (06-01, 06-02, 06-04, 06-05)
  - phase: 03-search
    provides: countLabel, StatusLine throttle pattern, useRows, optionId
provides:
  - generated shadcn dialog (Base UI), exempted from the black/white lint rule beside sheet and alert-dialog
  - the overlay as an always-open modal Dialog (PALETTE_PANEL_CLASS) whose scrim click and Esc both close the frame
  - useRecentIds(limit = 8), the newest ids without scanning the library
  - the throttled "Recent saves" / count label row (single polite live region)
  - SearchField showSlashHint
  - PaletteFooter({ mac }) and isMacPlatform()
affects: [06-07, 06-08, 06-09, 06-10, 06-11]

actuals:
  tokens: 4600
  tasks: 3
  commits: 3
plan_head_before: 4e273b79c94f9fcad6e8d5613d6f0ca41bd705f8
plan_head_after: 87e872d6548274f592d8d5e1af5df13f991f241d
commits: 3

tech-stack:
  added: []
  patterns:
    - "The generated dialog is composed (DialogPortal + DialogOverlay + the Base UI Popup) rather than DialogContent, because DialogContent exposes no way to stop its own scrim fade; dialog.tsx stays unedited"
    - "A field inside a portal is handed over through a ref callback that stores the node in state, so focus effects run when it mounts"
    - "onClose is wrapped in a ref-guarded close(), so Enter, Esc and the scrim can race without sending palette.close twice"

key-files:
  created:
    - src/components/ui/dialog.tsx
    - src/hooks/use-recent-ids.ts
    - src/components/palette/palette-footer.tsx
  modified:
    - eslint.config.js
    - src/components/palette/palette.tsx
    - src/components/search-field.tsx
    - e2e/palette.spec.ts
    - tests/lint-rule.test.ts

key-decisions:
  - "Overlay uses DialogPortal + DialogOverlay + DialogPrimitive.Popup composed in palette.tsx (the UI-SPEC A2 fallback), because the generated DialogContent has no overlay className"
  - "Footer key caps are role=img with an aria-label, so the label is valid ARIA on a kbd and a screen reader hears the words"
  - "The label row keeps its last text while a search is in flight (undefined means keep), so it never flashes an empty or stale-wrong string"

patterns-established:
  - "useThrottledText(text, initial): one visible change per 500 ms, undefined keeps the current text (same throttle as StatusLine)"

requirements-completed: [QS-01]

coverage:
  - id: D1
    description: "The overlay is a modal Dialog titled Search Diggit; a click on the scrim closes the frame, Esc closes it whatever the query, the next open starts empty, and the dialog itself never animates"
    requirement: QS-02
    verification:
      - kind: e2e
        ref: "e2e/palette.spec.ts#the overlay is a modal dialog that never animates; a scrim click and Esc close it (QS-02, D-04)"
        status: pass
      - kind: e2e
        ref: "e2e/palette.spec.ts#arrows clamp, Esc closes and forgets the query, a click opens, and the host sees no key (QS-02, QS-03)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Before typing the palette lists the 8 newest saves in the full page's browse order, row 1 selected, label Recent saves, no Open all option, no / hint; after typing the label reads the full page's count text"
    requirement: QS-01
    verification:
      - kind: e2e
        ref: "e2e/palette.spec.ts#before typing the palette lists the 8 newest saves, in the full page order, under Recent saves (D-02)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The footer lists labelled key hints (Up arrow, Down arrow, Enter, Command or Control, Escape) in a list named Keyboard shortcuts; move and background hide below 560px; Tab never leaves the panel"
    requirement: QS-02
    verification:
      - kind: e2e
        ref: "e2e/palette.spec.ts#the footer lists labelled key hints that shrink below 560px, and Tab stays inside the panel (D-04)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The panel geometry (640px, 20 percent from the top, 8 rows visible, never past 3/4 of a short window) and the scrim look right on a real page"
    verification: []
    human_judgment: true
    rationale: "No assertion measures panel geometry or the scrim here; the geometry and screenshot checks are owned by 06-11"
  - id: D5
    description: "Live update while the palette is open keeps the selection on the same item id"
    verification: []
    human_judgment: true
    rationale: "Implemented by the existing selectedId swap rule; no e2e adds an item while the palette is open (as flagged in the plan)"

duration: 11min
completed: 2026-12-06
status: complete
---

# Phase 6 Plan 06: Dialog Shell, Recent Saves and Footer Summary

**The palette overlay is now a modal Base UI Dialog (no animation, scrim click and Esc close it through one idempotent path) that opens on the 8 newest saves under a throttled "Recent saves" label row, with a labelled key-hint footer and Tab trapped in the panel**

## Performance

- **Duration:** about 11 min
- **Started:** 2026-12-06T12:50:00Z
- **Completed:** 2026-12-06T13:02:00Z
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files modified:** 9 (3 created, 6 modified; package.json and pnpm-lock.yaml unchanged)

## Accomplishments

- Tracer: the overlay is an always-open Dialog; `document.getAnimations()` holds nothing from the dialog right after opening (only the field's own 150 ms focus colour transition), a click at (20, 20) on the scrim removes the frame, and Esc after typing removes it and the next open is empty.
- Before typing, `useRecentIds(8)` reads the head of the `sortDate` index and the palette shows those 8 rows in the same order as the full page's browse list, row 1 selected, label `Recent saves`, no Open all option; with a query the label row reads the full page's `countLabel` text.
- `SearchField` takes `showSlashHint` (default true); the palette passes false, the full page keeps its `/` hint (asserted in the same e2e).
- `PaletteFooter` shows labelled key caps in a list named `Keyboard shortcuts`; at a 500px viewport `move` and `background` are hidden; Tab and Shift+Tab never leave the panel.

## Task Commits

1. **Task 1: Dialog shell, scrim click and Esc close (tracer)** - `a959c53` (feat)
2. **Task 2: Recent saves, label row, no slash hint** - `b5ba5ae` (feat)
3. **Task 3: Footer key hints, Tab inside the panel** - `87e872d` (feat)

Tracer feedback gate: the tracer `<verify>` is automated-only, so it was re-run end to end (`pnpm check`-equivalent lint/typecheck, `pnpm build:e2e`, `playwright test e2e/palette.spec.ts e2e/palette-popup.spec.ts`: 12 passed, 1 opt-in skipped) before Task 2. Logged: Tracer verified end-to-end, expanding.

## Files Created/Modified

- `src/components/ui/dialog.tsx` - generated shadcn dialog (Base UI), not edited
- `eslint.config.js` - dialog.tsx joins the black/white exemption with sheet.tsx and alert-dialog.tsx
- `src/components/palette/palette.tsx` - `PALETTE_PANEL_CLASS`, the Dialog shell, `close()` guard, popup Esc on window, recent ids, label row, footer
- `src/hooks/use-recent-ids.ts` - `useRecentIds(limit = 8)`
- `src/components/search-field.tsx` - `showSlashHint`
- `src/components/palette/palette-footer.tsx` - `PaletteFooter`, `isMacPlatform`
- `e2e/palette.spec.ts` - three new tests (dialog shell, recent saves and label, footer and Tab)
- `tests/lint-rule.test.ts` - the exemption test now lists dialog.tsx as exempt and uses card.tsx as the "other primitive" that still fails

## Decisions Made

- See `key-decisions`. In short: composed Dialog parts instead of `DialogContent` (the plan's own fallback), `role="img"` on labelled key caps, and a label row that keeps its last text while a search is in flight.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Lint-rule unit test asserted dialog.tsx still fails bg-black/10**
- **Found during:** Task 1
- **Issue:** `tests/lint-rule.test.ts` used `src/components/ui/dialog.tsx` as the example of "another generated primitive" that must still fail the black/white rule; the planned exemption makes that false.
- **Fix:** The "passes in exactly" test now lists sheet, alert-dialog and dialog; the "still fails" test uses `src/components/ui/card.tsx`.
- **Files modified:** tests/lint-rule.test.ts
- **Verification:** `vitest run tests/lint-rule.test.ts` 23 passed
- **Committed in:** a959c53

**2. [Rule 3 - Blocking] Generated DialogContent cannot stop its scrim fade**
- **Found during:** Task 1
- **Issue:** `DialogContent` renders its own `DialogOverlay` with `animate-in fade-in-0` and takes no overlay className.
- **Fix:** The documented UI-SPEC A2 fallback: `DialogPortal` + `DialogOverlay` (with `duration-0 data-open:animate-none data-closed:animate-none`) + `DialogPrimitive.Popup` composed in palette.tsx; dialog.tsx is untouched. `PALETTE_PANEL_CLASS` therefore also carries the positioning (`fixed inset-x-4 top-1/5 z-50 mx-auto sm:max-w-160`) that the generated content would have supplied.
- **Files modified:** src/components/palette/palette.tsx
- **Verification:** the new e2e finds no dialog animation after opening
- **Committed in:** a959c53

**3. [Rule 1 - Bug] Palette field now mounts inside a portal**
- **Found during:** Task 1
- **Issue:** the mount-time focus effect would run before the portal's field exists.
- **Fix:** a ref callback stores the field node in state and the focus and `palette-ready` mark effect depends on it.
- **Files modified:** src/components/palette/palette.tsx
- **Committed in:** a959c53

**4. Test wording:** the plan says `document.getAnimations()` is empty right after opening. The SearchField's own existing 150 ms `transition-colors` focus transition (not a dialog animation) is briefly present, so the e2e asserts no animation other than that input-group colour transition right after opening, then polls the total to 0. No new transition was added and none removed from SearchField.

**5. Tab e2e polls:** after a Tab the dialog's focus guards hand focus back to the panel a moment later (one early run saw focus transiently outside); the e2e polls `insidePanel` after each Tab rather than reading it immediately.

---

**Total deviations:** 3 auto-fixed (2 bug, 1 blocking), 2 test-shape notes. **Impact on plan:** no behaviour differs from the plan; `package.json` and `pnpm-lock.yaml` unchanged.

## Issues Encountered

- `tests/lint-rule.test.ts` timed out once at 5 s on ESLint cold start in a full `pnpm check` run and passed on re-run, as warned; not changed.

## Known Stubs

None.

## Human-Check Items

- Look of the overlay on a real page: 640px panel at 20 percent from the top over the light scrim, 8 rows visible, label row and footer (D4 above); for the headed UAT and geometry/screenshot assertions in 06-11.

## Threat Flags

None. T-06-22 (recent saves visible in the cross-origin frame) is accepted as planned; T-06-SC is mitigated (`git diff --quiet package.json pnpm-lock.yaml` exits 0).

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 06-08 can point `initialFocus` at the Open Diggit button when the field is disabled (it is a function returning `inputRef.current` today) and build the list states into the same list area.
- The footer's right end is free for `ShortcutHint variant="footer"` (06-09).
- QS-02 stays Pending: Cmd/Ctrl+Enter (background open) is still owned by 06-08.

## Self-Check: PASSED

- Files exist: `src/components/ui/dialog.tsx`, `src/hooks/use-recent-ids.ts`, `src/components/palette/palette-footer.tsx` (FOUND).
- Commits `a959c53`, `b5ba5ae`, `87e872d` are ancestors of HEAD on `phase-6-palette`; `git rev-list --count 4e273b7..HEAD` is 3.
- Acceptance criteria re-run: "bg-black/10" in dialog.tsx 1; dialog.tsx in eslint.config.js 1; package.json and pnpm-lock.yaml clean; `export const PALETTE_PANEL_CLASS` 1 (with top-1/5, sm:max-w-160, data-open:animate-none); "Search Diggit" 2; "getAnimations" in the e2e; `limit(limit)` 1; `showSlashHint` 3; "Recent saves" in palette.tsx and the e2e; `aria-label="Keyboard shortcuts"` 1; `export function isMacPlatform` 1; `@max-narrow:hidden` 2; "Keyboard shortcuts" and "Up arrow" in the e2e: all PASS.
- Verification: `pnpm check` exit 0 (1072 passed, 1 skipped; one earlier run hit the known lint-rule cold-start timeout and passed on re-run); `pnpm build:e2e` ok; `playwright test e2e/palette.spec.ts e2e/palette-popup.spec.ts e2e/search.spec.ts` 17 passed, 1 opt-in skipped.

---
*Phase: 06-quick-search-palette*
*Completed: 2026-12-06*
