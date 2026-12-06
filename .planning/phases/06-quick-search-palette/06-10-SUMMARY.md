---
phase: 06-quick-search-palette
plan: 10
subsystem: ui
tags: [kitchen-sink, playwright, axe, screenshots, shadcn, base-ui, react]

requires:
  - phase: 06-quick-search-palette
    provides: PaletteView, PaletteRow, PaletteFooter (06-05, 06-06, 06-08); ShortcutHint, ShortcutKeys, footer variant and unassigned line (06-07, 06-09)
provides:
  - kitchen-sink.html?view=phase6, the Phase 6 view: every palette state and every shortcut-hint state from props, no database
  - e2e/sink-palette.spec.ts with 6 cases (screenshot and axe, hover fills and popover and type scale and 56px rows, narrow rules) in light and dark
  - 14 darwin baselines under e2e/sink-palette.spec.ts-snapshots/
  - idPrefix on PaletteView and inputId on SearchField (many palettes on one page with unique ids)
  - the shortcut hint button's accessible name now contains its visible text
affects: [06-11]

actuals:
  tokens: 11500
  tasks: 2
  commits: 2
plan_head_before: 749bc793044ac9b92c302c65601d6a4fc5d1bebe
plan_head_after: b1015d57c2f4bf9c2ef3c24713380b6b12bf068a
commits: 2

tech-stack:
  added: []
  patterns:
    - "A sink view renders the real palette components from props over a fake host (plain page background plus a foreground/10 scrim), with the host-page positioning classes taken out of the panel"
    - "Several palettes on one page get unique element ids through an idPrefix; production leaves it unset and keeps the ids it had"
    - "Hover and popover fill traps are asserted as computed colours (the key cap fill must differ from the hovered or expanded button fill), then baselined"

key-files:
  created:
    - src/entrypoints/kitchen-sink/Phase6Sink.tsx
    - e2e/sink-palette.spec.ts
    - e2e/sink-palette.spec.ts-snapshots/ (14 darwin PNGs)
    - .planning/phases/06-quick-search-palette/deferred-items.md
  modified:
    - src/entrypoints/kitchen-sink/KitchenSink.tsx
    - src/components/palette/palette.tsx
    - src/components/search-field.tsx
    - src/components/shortcut-hint.tsx
    - e2e/shortcut.spec.ts

key-decisions:
  - "idPrefix and inputId are optional props that default to the production ids ('palette-results', 'search-input'), so only the sink changes behaviour"
  - "The hint button's aria-label is built from the visible key text (Ctrl Shift K, Shift Command K) rather than the spoken words, and the key caps are separated by whitespace, so the name contains the visible text"
  - "The sink shows the unavailable sentence at 520px only; the broken 640px combination with the hint is logged in deferred-items.md, not baselined"

patterns-established:
  - "Sink fixtures are local to the sink file and synthetic (no real titles, names or links)"

requirements-completed: []

coverage:
  - id: D1
    description: "The Phase 6 sink renders every palette state (recent saves, results with the edge rows, Open all at rest, selected and singular, no match, first run, importing, error, loading skeleton, popup form) and every shortcut-hint state (footer Mac and non-Mac, assigned and unassigned, 400px; inline Mac, Windows, unassigned, narrow; inside each status state) in light and dark, and passes axe with no violations"
    requirement: QS-01
    verification:
      - kind: e2e
        ref: "e2e/sink-palette.spec.ts#phase 6 sink: light screenshot and axe"
        status: pass
      - kind: e2e
        ref: "e2e/sink-palette.spec.ts#phase 6 sink: dark screenshot and axe"
        status: pass
    human_judgment: false
  - id: D2
    description: "Kbd, Button size xs, PopoverTitle and PopoverDescription render at 12 or 14px and weight 400 or 600; a key cap inside a hovered or popover-expanded xs ghost button keeps a visible fill; the shortcut popover opens from the assigned hint, is axe-clean, closes on Esc and returns focus"
    requirement: QS-05
    verification:
      - kind: e2e
        ref: "e2e/sink-palette.spec.ts#phase 6 sink: light hover fills, the shortcut popover, the type scale and the 56px row"
        status: pass
      - kind: e2e
        ref: "e2e/sink-palette.spec.ts#phase 6 sink: dark hover fills, the shortcut popover, the type scale and the 56px row"
        status: pass
    human_judgment: false
  - id: D3
    description: "Every palette row is exactly 56px (with and without a snippet, with a 2,000-character post, an 80-character handle, an unbroken 200-character string and both Badges) and so is every skeleton row; the overlay panel is 640px, the narrow panel 400px, and the popup stays within 592px"
    requirement: QS-01
    verification:
      - kind: e2e
        ref: "e2e/sink-palette.spec.ts#phase 6 sink: light hover fills, the shortcut popover, the type scale and the 56px row"
        status: pass
    human_judgment: false
  - id: D4
    description: "Narrow backstops: 400px panels and a 520px full page hide the date, the move and background footer hints and the words from any page, keep Change shortcut, show nothing overflowing and never scroll sideways; baselines in both themes"
    requirement: QS-05
    verification:
      - kind: e2e
        ref: "e2e/sink-palette.spec.ts#phase 6 sink: light narrow: 400px panels and a 520px page keep the date, hint words and overflow rules"
        status: pass
      - kind: e2e
        ref: "e2e/sink-palette.spec.ts#phase 6 sink: dark narrow: 400px panels and a 520px page keep the date, hint words and overflow rules"
        status: pass
    human_judgment: false
  - id: D5
    description: "Linux baselines for the new screenshots"
    verification: []
    human_judgment: true
    rationale: "Linux PNGs come from the CI update-snapshots workflow after the branch is pushed; they cannot be generated locally. Until then the new screenshot assertions fail on CI by design (plan Flagged Assumptions)"

