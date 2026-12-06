---
phase: 06-quick-search-palette
plan: 11
subsystem: testing
tags: [playwright, screenshot-baselines, reduced-motion, performance, mv3, popup]

requires:
  - phase: 06-quick-search-palette
    provides: the overlay frame and host-page fixtures (06-03), the popup page (06-04), the shortcut hint and footer (06-07, 06-09), the kitchen-sink view and its spec (06-10)
provides:
  - e2e/palette-visual.spec.ts - real-frame geometry, overlay and popup baselines (light and dark, darwin), popup size, full-page sticky block, reduced motion
  - e2e/palette-perf.spec.ts - 10k open-to-typeable, keystroke paint and long-task budgets with a JSON attachment
  - update-snapshots workflow generating Linux baselines for sink-palette and palette-visual
  - fix for the popup list growing past 592px (flex-1 overrode the h-114 height)
  - the end-of-phase headed UAT list (below), pending human verification
affects: [verify-work, ship]

actuals:
  tokens: 7400
  tasks: 3
  commits: 4
plan_head_before: dbbb01b6ef36963ed430eb4d150718607ff7cef7
plan_head_after: a0e5d47eb2a96d8820f82744aa11929f319c604f
commits: 4

tech-stack:
  added: []
  patterns:
    - "Theme is set from an extension page through chrome.storage (the source of truth) and the diggit-theme localStorage mirror is polled, so the app's own reconcile cannot overwrite it"
    - "Frame timing: the open call time comes from the service worker's Date.now() and the frame's palette-ready mark is read as timeOrigin + startTime, both the machine wall clock"
    - "Reduced motion is asserted with Playwright media emulation on each page (it reaches the out-of-process frame) and the media query is checked in the measured document"

key-files:
  created:
    - e2e/palette-visual.spec.ts
    - e2e/palette-perf.spec.ts
    - e2e/palette-visual.spec.ts-snapshots/palette-overlay-light-chromium-darwin.png
    - e2e/palette-visual.spec.ts-snapshots/palette-overlay-dark-chromium-darwin.png
    - e2e/palette-visual.spec.ts-snapshots/palette-popup-light-chromium-darwin.png
    - e2e/palette-visual.spec.ts-snapshots/palette-popup-dark-chromium-darwin.png
  modified:
    - src/components/palette/palette.tsx
    - .github/workflows/update-snapshots.yml

key-decisions:
  - "The popup list and its state region are flex-none h-114: flex-1 set the flex basis to 0 and let the list size to its content, which made a results list with Open all 632px tall in a 592px popup and clipped the footer"
  - "Reduced-motion tests use page.emulateMedia as well as the launch flag: this Chromium build ignores --force-prefers-reduced-motion (matchMedia stays false), so the flag alone proves nothing"
  - "Keystroke paint is measured from the input event to the first frame that shows rows different from the recent saves (never the skeleton or an empty list), so a fast skeleton cannot flatter the number"

patterns-established:
  - "Baseline specs load the synthetic sample library through the full page first (an empty profile opens first run)"

requirements-completed: [QS-01, QS-02, QS-03, QS-04, QS-05]

