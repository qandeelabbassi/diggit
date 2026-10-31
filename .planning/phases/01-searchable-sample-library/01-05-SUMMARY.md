---
phase: 01-searchable-sample-library
plan: 05
subsystem: ui
tags: [theme, dark-mode, wxt-storage, demo-mode, empty-states, toast, base-ui, shadcn, playwright, pickaxe]

requires:
  - phase: 01-04
    provides: "SearchField (placeholder/disabled), StatusLine, ResultRow loading variant, ResultList, countLabel/echoQuery, SampleItemView"
  - phase: 01-03
    provides: "useSearch (building/error), seedDemo/removeDemo, buildStandardLibrary, generateLibrary, e2e fixtures"
provides:
  - "Theme pipeline: Light/Dark/System persisted in WXT storage, mirrored to localStorage, applied before first paint by public/theme-init.js, live OS following under System"
  - "Header (pickaxe + wordmark + DemoSwitch + ThemeControl) on the library and the sample item page"
  - "DemoSwitch: on seeds the standard library, off removes only isDemo rows, one toast at a time"
  - "StateMessage (first-run, seeding-failed, no-match, error) and SkeletonRows; App state machine pending / seeding / first-run / no-match / error / list with an ErrorBoundary"
  - "PickaxeMark with static / loop / strike / strike-spark motion from style.css tokens"
  - "Extension icons 16/32/48/128 and page favicon; scripts/render-icons.mjs"
  - "Non-production page test hooks (diggitPageHooks) and 12 Playwright tests in e2e/theme-demo.spec.ts"
affects: [01-06]

plan_head_before: 862e672fbfad09cc69ed135351bb460ce278ba3d
plan_head_after: 9870a5174f0a44c547ac1240504c0fb366c30a5a

actuals:
  tokens: 11300
  tasks: 3
  # MEASURED: git rev-list --count 862e672..9870a51 = 3 task commits (the docs commit with this SUMMARY follows).
  commits: 3

tech-stack:
  added: []
  patterns:
    - "Theme state has two stores: chrome.storage.local (source of truth, cross-tab watch) and a localStorage mirror that the classic theme-init.js reads synchronously before first paint"
    - "Test seams are module-level state in src/lib/test-hooks.ts; every call site is guarded by import.meta.env.MODE !== 'production' so production bundles contain no hook strings"
    - "Seeding keeps its 'settling' phase until the rows reach the page (adjust-state-during-render), so first run never flashes between the seed finishing and the live query updating"
    - "Container-query variants (@max-narrow:) switch ThemeControl between ToggleGroup and menu with CSS only, no JS width listener"
    - "Pickaxe chips and pivot use @utility entries in style.css (pickaxe-pivot, pickaxe-chip, chip-1..3); the TSX has no inline style and no arbitrary class"

key-files:
  created:
    - public/theme-init.js
    - public/icon/16.png
    - public/icon/32.png
    - public/icon/48.png
    - public/icon/128.png
    - scripts/render-icons.mjs
    - src/hooks/use-theme.ts
    - src/components/theme-control.tsx
    - src/components/header.tsx
    - src/components/pickaxe-mark.tsx
    - src/components/demo-switch.tsx
    - src/components/state-message.tsx
    - src/lib/test-hooks.ts
    - src/lib/notify.ts
    - e2e/theme-demo.spec.ts
  modified:
    - wxt.config.ts
    - eslint.config.js
    - src/assets/style.css
    - src/entrypoints/app/index.html
    - src/entrypoints/app/main.tsx
    - src/entrypoints/app/App.tsx
    - src/components/sample-item-view.tsx
    - src/components/search-field.tsx
    - src/hooks/use-search.ts
    - src/lib/format.ts
    - e2e/search.spec.ts

key-decisions:
  - "Both Load buttons are removed (not merely disabled) while a library seeds: the UI-SPEC shows 5 skeleton rows in the list area during loading, and keeping the first-run message beside them would contradict that. A seedingRef guard in App.load makes a second seed a no-op even if two clicks land in one tick; the Switch is genuinely disabled."
  - "Seeding completes only when the new rows reach the page (phase 'settling' until total > 0), so the first-run message cannot flash between the transaction committing and the live query updating."
  - "The toast 'Sample library loaded' is raised from the load flow right after the seed commits; focus is forced to the search field via a forceFocus ref, because a Switch-triggered seed leaves focus on the Switch and the field was disabled when autoFocus ran."
  - "Search field disabled look: the group is 60% opaque (has-disabled:opacity-60) and the inner input gets disabled:opacity-100 so the two do not multiply to roughly 30%."
  - "A shared notify() helper (toast.close() then toast.add()) is the single path to a toast, which is what keeps it one at a time on top of Toaster limit={1}."
  - "ThemeControl: ToggleGroup (spacing 0) hidden via @max-narrow:hidden and a ghost icon Button + DropdownMenu radio group shown only below the breakpoint; both read the same useTheme state."
  - "No-match leaves the status line empty per the Copywriting Contract, so the older 10k search e2e that asserted '0 results for ...' now asserts the no-match message."

