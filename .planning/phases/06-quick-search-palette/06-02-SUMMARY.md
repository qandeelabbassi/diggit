---
phase: 06-quick-search-palette
plan: 02
subsystem: ui
tags: [mv3, messaging, iframe-overlay, react, keyboard, playwright, vitest]

requires:
  - phase: 06-quick-search-palette
    provides: Palette shell, injected frame, PALETTE_CLOSE_MESSAGE, e2e palette fixtures (06-01)
  - phase: 03-search
    provides: useSearch, useRows, highlight, snippet, optionId, safeHref
provides:
  - palette.open and palette.close messages with sender, tab and URL allow-list checks
  - resolveOpenUrl (the URLs the service worker will open for the palette)
  - PaletteRow, the 56px two-line result row
  - Palette results list with the arrow, Enter, Esc and click keyboard model, capped at 50 results
affects: [06-03, 06-04, 06-05, 06-11]

actuals:
  tokens: 7200
  tasks: 2
  commits: 2
plan_head_before: 62b0c96d64bc70eabdd46ab37f76b69abf3f771f
plan_head_after: 5334a45ec1b17b7c0fda182231bc0ffd34de06b8
commits: 2

tech-stack:
  added: []
  patterns:
    - "Message handlers take every browser dependency through an injected deps object and are unit-tested in plain Node"
    - "The palette only slices the full page's search response (useSearch ids, first 50); it has no ranking of its own"
    - "Close goes frame -> SW (palette.close) -> tabs.sendMessage to frame 0 of the sender tab; open waits for the SW before the frame closes"

key-files:
  created:
    - src/palette/messages.ts
    - src/components/palette/palette-row.tsx
    - tests/palette-messages.test.ts
  modified:
    - src/messaging/protocol.ts
    - src/lib/safe-href.ts
    - src/entrypoints/background.ts
    - src/entrypoints/palette/main.tsx
    - src/components/palette/palette.tsx
    - src/components/result-row.tsx
    - e2e/palette.spec.ts

key-decisions:
  - "Enter and click send palette.open and close the frame only after the SW answers (or rejects), so the removal of the iframe cannot cancel the message in flight"
  - "Only a plain left click is the palette's; Cmd/Ctrl/Shift/Alt clicks keep the browser's native anchor behaviour until 06-05 gives them the background-open path"
  - "The listbox renders only when there are rows (empty query lists nothing until 06-03 adds Recent saves and the states)"

patterns-established:
  - "PaletteRow takes an optional onClick so the anchor stays a native link for middle-click while the palette controls plain clicks"

requirements-completed: [QS-01, QS-02, QS-03]

coverage:
  - id: D1
    description: "Typing a query in the palette lists the same first 8 items in the same order as the full page, capped at 50 rows"
    requirement: QS-01
    verification:
      - kind: e2e
        ref: "e2e/palette.spec.ts#the palette lists what the full page lists and Enter opens the item (QS-01, QS-02, D-03)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Enter on the selected row opens the item in a new foreground tab through the service worker and removes the frame"
    requirement: QS-02
    verification:
      - kind: e2e
        ref: "e2e/palette.spec.ts#the palette lists what the full page lists and Enter opens the item (QS-01, QS-02, D-03)"
        status: pass
    human_judgment: false
  - id: D3
    description: "ArrowUp and ArrowDown clamp at the first and last row; Esc removes the frame whatever the query and the next open starts empty; a plain click opens like Enter"
    requirement: QS-02
    verification:
      - kind: e2e
        ref: "e2e/palette.spec.ts#arrows clamp, Esc closes and forgets the query, a click opens, and the host sees no key (QS-02, QS-03)"
        status: pass
    human_judgment: false
  - id: D4
    description: "A capture-phase keydown listener on the host window records no key while typing, moving, opening and closing"
    requirement: QS-03
    verification:
      - kind: e2e
        ref: "e2e/palette.spec.ts#arrows clamp, Esc closes and forgets the query, a click opens, and the host sees no key (QS-02, QS-03)"
        status: pass
    human_judgment: false
  - id: D5
    description: "palette.open from a foreign sender or with a non-allow-listed URL opens no tab; palette.close from a foreign sender or a tab-less sender closes nothing"
    verification:
      - kind: unit
        ref: "tests/palette-messages.test.ts#onPaletteOpen"
        status: pass
      - kind: unit
        ref: "tests/palette-messages.test.ts#onPaletteClose"
        status: pass
      - kind: unit
        ref: "tests/palette-messages.test.ts#resolveOpenUrl"
        status: pass
    human_judgment: false
  - id: D6
    description: "The 56px two-line row (platform badge, title, date, one-line highlighted snippet, no thumbnail) looks right in the real overlay"
    verification: []
    human_judgment: true
    rationale: "Pixel look of the row (spacing, truncation, selected fill) was not screenshot-reviewed; the headed UAT in 06-11 covers the visible result"