coverage:
  - id: D1
    description: "In the real frame at 1280x800 the panel is 640px wide, within 1px of 160px from the top, rows are 56px; at a 600px viewport it is at most 568px and centred"
    requirement: QS-01
    verification:
      - kind: e2e
        ref: "e2e/palette-visual.spec.ts#at 1280x800 the panel is 640px wide, 160px (20 percent) from the top and its rows are 56px (QS-01)"
        status: pass
      - kind: e2e
        ref: "e2e/palette-visual.spec.ts#at a 600px viewport the panel is never wider than the viewport minus 32px (568)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Overlay baselines on hostile host pages in light and dark (darwin)"
    requirement: QS-03
    verification:
      - kind: automated_ui
        ref: "playwright:palette-overlay-light.png and palette-overlay-dark.png (e2e/palette-visual.spec.ts)"
        status: pass
    human_judgment: true
    rationale: "Pixel baselines were reviewed by eye once at creation; the Linux baselines do not exist until the update-snapshots workflow runs after push, and the look on real sites is a headed UAT item"
  - id: D3
    description: "The popup page is 640 wide and at most 592 tall in recent saves, results, no match and first run; popup baselines in light and dark (darwin)"
    requirement: QS-04
    verification:
      - kind: e2e
        ref: "e2e/palette-visual.spec.ts#popup page: 640 wide and at most 592 tall in recent saves, results and no match; baseline, light and dark"
        status: pass
      - kind: e2e
        ref: "e2e/palette-visual.spec.ts#popup page in a fresh profile (first run) is 640 wide and at most 592 tall (QS-04)"
        status: pass
    human_judgment: true
    rationale: "A real popup window (zoom, clipping, unpinned) is not observable headless; see UAT items 3 and 4"
  - id: D4
    description: "The full page's sticky block stays 116px with the shortcut hint at 1280, 640 and 520px, ready (with the info icon) and unavailable (with Retry); hint, Retry and info icon stay inside the status row"
    requirement: QS-05
    verification:
      - kind: e2e
        ref: "e2e/palette-visual.spec.ts#full page: the sticky block stays 116px with the hint at 1280, 640 and 520, ready and unavailable (QS-05)"
        status: pass
    human_judgment: false
  - id: D5
    description: "UI-SPEC motion backstop: under reduced motion document.getAnimations() is empty in the palette frame on recent saves, on a query with results, on no match, and on the full page with the shortcut Popover open"
    verification:
      - kind: e2e
        ref: "e2e/palette-visual.spec.ts#reduced motion (two tests)"
        status: pass
    human_judgment: false
  - id: D6
    description: "UI-SPEC populated backstop at 10k: typeable within 200 ms of the open call (median of 5, measured 64 ms, cold 95 ms), keystroke paint p50 at most 100 ms (measured 45 ms), no long task over 50 ms while typing"
    verification:
      - kind: e2e
        ref: "e2e/palette-perf.spec.ts#perf: the palette is typeable within 200 ms of the open call at 10k"
        status: pass
    human_judgment: true
    rationale: "Evidence is the 10k library in the headless e2e build only; the 50k library has no scripted loader and stays a human check (UAT item 8)"
  - id: D7
    description: "Real shortcut press and activeTab grant on a production build, fullscreen Esc, chrome:// PDF and Web Store popup, popup zoom clipping, live shortcut change, Windows/Linux key caps"
    verification: []
    human_judgment: true
    rationale: "Headed Chrome and a real key press are required; deferred to verify-work UAT (pending human verification, listed below)"

duration: 34min
completed: 2026-12-06
status: complete
---

# Phase 6 Plan 11: Real-frame and popup proof Summary

**Real-frame geometry, overlay and popup baselines, the sticky block with the hint, reduced motion and the 10k budgets (open to typeable 64 ms median, keystroke paint 45 ms p50) are proven in Playwright, and the proof found and fixed a popup that grew to 632px and clipped its footer**

## Performance

- **Duration:** 34 min (about 18 of them the full e2e suite)
- **Started:** 2026-12-06T14:00:00Z
- **Completed:** 2026-12-06T14:34:00Z
- **Tasks:** 3
- **Files modified:** 8 (6 created, 2 modified)

## Accomplishments
- `e2e/palette-visual.spec.ts`: geometry in the real frame (640 wide, 160px from the top, 56px rows, 568px at a 600px viewport), light and dark overlay baselines on hostile host pages (`font-size: 40px` and `6px`, `all: revert`, `color-scheme: dark`), popup size in four states with light and dark popup baselines, the 116px sticky block at three widths in ready and unavailable states, and reduced-motion checks for the frame and the Popover.
- `e2e/palette-perf.spec.ts`: the 10k library, five opens (median 64 ms, cold 95 ms against the 200 ms budget), ten queries (paint p50 45 ms, p95 54 ms against 100 ms) and no long task in the frame while typing or while opening. A JSON summary is attached.
- Real bug fixed in `palette.tsx` (below). `update-snapshots.yml` now also runs `sink-palette` and `palette-visual`, so the `update-snapshots` label produces their Linux PNGs.
- Whole suite on darwin: 206 passed, 6 skipped (the opt-in and pre-existing skips), 0 failed. `pnpm check` (1089 tests) and `pnpm verify:build` pass; `git diff --quiet package.json pnpm-lock.yaml` exits 0.

## Task Commits

