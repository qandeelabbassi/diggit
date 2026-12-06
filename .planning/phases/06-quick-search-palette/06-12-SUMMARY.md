---
phase: 06-quick-search-palette
plan: 12
subsystem: ui
tags: [theme, dark-mode, iframe, color-scheme, playwright, gap-closure]

requires:
  - phase: 06-quick-search-palette
    provides: the overlay frame and host script (06-03), the popup page (06-04), real-frame specs and baselines (06-11)
provides:
  - overlay iframe element and frame root both carry color-scheme light dark, so System follows the real browser preference and the canvas stays transparent
  - useFollowTheme(target) and pure applyTheme/resolveDark in src/hooks/use-theme.ts, used by the full page, the popup and the overlay
  - e2e/palette-theme.spec.ts, a non-emulated real-preference regression with live-change tests
  - unit proof of every code-side half of G-6-7 in pnpm test (tests/theme-apply.test.ts, tests/palette-host.test.ts)
  - the amended 06-UI-SPEC.md host frame contract
affects: [verify-work, ship]

gap_closure: true
gap_ids: [G-6-7]

actuals:
  tokens: 11600
  tasks: 3
  commits: 3
plan_head_before: 32d6abf61bba398da08c643a52a8c31175849575
plan_head_after: b69753fbd81e0057c7d3cdba6c9eb4e74a725d51
commits: 3

tech-stack:
  added: []
  patterns:
    - "A frame-theme e2e launches with colorScheme null plus --blink-settings=preferredColorScheme=0|1, because Playwright emulation reaches the out-of-process frame directly and masks the owner element's scheme"
    - "The overlay frame root has a fixed color-scheme of light dark (set before first paint); only .dark follows the theme"

key-files:
  created:
    - e2e/palette-theme.spec.ts
    - tests/theme-apply.test.ts
  modified:
    - public/palette-host.js
    - public/theme-init-palette.js
    - src/entrypoints/palette/index.html
    - src/hooks/use-theme.ts
    - src/components/palette/palette.tsx
    - e2e/fixtures.ts
    - tests/palette-host.test.ts
    - .planning/phases/06-quick-search-palette/06-UI-SPEC.md

key-decisions:
  - "F1b as measured by the debugger: owner color-scheme light dark !important plus a fixed frame root light dark; the root is never set to the resolved theme"
  - "The real preference in e2e comes from --blink-settings=preferredColorScheme=0|1 with --force-dark-mode only as a secondary flag; the precondition on app.html fails loudly and the spec has no skip or platform branch"
  - "applyTheme('overlay-frame') toggles .dark only; the popup is top-level and keeps setting its root scheme like theme-init.js"

requirements-completed: [QS-01, QS-03]

coverage:
  - id: D1
    description: "With Diggit on System and a real dark browser preference, the overlay is dark (html.dark, panel rgb(23, 23, 23), dark panel pixel) on a light, a color-scheme dark and a plain host; with a real light preference it is light"
    requirement: QS-03
    verification:
      - kind: e2e
        ref: "e2e/palette-theme.spec.ts#System with a dark browser preference: the overlay is dark on a light, a dark-scheme and a plain host"
        status: pass
      - kind: e2e
        ref: "e2e/palette-theme.spec.ts#System with a light browser preference: the overlay is light on a dark-scheme host and stays transparent"
        status: pass
    human_judgment: false
  - id: D2
    description: "Explicit themes win over the opposite browser preference, and in all four preference/theme combinations the canvas stays transparent (host pixel is the host colour times 0.9, plus or minus 3)"
    requirement: QS-03
    verification:
      - kind: e2e
        ref: "e2e/palette-theme.spec.ts#an explicit Dark theme wins over a light browser preference and the canvas stays transparent"
        status: pass
      - kind: e2e
        ref: "e2e/palette-theme.spec.ts#an explicit Light theme wins over a dark browser preference and the canvas stays transparent"
        status: pass
    human_judgment: false
  - id: D3
    description: "A Diggit theme change, and under System a browser preference change, applies to the open overlay and the open popup at once"
    requirement: QS-01
    verification:
      - kind: e2e
        ref: "e2e/palette-theme.spec.ts#palette follows theme and preference changes while open (three tests)"
        status: pass
    human_judgment: true
    rationale: "A real OS appearance toggle with the palette open on a production build is a headed check (human-check below)"
  - id: D4
    description: "Code-side halves of G-6-7 on every platform without a browser: one color-scheme declaration light dark !important on the owner, theme-init-palette.js sets root light dark for every saved theme and preference, applyTheme('overlay-frame') never changes the root scheme and agrees with the init script on .dark"
    verification:
      - kind: unit
        ref: "tests/theme-apply.test.ts"
        status: pass
      - kind: unit
        ref: "tests/palette-host.test.ts#declares exactly one color-scheme, light dark"
        status: pass
    human_judgment: false
  - id: D5
    description: "The full page's theme behaviour and the existing overlay and popup baselines are unchanged"
    verification:
      - kind: e2e
        ref: "e2e/theme-demo.spec.ts, e2e/palette-popup.spec.ts, e2e/palette-hostile.spec.ts, e2e/palette-visual.spec.ts (overlay baseline, popup page, geometry)"
        status: pass
    human_judgment: false