duration: 22min
completed: 2026-12-06
status: complete
---

# Phase 6 Plan 10: Kitchen-sink proof of the palette and shortcut-hint states Summary

**One deterministic kitchen-sink page (?view=phase6) now shows every palette and shortcut-hint state of the UI-SPEC in light and dark at 640px, 400px and a 520px page, axe-clean, with the type scale, the hover and popover fills and the 56px row asserted and 14 darwin baselines committed**

## Performance

- **Duration:** about 22 min
- **Started:** 2026-12-06T13:41:00Z
- **Completed:** 2026-12-06T14:03:00Z
- **Tasks:** 2 (1 tracer, 1 auto)
- **Files modified:** 22 (7 code and spec files, 14 PNGs, deferred-items.md)

## Accomplishments

- `Phase6Sink` renders `PaletteView` from props over a fake host: recent saves with row 1 selected; results split over two panels so no list scrolls (keyword highlights, Similar in meaning at rest and selected, title-less author row, saved comment, opened Check, 2,000-character post, 80-character handle, unbroken string, no text, both Badges, Open all at rest, selected and singular); 400px versions; no match, first run, importing, error, loading skeleton; the popup form; the footer for Mac and non-Mac, assigned and unassigned, at 640 and 400px; the inline hint (Mac, Windows, unassigned, narrow, hidden whole); the hint inside each Phase 3 status state; `Button size="xs"` with key caps.
- `e2e/sink-palette.spec.ts` proves it: screenshot and axe per theme, popover baseline and axe with it open, computed type scale, hover and expanded fills, 56px rows, panel widths, popup at most 592px, and the 400px and 520px narrow rules.
- The sink uncovered two real defects (one fixed, one logged); see Deviations.

## Task Commits

1. **Task 1: End-to-end kitchen-sink Phase 6 view (tracer)** - `dfa8e9f` (feat)
2. **Task 2: Hover fills, the shortcut popover, the type scale and the 56px row** - `b1015d5` (test)

Tracer feedback gate: the tracer `<verify>` is automated-only, so it was re-run end to end (`pnpm check`, `pnpm verify:build`, `pnpm build:e2e`, `playwright test e2e/sink-palette.spec.ts e2e/sink.spec.ts`, 31 passed) before the expansion task. Logged: Tracer verified end-to-end, expanding.

## Files Created/Modified

- `src/entrypoints/kitchen-sink/Phase6Sink.tsx` - the Phase 6 view and its synthetic fixtures
- `src/entrypoints/kitchen-sink/KitchenSink.tsx` - `?view=phase6` switch
- `e2e/sink-palette.spec.ts` - six cases, two themes
- `e2e/sink-palette.spec.ts-snapshots/` - full page, popover, xs hover, meaning-row hover, 400px results and long text, 520px page, per theme
- `src/components/palette/palette.tsx` - optional `idPrefix` on `PaletteView`
- `src/components/search-field.tsx` - optional `inputId`
- `src/components/shortcut-hint.tsx` - accessible name and key spacing (see Deviations)
- `e2e/shortcut.spec.ts` - the hint button name expectations follow the new label
- `.planning/phases/06-quick-search-palette/deferred-items.md` - the unavailable-sentence overflow

## Decisions Made

See `key-decisions`. The sink fixtures are all local and synthetic (T-06-21): no database is loaded and no real profile is read.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Several palettes on one page repeat element ids**
- **Found during:** Task 1
- **Issue:** `PaletteView` fixed the list id (`palette-results`), the option ids and, through `SearchField`, the input id (`search-input`). The plan puts 20 palettes on one page, so axe's id-reference checks could not pass.
- **Fix:** optional `idPrefix` on `PaletteView` and `inputId` on `SearchField`; unset (production) keeps the exact old ids.
- **Files modified:** src/components/palette/palette.tsx, src/components/search-field.tsx
- **Verification:** axe clean on the sink; `palette.spec.ts` and `shortcut.spec.ts` pass (22 passed)
- **Committed in:** dfa8e9f

