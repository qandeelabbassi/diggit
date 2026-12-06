---
phase: 06-quick-search-palette
plan: 07
subsystem: ui
tags: [mv3, chrome-commands, shadcn, base-ui, popover, playwright, vitest]

requires:
  - phase: 06-quick-search-palette
    provides: PALETTE_COMMAND, the sender-checked palette message handlers and bgMsg protocol (06-01, 06-02, 06-05)
provides:
  - parseShortcut, ShortcutKey and SHORTCUTS_URL (one tested parser for Chrome's shortcut string)
  - useShortcut (live read of the palette command, re-read on focus and visibilitychange)
  - ShortcutKeys, ChangeShortcutButton and ShortcutHint (inline variant) for reuse by Phase 5 Settings and 06-09
  - generated shadcn popover (Base UI)
  - StatusLine trailing slot, outside the live region
  - the shortcuts.open message and onShortcutsOpen
affects: [06-09, 06-10, 06-11, phase-05-settings]

actuals:
  tokens: 6000
  tasks: 2
  commits: 2
plan_head_before: 9f7c3b5f408521949e8138959f20c06b382ac427
plan_head_after: d73d10bd06b54a4522c3ec6b28d77821a21fa5ee
commits: 2

tech-stack:
  added: []
  patterns:
    - "A browser setting Diggit does not own is only read (commands.getAll) and linked: the worker opens the one fixed chrome:// URL on request, since extension pages cannot follow a chrome:// link"
    - "A status-row control that must not be announced is a trailing sibling of the live region, in a flex wrapper so inline-flex content adds no line-box height"

key-files:
  created:
    - src/lib/shortcut.ts
    - src/hooks/use-shortcut.ts
    - src/components/shortcut-hint.tsx
    - src/components/ui/popover.tsx
    - tests/shortcut.test.ts
    - e2e/shortcut.spec.ts
  modified:
    - src/components/status-line.tsx
    - src/entrypoints/app/App.tsx
    - src/messaging/protocol.ts
    - src/palette/messages.ts
    - tests/palette-messages.test.ts

key-decisions:
  - "The shortcut is shown in Chrome's own key order (Shift Command K on Mac), so Diggit and chrome://extensions/shortcuts never disagree (flagged for UAT, as the plan says)"
  - "A failed read of the commands API renders nothing (the loading state) rather than a false 'No shortcut set'"
  - "ShortcutHint renders nothing for the footer variant and for the unassigned state; both are 06-09's, behind the same props"

patterns-established:
  - "ShortcutKeys puts group-hover/button and group-aria-expanded/button fills on each Kbd so a cap inside a ghost button keeps its fill"

requirements-completed: []

coverage:
  - id: D1
    description: "The full page's status row ends with the live shortcut as key caps and 'from any page', outside the live region, with the accessible name 'Quick search shortcut: {spoken}, from any page'"
    requirement: QS-05
    verification:
      - kind: e2e
        ref: "e2e/shortcut.spec.ts#the status row ends with the live shortcut; its popover explains it and Change shortcut opens Chrome settings"
        status: pass
    human_judgment: false
  - id: D2
    description: "The popover shows the title, description, key caps, outline Change shortcut button and fine print; Esc closes it, returns focus to the trigger and keeps the query"
    requirement: QS-05
    verification:
      - kind: e2e
        ref: "e2e/shortcut.spec.ts#the status row ends with the live shortcut; its popover explains it and Change shortcut opens Chrome settings"
        status: pass
    human_judgment: false
  - id: D3
    description: "Change shortcut opens chrome://extensions/shortcuts in a new tab through the worker; a foreign sender opens nothing"
    requirement: QS-05
    verification:
      - kind: e2e
        ref: "e2e/shortcut.spec.ts#the status row ends with the live shortcut; its popover explains it and Change shortcut opens Chrome settings"
        status: pass
      - kind: unit
        ref: "tests/palette-messages.test.ts#onShortcutsOpen"
        status: pass
    human_judgment: false
  - id: D4
    description: "Every shortcut string Chrome reports (Mac symbols, words, MacCtrl, Command, blank) parses in one helper in Chrome's order"
    requirement: QS-05
    verification:
      - kind: unit
        ref: "tests/shortcut.test.ts#parseShortcut"
        status: pass
    human_judgment: false
  - id: D5
    description: "The sticky block stays 116px with the hint in the row at 1280, 640 and 520 px"
    verification:
      - kind: e2e
        ref: "e2e/semantic-status.spec.ts#reduced motion and geometry: nothing animates and the sticky block stays 116px in every state"
        status: pass
    human_judgment: false
  - id: D6
    description: "The hint, its key caps on hover and while open, and the popover look right in light and dark"
    verification: []
    human_judgment: true
    rationale: "Pixel look was not screenshot-reviewed; the kitchen-sink check and headed UAT (06-11) cover it. Whether the Shift-before-Command order reads well on Mac is a UAT call"

duration: 14min
completed: 2026-12-06
status: complete
---

# Phase 6 Plan 07: Shortcut hint on the full page Summary

**Live quick-search shortcut at the end of the full page's status row, read from chrome.commands, with a popover and a Change shortcut button that opens Chrome's shortcut settings through the service worker, parsed by one tested helper**

## Performance

- **Duration:** 14 min
- **Tasks:** 2
- **Files modified:** 11 (6 created, 5 modified)

## Accomplishments

- `parseShortcut` turns Chrome's string into key caps and spoken words in Chrome's own order: the Mac symbol run (`⇧⌘K`), the word form (`Ctrl+Shift+K`, `MacCtrl`, `Alt`, `Command`) and blank as unassigned.
- `useShortcut` reads the `open-palette` command and re-reads on window focus and when the page becomes visible; `commands.onChanged` is subscribed only if it exists (it does not in Chrome 156).
- `ShortcutHint` (inline) is a ghost xs popover trigger with the key caps and `from any page` (hidden when narrow); the popover carries the title, description, key caps, outline `Change shortcut` and the fine print. `ShortcutKeys` and `ChangeShortcutButton` are exported so Phase 5 Settings composes them rather than forking parsing or copy.
- `shortcuts.open` goes to the worker, which rejects a foreign sender and opens the single fixed URL; Diggit never changes the binding.
- `StatusLine` gained `trailing`, a sibling of the live region, and the full page passes the hint through `SemanticStatusLine`.

## Task Commits

1. **Task 1: End-to-end shortcut hint (tracer)** - `3374e66` (feat)
2. **Task 2: Parser cases** - `d73d10b` (test)

**Plan metadata:** committed with this SUMMARY (docs).

## Files Created/Modified

- `src/lib/shortcut.ts` - `parseShortcut`, `ShortcutKey`, `SHORTCUTS_URL`
- `src/hooks/use-shortcut.ts` - live `useShortcut()`
- `src/components/shortcut-hint.tsx` - `ShortcutKeys`, `ChangeShortcutButton`, `ShortcutHint`
- `src/components/ui/popover.tsx` - generated with the repo's shadcn CLI, unedited
- `src/components/status-line.tsx` - `trailing` slot
- `src/entrypoints/app/App.tsx` - passes `<ShortcutHint variant="inline" />`
- `src/messaging/protocol.ts`, `src/palette/messages.ts` - `shortcuts.open` and `onShortcutsOpen`
- `tests/shortcut.test.ts` (11 tests), `tests/palette-messages.test.ts` (2 added), `e2e/shortcut.spec.ts`

## Decisions Made

- Key order follows Chrome (`Shift Command K`), as the plan flagged; UI-SPEC's `Command Shift K` is not used.
- A failed `getAll` renders nothing instead of the unassigned line, so a transient read error never claims "No shortcut set".
- The footer variant and the unassigned line are intentionally not rendered yet (06-09).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Trailing wrapper added 2px to the sticky block**
- **Found during:** Task 1 (semantic-status geometry e2e: expected 116, received 118)
- **Issue:** The `ml-auto shrink-0` wrapper held an inline-flex button, so the line box added height to the row.
- **Fix:** The wrapper is `flex items-center` as well (`ml-auto flex shrink-0 items-center`).
- **Files modified:** src/components/status-line.tsx
- **Verification:** e2e/semantic-status.spec.ts passes, all five tests, including the 116px check at three widths
- **Committed in:** 3374e66

**2. [Rule 2 - Missing Critical] Unit tests for `onShortcutsOpen`**
- **Found during:** Task 1 (threat T-06-18 asks for foreign-sender rejection)
- **Fix:** Added two cases to tests/palette-messages.test.ts (foreign sender opens nothing; the one fixed URL, active tab).
- **Committed in:** 3374e66

**3. [Process] Task 2's tests were written after the parser**
- The plan orders the parser into Task 1 (the tracer needs it), so Task 2's TDD cases passed on first run and there is no RED commit. All 11 cases pass and cover the plan's behaviour list; no code change was needed.

**4. [Cosmetic] use-shortcut doc comment reworded** so `commands.getAll` appears once, as the acceptance count requires (`d73d10b`).

---

**Total deviations:** 4 (1 bug fix, 1 added test, 1 process note, 1 comment edit)
**Impact on plan:** No scope change.

## Issues Encountered

- The e2e dialog locator matched the toast as well; it is scoped by name (`Quick search shortcut`).
- Headless Chromium assigned the suggested key, so the tracer's name check works with the default build (the plan's "headless assignment" assumption held on this machine, darwin).

## Known Stubs

None. The footer variant and unassigned line return `null` by design and belong to 06-09.

## Threat Flags

None. `shortcuts.open` is the planned T-06-18 surface: sender-checked, one fixed URL, no input. `package.json` and `pnpm-lock.yaml` are unchanged (T-06-SC).

## Human-check items

- Light and dark look of the hint, key caps on hover and while the popover is open, and the popover itself (no screenshot review done; kitchen-sink and headed UAT in 06-11).
- Shift-before-Command order on a real Mac against `chrome://extensions/shortcuts`.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

06-09 can fill the `footer` variant and the unassigned line behind the existing `variant` and `state` props, and add `hideWhenNarrow?`. QS-05 stays Pending: 06-09, 06-10 and 06-11 also declare it.

---
*Phase: 06-quick-search-palette*
*Completed: 2026-12-06*

## Self-Check: PASSED

- Created files exist on disk; commits `3374e66` and `d73d10b` are ancestors of HEAD.
- `pnpm check` (lint, typecheck, 1085 tests), `pnpm verify:build` and `playwright test e2e/shortcut.spec.ts e2e/semantic-status.spec.ts` pass; `git diff --quiet package.json pnpm-lock.yaml` exits 0.