patterns-established:
  - "Static state machine in Library(): one `view` value (error | seeding | pending | first-run | no-match | list) decides the list area, field placeholder, disabled flag and status text"
  - "ErrorBoundary class component at the app root so a render-time database failure shows the error message instead of a blank page"

requirements-completed: [SET-03, LNCH-01]

coverage:
  - id: D1
    description: "Light, Dark and System apply immediately, persist across reloads with .dark and color-scheme set before React mounts, and the sample item page follows the choice"
    requirement: SET-03
    verification:
      - kind: e2e
        ref: "e2e/theme-demo.spec.ts#theme: persists without flash"
        status: pass
    human_judgment: false
  - id: D2
    description: "With System selected the page follows the OS colour scheme live; with Light or Dark the OS is ignored"
    requirement: SET-03
    verification:
      - kind: e2e
        ref: "e2e/theme-demo.spec.ts#theme: system follows OS live"
        status: pass
    human_judgment: true
    rationale: "Assumption A-01 (live OS following while a page is open) was an unresolved edge in planning; the test asserts the assumed behaviour, but the user should confirm it is what they want at verify-work."
  - id: D3
    description: "Demo library on loads the sample library (toast, focus on the field); off removes only demo rows, shows Sample library removed, clears the query and returns to first run; a non-demo row survives"
    requirement: LNCH-01
    verification:
      - kind: e2e
        ref: "e2e/theme-demo.spec.ts#demo: first run, switch on/off"
        status: pass
    human_judgment: false
  - id: D4
    description: "First run shows the disabled field at 0.6 opacity with 'Load a library to search', an empty status line and the first-run message; a pending first read shows 5 skeleton rows and never flashes first run"
    requirement: LNCH-01
    verification:
      - kind: e2e
        ref: "e2e/theme-demo.spec.ts#demo: first run, switch on/off; #states: first read pending"
        status: pass
    human_judgment: false
  - id: D5
    description: "Loading state: 5 skeleton rows, 'Adding 40 sample items', disabled field with 'Loading sample library…', disabled Switch, no Load buttons; seeding failure shows the alert, relabelled button, Switch off and zero rows"
    requirement: LNCH-01
    verification:
      - kind: e2e
        ref: "e2e/theme-demo.spec.ts#states: loading; #states: seeding failure"
        status: pass
    human_judgment: false
  - id: D6
    description: "No match shows 'Nothing matches “{query}”' with Clear search that empties and refocuses the field; a pasted 200-character query stays whole in the field, the heading echoes 60 characters with an ellipsis and the page does not overflow horizontally"
    requirement: LNCH-01
    verification:
      - kind: e2e
        ref: "e2e/theme-demo.spec.ts#demo: no match"
        status: pass
    human_judgment: false
  - id: D7
    description: "A search failure shows 'Search isn't available right now' with Reload page, which reloads into a working list; a database that cannot open renders the same state instead of a blank page"
    requirement: LNCH-01
    verification:
      - kind: e2e
        ref: "e2e/theme-demo.spec.ts#states: error (search transport failure)"
        status: pass
    human_judgment: true
    rationale: "The db.open() rejection and render-time ErrorBoundary paths are implemented but not exercised by a test (no seam makes Dexie fail to open)."
  - id: D8
    description: "One toast at a time, auto-dismissed after 4 s; rapid on/off never stacks toasts; two rapid load triggers leave 40 rows"
    requirement: LNCH-01
    verification:
      - kind: e2e
        ref: "e2e/theme-demo.spec.ts#demo: one toast at a time; #demo: double load never duplicates"
        status: pass
    human_judgment: false
  - id: D9
    description: "Under prefers-reduced-motion nothing animates in first run, during a 10k seed and in no-match; with motion allowed the first-run strike animates (positive control)"
    requirement: SET-03
    verification:
      - kind: e2e
        ref: "e2e/theme-demo.spec.ts#brand: reduced motion has no animations"
        status: pass
    human_judgment: true
    rationale: "That the swing, strike and chip burst look right in motion was not judged here; only the absence of animations under reduced motion is asserted."
  - id: D10
    description: "Theme stays reachable below 560px through the icon menu; extension icons and favicon ship; production permissions are unlimitedStorage, offscreen, storage; no test hooks in the production bundle"
    requirement: SET-03
    verification:
      - kind: e2e
        ref: "e2e/theme-demo.spec.ts#theme: narrow uses menu"
        status: pass
      - kind: command
        ref: "node -e manifest check (permissions, icons['128']); grep diggitPageHooks|Injected in .output/chrome-mv3/chunks/app-*.js prints 0"
        status: pass
    human_judgment: false