duration: 7min
completed: 2026-12-06
status: complete
---

# Phase 6 Plan 02: Search in the Palette Summary

**The overlay frame now searches with the full page's engine and shows 56px two-line rows, arrows clamp, Enter or a click opens the item through the service worker's URL allow-list, Esc closes and forgets the query, and the host page records no key**

## Performance

- **Duration:** 7 min
- **Started:** 2026-12-06T12:15:00Z
- **Completed:** 2026-12-06T12:22:00Z
- **Tasks:** 2
- **Files modified:** 10 (3 created, 7 modified)

## Accomplishments

- Tracer: on a fake host page, `pricing` in the frame lists the full page's first 8 hrefs in order, Enter opens `/app.html#/sample/...` in a new tab and the iframe count drops to 0.
- `palette.open` and `palette.close` check `sender.id === runtime.id`; close also needs `sender.tab.id`; open runs the URL through `resolveOpenUrl` (https, `/app.html` and sample pages only) and creates the tab with `active: !background` and the frame's tab as opener. `registerPaletteMessages` is registered synchronously inside `defineBackground`.
- `Palette` calls `useSearch` and only slices `MAX_RESULTS = 50`; the keyboard model mirrors the full page (virtual selection with `aria-activedescendant`, no wrap, `isComposing` guard, selection follows the item id on a library swap).
- `PaletteRow` is the 56px two-line anchor of UI-SPEC, with a 56px skeleton variant; `PLATFORM_LABEL` is now exported from `result-row.tsx` so platform names have one source.
- 20 unit tests cover the allow-list and both handlers' guards with in-memory deps (no browser).

## Task Commits

1. **Task 1: Search in the frame, Enter opens through the SW (tracer)** - `93f2784` (feat)
2. **Task 2: Message guard unit tests and keyboard-edge e2e** - `5334a45` (test)

Tracer feedback gate: the tracer `<verify>` is automated-only, so it was re-run end to end (`pnpm check`, `pnpm build:e2e`, `playwright test e2e/palette.spec.ts`: 4 passed) before Task 2. Logged: Tracer verified end-to-end, expanding.

## Files Created/Modified

- `src/palette/messages.ts` - `onPaletteOpen`, `onPaletteClose`, `registerPaletteMessages`, `browserPaletteMessageDeps`, `PaletteMessageDeps`
- `src/lib/safe-href.ts` - `resolveOpenUrl` beside `safeHref`, sharing the sample prefix
- `src/messaging/protocol.ts` - `palette.open` and `palette.close` in `BackgroundProtocol`
- `src/entrypoints/background.ts` - registers the palette messages
- `src/entrypoints/palette/main.tsx` - `onClose` sends `palette.close`
- `src/components/palette/palette.tsx`, `palette-row.tsx` - list, keyboard model, 56px row
- `src/components/result-row.tsx` - `export` on `PLATFORM_LABEL` only
- `tests/palette-messages.test.ts`, `e2e/palette.spec.ts` - unit and e2e coverage

## Decisions Made

- Enter and click wait for the SW's reply before closing the frame; a rejected `palette.open` still closes it (the palette never sticks).
- Modified clicks (Cmd, Ctrl, Shift, Alt, non-left button) are left to the native anchor; 06-05 adds the background-open behaviour.
- The Task 2 unit tests were green on first run (the handlers written in Task 1 already carried every guard), so there is no separate RED commit.

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None.

## Human-Check Items

- Visual look of the 56px rows in the real overlay (truncation, selected fill, highlight) was not screenshot-reviewed; covered by the headed UAT in 06-11.
- Carried from 06-01: a real shortcut press granting `activeTab` on a production build.

## Known Stubs

- With an empty query the palette lists nothing (no "Recent saves", no state messages, no Open-all, no footer): these arrive in later Phase 6 plans by design. The `popup` variant is rendered but `Esc` calls `onClose`, not `window.close()`, until 06-04.

## Threat Flags

None. T-06-03 (sender and tab checks) and T-06-04 (URL allow-list) are mitigated and unit-tested; `package.json` and `pnpm-lock.yaml` are unchanged (T-06-SC); `pnpm verify:build` passes.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

06-03 (recent saves, states, footer) and 06-04 (popup fallback) can build on `Palette`, `PaletteRow` and the `palette.open` message; 06-05 adds Cmd/Ctrl-Enter and modified clicks through `palette.open { background: true }`, which the handler already supports.

## Self-Check: PASSED

All created files exist (`src/palette/messages.ts`, `src/components/palette/palette-row.tsx`, `tests/palette-messages.test.ts`); commits `93f2784` and `5334a45` are on `phase-6-palette`; `pnpm check` (1032 tests), `pnpm verify:build`, `vitest run tests/palette-messages.test.ts` (20 passed) and `playwright test e2e/palette.spec.ts` (5 passed) are green.

---
*Phase: 06-quick-search-palette*
*Completed: 2026-12-06*
