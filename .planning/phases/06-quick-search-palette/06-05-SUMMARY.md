---
phase: 06-quick-search-palette
plan: 05
subsystem: ui
tags: [mv3, messaging, react, hash-routing, playwright, vitest]

requires:
  - phase: 06-quick-search-palette
    provides: Palette with its listbox and keyboard model, palette.open / palette.close messages and registerPaletteMessages, e2e palette fixtures (06-01, 06-02)
  - phase: 03-search
    provides: useSearch (response total), optionId, formatCount
provides:
  - appQueryHash and QUERY_PREFIX (the full page's #/?q= hash for a query)
  - the palette.openApp message and onPaletteOpenApp (sender-checked, accepts a tab-less popup sender)
  - openApp(query) in the service worker (hash-only update of an open full page, so no reload)
  - parseRoute with q, and a Library that takes the query once, focuses, selects row 1 and clears the hash
  - PaletteOpenAll, the last option of the palette listbox
affects: [06-06, 06-08, 06-10, 06-11]

actuals:
  tokens: 9500
  tasks: 2
  commits: 2
plan_head_before: 7f0cf243861e5e15f96b2654f0f0863d86b3bb5a
plan_head_after: 2d0d7b7f2b9058930f0b3bc255cb4f7fe276e03f
commits: 2

tech-stack:
  added: []
  patterns:
    - "A page that opens with a handed-over query reads its hash in a lazy useState initializer and clears it with replaceState; an open page gets the same through a hashchange listener (useEffectEvent), so no setState runs in an effect body"
    - "The listbox is the item ids plus a trailing sentinel option id (palette:open-all), so the selection model, aria-posinset and aria-setsize count the Open all option with the rows"

key-files:
  created:
    - src/lib/app-url.ts
    - tests/route.test.ts
  modified:
    - src/messaging/protocol.ts
    - src/palette/messages.ts
    - src/entrypoints/background.ts
    - src/hooks/use-route.ts
    - src/entrypoints/app/App.tsx
    - src/components/palette/palette.tsx
    - tests/palette-messages.test.ts
    - e2e/palette.spec.ts

key-decisions:
  - "The query travels only in the URL hash of the extension's own tab (app.html#/?q=...); the full page clears it with replaceState on arrival and nothing stores it"
  - "openApp with no query keeps the existing behaviour exactly (activate and focus, no URL change), so the toolbar click never navigates an open page"
  - "Seeding does not go through useRoute's q: Library reads the hash directly (lazy initial state plus a hashchange listener), because useSyncExternalStore would not re-render for a repeat of the very same hash"

patterns-established:
  - "browserPaletteMessageDeps takes the service worker's own functions (openApp) so the handlers stay unit-testable with fake deps"

requirements-completed: []

coverage:
  - id: D1
    description: "With a query the last palette option reads Open all N results in Diggit (Open 1 result in Diggit for one); the arrows rest on it and its aria-posinset and aria-setsize count it with the rows"
    requirement: QS-02
    verification:
      - kind: e2e
        ref: "e2e/palette.spec.ts#arrows clamp, Esc closes and forgets the query, a click opens, and the host sees no key (QS-02, QS-03)"
        status: pass
      - kind: e2e
        ref: "e2e/palette.spec.ts#Open all opens the full page with the query seeded, focused and row 1 selected (QS-01, QS-02, D-03)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Enter on Open all, with no full page open, opens a full page whose field holds the query, focused, row 1 selected, hash back to #/, and the palette frame gone"
    requirement: QS-01
    verification:
      - kind: e2e
        ref: "e2e/palette.spec.ts#Open all opens the full page with the query seeded, focused and row 1 selected (QS-01, QS-02, D-03)"
        status: pass
    human_judgment: false
  - id: D3
    description: "A click on Open all focuses the already open full page without reloading it (window marker survives, no second page) and seeds it"
    requirement: QS-01
    verification:
      - kind: e2e
        ref: "e2e/palette.spec.ts#Open all refocuses the open full page without reloading it (QS-01, D-03)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The same query seeds twice (also when the field still holds it) and a reload of the full page shows the plain library"
    requirement: QS-01
    verification:
      - kind: e2e
        ref: "e2e/palette.spec.ts#the same query seeds twice, and a reload never seeds again (A11)"
        status: pass
    human_judgment: false
  - id: D5
    description: "palette.openApp from a foreign sender opens nothing; a sender with or without a tab opens the app with the query"
    verification:
      - kind: unit
        ref: "tests/palette-messages.test.ts#onPaletteOpenApp"
        status: pass
    human_judgment: false
  - id: D6
    description: "parseRoute maps #/?q= to the library with q, an empty query and a malformed escape to the plain library, and appQueryHash round-trips awkward text"
    verification:
      - kind: unit
        ref: "tests/route.test.ts#parseRoute"
        status: pass
      - kind: unit
        ref: "tests/route.test.ts#appQueryHash"
        status: pass
    human_judgment: false
  - id: D7
    description: "The Open all row (40px, arrow-up-right icon, selected fill) looks right in the real overlay and popup"
    verification: []
    human_judgment: true
    rationale: "Pixel look was not screenshot-reviewed; the headed UAT in 06-11 covers it"

duration: 10min
completed: 2026-12-06
status: complete
---

# Phase 6 Plan 05: Open All in Diggit Summary

**The palette's last option, "Open all N results in Diggit", opens the full page or refocuses the open one without a reload, with the query in the field, focused, row 1 selected and the hash cleared so a reload never re-seeds**

## Performance

- **Duration:** about 10 min
- **Completed:** 2026-12-06
- **Tasks:** 2
- **Files modified:** 10 (2 created, 8 modified)

## Accomplishments

- Tracer: type `pricing` in the palette with no full page open, arrow to the Open all option, Enter: a full page opens at `app.html#/?q=pricing`, its field holds `pricing` and is focused, row 1 is selected, the hash is `#/` and the iframe is gone.
- `palette.openApp { query }` goes frame or popup page -> service worker (`sender.id === runtime.id`) -> `openApp(query)`; an open full page gets a hash-only `tabs.update`, which fires `hashchange` and no reload (a window marker survives in the e2e).
- `PaletteOpenAll` is the last listbox option: the selection model is `[...ids, 'palette:open-all']`, so arrows, `aria-activedescendant`, `aria-posinset` and `aria-setsize` all count it; the count is the engine's total (above 50 too), `Open 1 result in Diggit` for one.
- 37 unit tests across `tests/route.test.ts` (new) and `tests/palette-messages.test.ts`; 8 palette e2e plus the 3 search e2e pass.

## Task Commits

1. **Task 1: End-to-end Open all, palette option to service worker to seeded full page (tracer)** - `c60f324` (feat)
2. **Task 2: Route tests, open-tab reuse and re-seed e2e** - `2d0d7b7` (test)

Tracer feedback gate: the tracer `<verify>` is automated-only, so it was re-run end to end (`pnpm check`, `pnpm build:e2e`, `playwright test e2e/palette.spec.ts e2e/search.spec.ts`: 9 passed) before Task 2. Logged: Tracer verified end-to-end, expanding.

## Files Created/Modified

- `src/lib/app-url.ts` - `QUERY_PREFIX`, `appQueryHash`
- `src/messaging/protocol.ts` - `palette.openApp`
- `src/palette/messages.ts` - `onPaletteOpenApp`, `PaletteMessageDeps.openApp`, `browserPaletteMessageDeps({ openApp })`
- `src/entrypoints/background.ts` - `openApp(query = '')`
- `src/hooks/use-route.ts` - `q?: string` and the `#/?q=` branch
- `src/entrypoints/app/App.tsx` - seeding from the hash (lazy initial state, `hashchange`, `replaceState`)
- `src/components/palette/palette.tsx` - `PaletteOpenAll` and the extended selection model
- `tests/route.test.ts`, `tests/palette-messages.test.ts`, `e2e/palette.spec.ts`

## Decisions Made

- See `key-decisions` above. In short: the hash is the only carrier and is cleared on arrival; `openApp()` with no query is unchanged; seeding reads the hash itself instead of `useRoute().q`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Seeding written without an effect-body setState**
- **Found during:** Task 1
- **Issue:** The plan says Library seeds `changeQuery(q)` from the route. A first version did that in an effect and the project's `react-hooks/set-state-in-effect` lint rule rejected it. A route-driven version also cannot re-seed a repeat of the identical hash when no render happens in between, because `useSyncExternalStore` sees an unchanged snapshot.
- **Fix:** Library reads the hash directly: a lazy `useState(hashQuery)` initial value for a page that opens with the hash, and a `hashchange` listener (through `useEffectEvent`) for an open page; both clear the hash with `replaceState`. `parseRoute` still returns `q` as planned (used by Library and unit-tested).
- **Files modified:** src/entrypoints/app/App.tsx
- **Verification:** e2e "the same query seeds twice" includes the repeat-while-field-holds-it case; `pnpm check` lint clean
- **Committed in:** c60f324

**2. [Rule 1 - Bug] The earlier arrows e2e assumed the last option is a row**
- **Found during:** Task 1
- **Issue:** The 06-02 clamp test expected the last ArrowDown to rest on the last result row; the Open all option is now the last option.
- **Fix:** The test now expects the option to be selected (`aria-posinset` and `aria-setsize` = rows + 1, `aria-activedescendant` on it), and ArrowUp to return to the last row.
- **Files modified:** e2e/palette.spec.ts
- **Committed in:** c60f324

**3. Ordering only:** `tests/palette-messages.test.ts` (the `openApp` fake dep plus the `onPaletteOpenApp` tests) went into the Task 1 commit because the typecheck needs the new dep; Task 2 holds `tests/route.test.ts` and the two new e2e tests.

---

**Total deviations:** 2 auto-fixed (1 blocking, 1 bug), 1 ordering note. **Impact on plan:** no behaviour differs from the plan.

## Issues Encountered

- Playwright pages always report `visibilityState === 'visible'`, so the "same page becomes the active tab" check reads `tabs.query` active through the service worker instead. After Open all the full page is the active tab, so the next palette open in the e2e calls `page.bringToFront()` on the host tab first.

## Known Stubs

None. The popup variant sends the same message (a sender without a tab is accepted and unit-tested); its e2e is not part of this plan.

## Human-Check Items

- Look of the 40px Open all row (icon, selected fill, hover) in the real overlay and popup: for the headed UAT in 06-11.

## Threat Flags

None. T-06-12 (sender check on `palette.openApp`) and T-06-13 (encode on write, try/catch decode on read) are mitigated and unit-tested; T-06-11 is accepted (the query lives only in the extension's own tab URL until the page clears it); `package.json` and `pnpm-lock.yaml` are unchanged (T-06-SC).

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 06-06 (Dialog shell, recent saves, label row, footer hints) and 06-08 (background opens, list states) can build on the extended listbox; the Open all option is already part of the option count they must keep.
- QS-02 stays Pending: Cmd/Ctrl+Enter and click-outside belong to later plans.

## Self-Check: PASSED

- Files exist: `src/lib/app-url.ts`, `tests/route.test.ts` (FOUND).
- Commits `c60f324` and `2d0d7b7` are ancestors of HEAD on `phase-6-palette` (FOUND).
- Acceptance criteria re-run: QUERY_PREFIX 1, `'palette.openApp'` 1, `q?: string` 1, `replaceState` 3, "Open all" 3, "Open 1 result in Diggit" 1, `%E0%A4%A` in route tests, `onPaletteOpenApp` in message tests, "agency" and "reload" in the e2e: all PASS.
- Verification: `vitest run tests/route.test.ts tests/palette-messages.test.ts` 37 passed; `pnpm check` exit 0 (1072 passed, 1 skipped); `pnpm build:e2e` ok; `playwright test e2e/palette.spec.ts e2e/search.spec.ts` 11 passed; `git diff --quiet package.json pnpm-lock.yaml` exit 0.

---
*Phase: 06-quick-search-palette*
*Completed: 2026-12-06*