duration: 20min
completed: 2026-10-31
status: complete
---

# Phase 1 Plan 05: Theme, Demo Library and State Surface Summary

**Light/Dark/System theme that persists with no wrong-theme flash (classic `theme-init.js` reading a localStorage mirror of WXT storage), a header Demo library switch plus first-run, loading, no-match, error and seeding-failure states with one-at-a-time toasts, and the animated pickaxe mark with real extension icons.**

## Performance

- **Duration:** about 20 min
- **Completed:** 2026-10-31
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files:** 26 touched (15 created, 11 modified), plus 4 generated PNGs counted among the created files

## Accomplishments

- Tracer: `ThemeControl` writes through `useTheme` to `local:theme` and the `diggit-theme` mirror; `public/theme-init.js` (classic, no imports, allow-lists `light|dark|system`) sets `.dark` and `color-scheme` before the module script, proven by reading the class at `DOMContentLoaded` with React not yet mounted. Under System the page follows `prefers-color-scheme` live; explicit Light or Dark ignores it. The sample item page uses the same `Header` and follows too.
- `DemoSwitch`: derived from `db.items.where('isDemo').equals(1).count()`; on behaves like `Load sample library`, off calls `removeDemo()`, clears the query and shows `Sample library removed`. A non-demo row inserted behind the app's back survives.
- `Library()` state machine: pending (5 skeleton rows, disabled field), seeding (`Adding {n} sample items`, `Loading sample library…`), first run, no match, error, list. The search block is always rendered, so the layout never jumps between states.
- `StateMessage` over shadcn `Empty`, exact UI-SPEC copy; `Alert` for seeding failure; `ErrorBoundary` plus a `db.open()` guard so a database failure is a message, not a blank page.
- `PickaxeMark` loop / strike / strike-spark use the `@theme` animations and `@utility` pivot/chip entries; chips and ground line hidden under reduced motion. Header pickaxe swings while seeding or while the index builds.
- `ThemeControl` narrow fallback (icon button + radio menu) below the 560px container breakpoint.
- Tile icons 16/32/48/128 rendered by `scripts/render-icons.mjs` (white pickaxe on `#4f46e5`, radius 22%, mark 64%), wired into the manifest by WXT and into the page favicon.

## Task Commits

1. **Task 1: End-to-end theme** (tracer) - `5c497a0` (feat)
2. **Task 2: Demo switch, states, toasts** - `15934ec` (feat)
3. **Task 3: Pickaxe motion, narrow theme menu, icons, favicon** - `9870a51` (feat)

**Plan metadata:** committed with this SUMMARY (docs).

Tracer gate: `<verify>` was automated-only, `human_verify_mode` is `end-of-phase`, so it was re-run end to end (`pnpm check && pnpm build:e2e && playwright test e2e/theme-demo.spec.ts`, 2 passed) before expanding.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] ESLint did not know the browser globals used by `public/theme-init.js`**
- **Found during:** Task 1
- **Issue:** `pnpm check` failed (`no-undef` for `localStorage`, `matchMedia`, `document`) because the new classic script sits outside `src/` and the config had no globals for it.
- **Fix:** Added a `public/**/*.js` block (`sourceType: 'script'`, three readonly globals); used an optional catch binding.
- **Files modified:** eslint.config.js, public/theme-init.js
- **Committed in:** 5c497a0

**2. [Rule 3 - Blocking] react-hooks purity / set-state-in-effect rules**
- **Found during:** Task 2
- **Issue:** `Date.now()` in `SkeletonRows` render and a `setPhase` inside an effect failed lint.
- **Fix:** Skeleton rows take `now={0}` (the date is never shown on a skeleton); the seed 'settling' phase resets via a conditional state adjustment during render, and the loaded toast is raised from the load flow.
- **Files modified:** src/components/state-message.tsx, src/entrypoints/app/App.tsx
- **Committed in:** 15934ec

**3. [Rule 1 - Bug] Disabled search field rendered at about 30% opacity**
- **Found during:** Task 2
- **Issue:** The group's `has-disabled:opacity-60` and shadcn Input's own `disabled:opacity-50` multiply, contradicting the 60% in the contract.
- **Fix:** `disabled:opacity-100` on the inner input (src/components/search-field.tsx); the test asserts the group at exactly `0.6`.
- **Committed in:** 15934ec

**4. [Rule 1 - Bug] Existing 10k search e2e asserted the pre-contract status line for no-match**
- **Found during:** Task 2 (full suite)
- **Issue:** `e2e/search.spec.ts` expected `0 results for “qzxvjkw”`, but the Copywriting Contract makes the status line empty on no-match, and the new no-match container is also `role="status"`, making `getByRole('status')` ambiguous.
- **Fix:** Locate the status line as `p[role="status"]` and assert the no-match message plus an empty status line.
- **Files modified:** e2e/search.spec.ts
- **Committed in:** 15934ec