duration: 25min
completed: 2026-12-06
status: complete
---

# Phase 6 Plan 12: Overlay follows a dark System preference (G-6-7) Summary

**The overlay iframe element and its frame root both carry `color-scheme: light dark`, so System sees the real browser preference and the canvas stays transparent; both palette surfaces now follow theme and preference changes while open, proved by a non-emulated e2e and by browser-free unit tests**

## Performance

- **Duration:** about 25 min
- **Tasks:** 3
- **Files modified:** 10 (2 created, 8 modified)

## Accomplishments
- `public/palette-host.js` pins the owner element to `color-scheme:light dark !important` and `public/theme-init-palette.js` sets the fixed root `light dark` before first paint (only `.dark` follows the theme). The measured effect: dark under a real dark preference on light, dark-scheme and plain hosts, light under a light preference, explicit themes win, the host pixel beside the panel is the host colour dimmed by 10 percent in every combination.
- `src/hooks/use-theme.ts` now exports pure `resolveDark` and `applyTheme(root, theme, prefersDark, target)` and the hook `useFollowTheme(target)` (storage reconcile, `themeItem.watch`, a System media listener). `useTheme()` is `useFollowTheme('page')` plus persistence, so `theme-control.tsx` is unchanged. `Palette` calls `useFollowTheme('overlay-frame' | 'page')`.
- `e2e/palette-theme.spec.ts` (7 tests): four first-paint tests with the real preference, and three live tests (Diggit theme change on the overlay, a host-only CDP preference change reaching the overlay through its owner element, and the popup).
- 06-UI-SPEC.md host frame contract, theme mechanics row, Color, Enforcement and Open Items 11 and 15 now describe the shipped mechanism and the non-emulated test.

## Task Commits

1. **Task 1: owner and root light dark, non-emulated e2e (tracer)** - `df1b1db` (fix)
2. **Task 2: live theme follower in both palette surfaces** - `e750211` (feat)
3. **Task 3: owner-scheme unit pin and UI-SPEC amendment** - `b69753f` (docs)

**Plan metadata:** recorded in the docs commit that follows this summary.

## Red then green