**2. [Rule 1 - Bug] The inline shortcut hint failed axe `label-content-name-mismatch`**
- **Found during:** Task 1 (first axe run, light and dark)
- **Issue:** the trigger's `aria-label` ("...Shift Command K, from any page", "...Control Shift K...") did not contain its visible text: the key caps and "from any page" were adjacent with no whitespace, and Windows shows `Ctrl` while the label said `Control` (WCAG 2.5.3 Label in Name). The app's own e2e never ran axe with an assigned shortcut.
- **Fix:** the label is built from the visible key text (`Ctrl Shift K`, `Shift Command K`) without the comma, and whitespace sits between the caps and before the words (invisible in the flex row). The footer's key-cap group label is unchanged.
- **Files modified:** src/components/shortcut-hint.tsx, e2e/shortcut.spec.ts (expected button names)
- **Verification:** axe clean in both themes; `e2e/shortcut.spec.ts` 22 passed with `palette.spec.ts`
- **Committed in:** dfa8e9f

**3. [Rule 1 - Bug, deferred not fixed] The unavailable sentence overflows into Retry beside the inline hint**
- **Found during:** Task 1 (viewing the 640px baseline)
- **Issue:** with the semantic unavailable sentence and the full hint in one row, the status `p` is 538px wide in a 481px box at 1280px and 768px (273px at 560px), so the sentence spills about 57px or more over Retry. The 06-07 and 06-09 geometry checks only assert box containment. Measured on the real app with the embedder failed.
- **Fix:** not applied: it predates this plan, and every fix (hide the hint whenever the sentence shows, or show key caps only above a wider container) changes the UI-SPEC "Shortcut hint on the full page" rule and the 06-09 e2e that expects the hint back at 1280px. Logged in `deferred-items.md` with the measurements. The sink renders the unavailable state at 520px only (the UI-SPEC list), where the hint is hidden, so no broken look is baselined.
- **Files modified:** .planning/phases/06-quick-search-palette/deferred-items.md

**4. Popup wrapper uses a ring, not a border.** A 1px border made the measured popup panel 594px; a ring keeps the 592px inner box the assertion measures (Task 2, `b1015d5`).

**5. Extra baselines.** Beyond the plan's list, the narrow backstops produced `sink-phase6-400-results`, `sink-phase6-400-long-text` and `sink-phase6-narrow` baselines in both themes; the plan names them in its truths.

---

**Total deviations:** 2 auto-fixed (1 blocking, 1 bug), 1 bug deferred, 2 notes. **Impact on plan:** the two fixes were needed for axe to pass; `package.json` and `pnpm-lock.yaml` unchanged.

## Issues Encountered

- The first sink-phase6 run reported 11 `label-content-name-mismatch` nodes; resolved by deviation 2 after two iterations (the Mac fix first, then Windows `Ctrl`, then key spacing).
- `tests/lint-rule.test.ts` did not time out in any run.

## Known Stubs

None. The fixtures are intentional synthetic data on a page that never ships.

## Human-Check Items

- Linux baselines (D5): after the branch is pushed, add the `update-snapshots` label to the PR (or dispatch the workflow), review and commit the new Linux PNGs. 06-11 adds this spec to the workflow.
- Decision on the unavailable-sentence overflow (`deferred-items.md` item 1).
- Footer and unassigned-line look at narrow width were reviewed from the darwin PNGs only (headed UAT and a real Windows or Linux shortcut sample remain 06-11).

## Threat Flags

None. T-06-20: `pnpm verify:build` passes ("assert-build passed"), the sink stays out of the package. T-06-21: fixtures only. T-06-SC: `git diff --quiet package.json pnpm-lock.yaml` exits 0.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 06-11 can add `e2e/sink-palette.spec.ts` to the update-snapshots workflow and own the real-frame, popup, reduced-motion, performance and headed checks.
- QS-01, QS-02 and QS-05 stay Pending: 06-11 also declares all five Phase 6 requirements, so the shared-ID gate holds them until it finishes.

## Self-Check: PASSED

- Files exist: `Phase6Sink.tsx`, `e2e/sink-palette.spec.ts`, `deferred-items.md`, all 14 PNGs under `e2e/sink-palette.spec.ts-snapshots/` (including `sink-phase6-light-chromium-darwin.png`, `sink-phase6-dark-chromium-darwin.png`, `sink-phase6-popover-light-chromium-darwin.png`, `sink-phase6-popover-dark-chromium-darwin.png`).
- Commits `dfa8e9f` and `b1015d5` are ancestors of HEAD; `git rev-list --count 749bc79..HEAD` is 2 before this summary.
- Acceptance: `grep -c phase6 KitchenSink.tsx` 2; Phase6Sink.tsx contains "Open 1 result in Diggit", "Similar in meaning" and "Ctrl+Shift+K"; spec contains "sink-phase6-popover", `style.fontWeight` checks and the 56 assertions; `pnpm verify:build` passes.
- Verification: `pnpm check` (1089 passed), `pnpm verify:build`, `pnpm build:e2e`, `playwright test e2e/sink-palette.spec.ts` 6 passed, `e2e/sink.spec.ts` and `e2e/shortcut.spec.ts` and `e2e/palette.spec.ts` pass, `git diff --quiet package.json pnpm-lock.yaml` exits 0.

---
*Phase: 06-quick-search-palette*
*Completed: 2026-12-06*