**5. [Rule 3 - Blocking] A hook probe string survived into the production bundle**
- **Found during:** Task 2 (production build check)
- **Issue:** `searchShouldFail()` was called unguarded in `use-search.ts`, so the `Injected search failure` string shipped.
- **Fix:** Guarded the call with `import.meta.env.MODE !== 'production'`; the production bundle now has 0 occurrences of `diggitPageHooks` and `Injected`.
- **Files modified:** src/hooks/use-search.ts
- **Committed in:** 15934ec

### Plan interpretations

- **"Both Load buttons disabled while seeding":** during seeding the first-run message is replaced by the 5 skeleton rows (UI-SPEC Loading anchor), so the Load buttons are not on screen at all. The test asserts there are zero `Load …` buttons while the Switch is disabled; `seedingRef` additionally makes a double trigger a no-op. Flagged for verify-work in case a visible-but-disabled button was intended.
- **Manifest permissions:** the prior-wave note said production permissions stay exactly `unlimitedStorage` + `offscreen`; the plan itself adds `storage` for the persisted theme (T-01-14 asserts `offscreen,storage,unlimitedStorage`), so the plan won and the manifest check was done against that set.
- **Extra files outside the plan list:** `src/lib/notify.ts` (single toast helper), `src/lib/format.ts` (`formatCount`), `src/assets/style.css` (a `pickaxe-chip` utility), `src/hooks/use-search.ts` (test seam), `src/components/search-field.tsx` (disabled opacity), `eslint.config.js`, `e2e/search.spec.ts`. All small and required by the behaviours above.
- The long-query check (60-character echo, whole query in the field, no horizontal overflow) lives inside the `demo: no match` test so the Task 3 count stays at 12 passed as the plan states.

**Total deviations:** 5 auto-fixed (2 Rule 1, 3 Rule 3), plus the interpretations above.
**Impact on plan:** none on scope.

## Auth Gates

None.

## Issues Encountered

- A shell-edit slip early in Task 1 (`sed` on macOS, chained with `&&`) skipped creating the first spec file; caught by Playwright reporting "No tests found" and fixed before any commit.

## Known Stubs

None. The 10,000-item generator and sample thumbnails are intentional demo data, not unwired UI.

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: storage-permission | wxt.config.ts | `storage` was added to the manifest for the theme setting (T-01-14, planned and checked). It holds only the theme name. |

T-01-12 (external classic script, allow-list before touching the DOM, no inline script), T-01-13 (only a theme name stored) and T-01-14 (manifest asserted to exactly `offscreen,storage,unlimitedStorage`) are implemented. T-01-SC: no packages were added; `render-icons.mjs` uses the already-installed `@playwright/test`. No remote fonts, images, stylesheets or scripts were introduced; the page favicon and icons are bundled files.

## User Setup Required

None.

## Next Phase Readiness

- 01-06 can assert `no remote URLs` and the single bundled font on the built output, add kitchen-sink screenshot baselines for the new states (first run, loading, no match, error, seeding failure, both themes, narrow menu) and run the scripted scroll trace.
- LNCH-01 and SET-03 are complete for the phase; confirm A-01 (system theme follows the OS live) and the Load-button interpretation at verify-work.
- Page test seams are available to later specs: `diggitPageHooks.{pauseSeed, resumeSeed, failNextSeed, failSearch, releaseFirstRead}` and the `?e2e=hold-first-read` URL flag (non-production builds only).

## Self-Check: PASSED

- All created files exist: theme-init.js, four icon PNGs, render-icons.mjs, use-theme.ts, theme-control.tsx, header.tsx, pickaxe-mark.tsx, demo-switch.tsx, state-message.tsx, test-hooks.ts, notify.ts, theme-demo.spec.ts.
- Commits `5c497a0`, `15934ec`, `9870a51` are ancestors of HEAD.
- Acceptance criteria re-run: `theme-init.js` referenced once and before the module script, no `type="module"` in it, `diggit-theme` once; manifest permissions `offscreen,storage,unlimitedStorage` and `icons['128']`; `Nothing saved here yet` 1, `Search isn't available right now` 1, `limit={1}` 1, `timeout={4000}` 1, `removeDemo` 2, `MODE !== 'production'` 1 in test-hooks.ts; `Choose theme` 1, `animate-pickaxe-swing` 1.
- `pnpm check` exits 0 (lint, typecheck, 83 tests); `pnpm build:e2e && pnpm exec playwright test` reports 19 passed (theme-demo 12, results 3, search 3, skeleton 1); `pnpm build` bundle has no test hooks.

---
*Phase: 01-searchable-sample-library*
*Completed: 2026-10-31*