1. **Task 1: Real-frame geometry and overlay baselines (tracer)** - `6a0a835` (test)
2. **Task 2: Popup, sticky block, reduced motion, workflow** - `fcd177a` (fix: popup height) and `f681bd1` (test)
3. **Task 3: 10k performance budgets** - `a0e5d47` (test)

**Plan metadata:** recorded in the docs commit that follows this summary.

## Files Created/Modified
- `e2e/palette-visual.spec.ts` - geometry, overlay and popup baselines, popup size, sticky block, reduced motion
- `e2e/palette-perf.spec.ts` - 10k open-to-typeable, keystroke paint, long tasks
- `e2e/palette-visual.spec.ts-snapshots/` - four darwin baselines (overlay and popup, light and dark)
- `src/components/palette/palette.tsx` - popup list and state region `flex-none h-114`
- `.github/workflows/update-snapshots.yml` - spec list and header comment

## Decisions Made
See key-decisions above. The tracer gate ran in auto/end-of-phase mode: the tracer's `<verify>` carries only an automated command, so it was re-run end to end (4 passed) before expansion.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The popup list grew with its results and clipped the footer**
- **Found during:** Task 2 (popup size check)
- **Issue:** With results plus the Open all option the popup document was 632px tall against a 592px window (the footer fell outside and `body` is `overflow-hidden`). `flex-1` on the list and on the state region sets the flex basis to 0 and overrides `h-114`, so neither held a fixed height; the same made short states (no match, first run) shorter than 592.
- **Fix:** popup uses `h-114 flex-none` on the listbox and on the state region; the overlay keeps `max-h-114 flex-1` and `min-h-48 flex-1`.
- **Files modified:** src/components/palette/palette.tsx
- **Verification:** the four popup states measure 640 by at most 592; `palette`, `palette-popup`, `shortcut` and `sink-palette` specs still pass with no baseline change
- **Committed in:** fcd177a