- Task 1 red: with the spec written first and run on the pre-fix e2e build (identical to HEAD's `palette-host.js`), all four first-paint tests failed on the first assertion, the iframe element's computed `color-scheme` (received `light`, expected `light dark`). The browser preference precondition passed in that run, so the failure is the product, not the harness. The frame `prefers-color-scheme` / `.dark` assertions behind it were not reached on the pre-fix build; the debugger's measurements (frame `matchMedia` false, no `.dark`, panel rgb(255, 255, 255) under a real dark preference) cover that half. After the fix all seven first-paint and live tests pass.
- Task 2 red: `tests/theme-apply.test.ts` failed (5 of 5) before `applyTheme` existed. For the live e2e tests I disabled only the `useFollowTheme` call in `palette.tsx`, rebuilt, and all three live tests failed on the missing `.dark` change; restoring it made them pass. That throwaway change is not committed.

## Which tests prove the fix without a browser

`pnpm test` (runs on every platform, including Linux CI):
- `tests/palette-host.test.ts` "declares exactly one color-scheme, light dark": the owner style has one `color-scheme` declaration, `color-scheme:light dark !important`.
- `tests/theme-apply.test.ts`: `public/theme-init-palette.js` run in a `vm` context sets root `light dark` for saved light, dark, system, a garbage value, no value and a throwing `localStorage`, each with the preference true and false, and `.dark` equals `resolveDark`; `applyTheme('overlay-frame')` never changes the root scheme and agrees with the init script on `.dark` in every theme and preference combination; `applyTheme('page')` keeps setting dark or light.

## CI check after push

The first CI run after the user pushes is the Linux check of `e2e/palette-theme.spec.ts`. Its precondition (the browser preference set by `--blink-settings=preferredColorScheme=0|1`, asserted on `app.html` with `matchMedia('(prefers-color-scheme: dark)')`) fails loudly and never skips; the spec contains no skip, no `fixme`, no platform branch and no emulation fallback. The flags were confirmed only on darwin here. If the precondition fails on ubuntu-latest, report it as a new Phase 6 gap with the CI log line, and do not weaken the test (no skip, no platform branch, no return to colour-scheme emulation, no relaxed thresholds). The unit proof above stands while that gap is open. No Linux baseline was touched by this plan (no `*-chromium-linux.png` in any of its commits).

## Human check (pending, headed)

Production build loaded unpacked (`pnpm build`, `.output/chrome-mv3`), Diggit theme System, macOS or Chrome appearance dark: press the shortcut on a real site; the palette is dark and the page shows through a light dim. Switch the OS appearance to light with the palette open: it turns light without reopening. Open the popup fallback on `chrome://extensions` and repeat. Not run here (headless only).

## Decisions Made
See key-decisions above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug in my own spec] Pixel decoder page stole focus**
- **Found during:** Task 1 (first red run)
- **Issue:** `pixelAt` opens a decoder page the first time it is used, which took focus from the host tab before the palette opened, so the field never became focused (it focuses only in a focused tab).
- **Fix:** `page.bringToFront()` after the "before" pixel and before the shortcut.
- **Files modified:** e2e/palette-theme.spec.ts
- **Committed in:** df1b1db

**2. [Rule 1 - Bug in my own spec] The in-panel pixel sat on the placeholder text**
- **Found during:** Task 1 (first green attempt)
- **Issue:** The plan's sample point (panel centre x, panel top + 30) lands on the field's placeholder, so channels read 123 to 142 in both themes, not the panel background.
- **Fix:** sample at panel top + 4 (the panel's top padding, above the field), where only the panel background is drawn; thresholds (below 80 dark, above 200 light) are unchanged.
- **Files modified:** e2e/palette-theme.spec.ts
- **Committed in:** df1b1db

---

**Total deviations:** 2 auto-fixed (both in the new spec). No product deviation, no baseline regenerated (the existing overlay and popup baselines matched unchanged on darwin).
**Impact on plan:** none; every threshold and assertion in the plan is kept.

## Issues Encountered
- `tests/search-bench.test.ts` (10k keyword/scan budget) failed in two full `pnpm test` runs while other sessions drove machine load to about 18, then passed alone and in the next full run (1095 passed). Unrelated to this plan; recorded as a load-sensitive flake.
- The plan's `pnpm verify:build` and `pnpm check` pass. `git diff --quiet package.json pnpm-lock.yaml` exits 0.
- Per the orchestrator, the full Playwright suite was not run here.

## Known Stubs

None.

## Threat Flags

None. T-06-24: the owner declaration stays inline with `!important` and is now pinned (value included) by `tests/palette-host.test.ts`. T-06-25 accepted as planned. T-06-SC: no installs.

## Self-Check: PASSED

- Created files present: `e2e/palette-theme.spec.ts`, `tests/theme-apply.test.ts`
- Commits present: `df1b1db`, `e750211`, `b69753f`