**2. [Rule 3 - Blocking] `--force-prefers-reduced-motion` does not enable reduced motion in this Chromium**
- **Found during:** Task 2 (reduced motion)
- **Issue:** `matchMedia('(prefers-reduced-motion: reduce)')` stayed false in the launched context, on the app page and in the frame, so the plan's flagged assumption does not hold; asserting `getAnimations()` under it would prove nothing.
- **Fix:** the profile is still launched with the flag (the plan's string stays in the spec) and every page also gets `page.emulateMedia({ reducedMotion: 'reduce' })`, which reaches the out-of-process frame; each test first asserts the media query matches in the document it measures.
- **Files modified:** e2e/palette-visual.spec.ts
- **Verification:** both reduced-motion tests pass with the media query asserted true
- **Committed in:** f681bd1

**3. [Rule 1 - Bug in my own spec] The first keystroke-paint measurement counted the skeleton**
- **Found during:** Task 3
- **Issue:** the first version stopped at the first frame whose row signature differed, which was the empty list while results loaded (6 ms, not a paint of results).
- **Fix:** wait for a non-empty signature that differs from the recent saves; the numbers moved to p50 45 ms.
- **Committed in:** a0e5d47

---

**Total deviations:** 3 auto-fixed (2 bugs, 1 blocking)
**Impact on plan:** The popup fix was needed for the plan's own truth (popup at most 592px) and is a real product defect. No scope creep.

## Issues Encountered
- The full page's unavailable sentence still overflows into Retry when the inline hint sits beside it (deferred-items.md item 1, from 06-10). It is not fixed: the UI-SPEC rule is unchanged and the fix needs a decision. The geometry check here asserts what the plan asks (hint, Retry, info icon inside the row box, sticky block 116px) and passes; it does not assert that the sentence text fits, because it does not at 640px and 1280px. Carried into the UAT list as item 9.
- `ort`-based meaning search loads in under 5 seconds in the e2e build, so the ready-state sticky check uses `{ meaning: true }`; the unavailable run reloads the page after `failEmbed('load')` because the model is already loaded in that offscreen document.

## Known Stubs

None.

## Threat Flags

None. T-06-23 mitigated: every spec loads the synthetic standard or large sample library only and no real profile is read. T-06-SC: `git diff --quiet package.json pnpm-lock.yaml` exits 0.

## End-of-phase UAT list (pending human verification, not performed by this plan)

All items need a headed Chrome and are deferred to `/gsd-verify-work`; none was run here.

1. **Real shortcut on a production build** (RESEARCH A2, QS-01, QS-03). `pnpm build`, load `.output/chrome-mv3` unpacked, open an https page and X, Reddit, YouTube and LinkedIn, press the real shortcut (Cmd+Shift+K or Ctrl+Shift+K) on each. Expected: the palette opens over each page with the field focused and lists the user's own library (not the first-run message); typing searches; Enter opens a tab; Esc closes. Proves the activeTab grant and the frame's unpartitioned storage in production.
2. **YouTube and fullscreen** (D-10, RESEARCH A1). With a video playing, open the palette and type j, k, space, f and /; then make the video fullscreen, press the shortcut, then Esc twice. Expected: the video never seeks, pauses, toggles fullscreen or focuses its search while typing; in fullscreen the palette is visible and focused; the first Esc exits fullscreen and the palette stays open, the second closes it.
3. **Fallback to the popup** (RESEARCH A3, QS-04). Press the shortcut on chrome://extensions, the Chrome Web Store and a PDF, with the extension pinned and again unpinned; press it again while the popup is open; then click the toolbar button. Expected: each opens the popup with the same search; a second press closes it; the toolbar button still opens the full page.
4. **Popup zoom** (UI-SPEC item 14). Open the popup fallback at 100% and 125% browser zoom. Expected: 640 by 592, no scrollbar, nothing clipped; if Chrome clips it the popup list drops to `h-100`.
5. **Live shortcut change** (D-06, D-07). In chrome://extensions/shortcuts change the Diggit shortcut, return to the Diggit tab and open the palette; then clear the shortcut. Expected: the status-row hint and the palette footer show the new keys without a reload; with none both show "No shortcut set · Set one" and nothing else nags.
6. **Windows or Linux key caps** (RESEARCH A5). If a Windows or Linux machine is available, read the hint there. Expected: key caps Ctrl, Shift, K and the accessible name "Control Shift K".
7. **Baseline look** (06-09 D5, D2 above). Eyeball the footer at narrow width and the unassigned line in light and dark, and the overlay baselines on a real busy site. Linux baselines do not exist yet (handoff below).
8. **50k library** (populated backstop). No scripted 50k loader exists, so open-to-typeable and keystroke paint at 50k are a human check with a real large library.
9. **Status-line overflow decision** (deferred-items.md item 1, from 06-10). On the full page, with meaning search unavailable, the sentence overflows into Retry when the inline hint sits beside it (about 57px at 1280px; the row needs about 777px). Needs a user decision between hiding the hint whenever the unavailable sentence shows (then update the 06-09 e2e) or showing key caps only above a wider container. This changes UI-SPEC "Shortcut hint on the full page"; the rule was not changed.

## Handoff: Linux baselines

CI compares against `*-chromium-linux.png`. After the branch is pushed, add the `update-snapshots` label to the PR (or dispatch `update-snapshots.yml`), download the `linux-snapshots` artifact, review and commit the new Linux PNGs for `e2e/sink-palette.spec.ts` (06-10) and `e2e/palette-visual.spec.ts` (this plan). Until then those screenshot tests fail on CI by design.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness
- Phase 6 has all eleven plans executed; `/gsd-verify-work` should run the UAT list above, and the Linux baseline handoff and the status-line overflow decision are open.

## Self-Check: PASSED

- Files: `e2e/palette-visual.spec.ts`, `e2e/palette-perf.spec.ts`, the four darwin PNGs, `src/components/palette/palette.tsx`, `.github/workflows/update-snapshots.yml` exist.
- Commits `6a0a835`, `fcd177a`, `f681bd1`, `a0e5d47` are ancestors of HEAD; `git rev-list --count dbbb01b..HEAD` is 4.
- Acceptance greps: "palette-panel", "160", "568" in palette-visual; "force-prefers-reduced-motion", "getAnimations", "116", "592" in palette-visual; "palette-ready", "longtask", "loadLibrary(page, 'large')" in palette-perf; the workflow names both specs (2 each).
- `pnpm check` (1089 tests), `pnpm verify:build` and the whole Playwright suite on darwin (206 passed, 6 skipped) pass; `git diff --quiet package.json pnpm-lock.yaml` exits 0.

---
*Phase: 06-quick-search-palette*
*Completed: 2026-12-06*
