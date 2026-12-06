---
phase: 06-quick-search-palette
verified: 2026-12-06T23:15:00Z
status: passed
score: 5/5 roadmap success criteria verified (plus both gap closures G-6-7 and G-6-9); 9/9 headed items human-verified in UAT
covered_files:
  - ".planning/phases/06-quick-search-palette/06-01-PLAN.md"
  - ".planning/phases/06-quick-search-palette/06-01-SUMMARY.md"
  - ".planning/phases/06-quick-search-palette/06-02-PLAN.md"
  - ".planning/phases/06-quick-search-palette/06-02-SUMMARY.md"
  - ".planning/phases/06-quick-search-palette/06-03-PLAN.md"
  - ".planning/phases/06-quick-search-palette/06-03-SUMMARY.md"
  - ".planning/phases/06-quick-search-palette/06-04-PLAN.md"
  - ".planning/phases/06-quick-search-palette/06-04-SUMMARY.md"
  - ".planning/phases/06-quick-search-palette/06-05-PLAN.md"
  - ".planning/phases/06-quick-search-palette/06-05-SUMMARY.md"
  - ".planning/phases/06-quick-search-palette/06-06-PLAN.md"
  - ".planning/phases/06-quick-search-palette/06-06-SUMMARY.md"
  - ".planning/phases/06-quick-search-palette/06-07-PLAN.md"
  - ".planning/phases/06-quick-search-palette/06-07-SUMMARY.md"
  - ".planning/phases/06-quick-search-palette/06-08-PLAN.md"
  - ".planning/phases/06-quick-search-palette/06-08-SUMMARY.md"
  - ".planning/phases/06-quick-search-palette/06-09-PLAN.md"
  - ".planning/phases/06-quick-search-palette/06-09-SUMMARY.md"
  - ".planning/phases/06-quick-search-palette/06-10-PLAN.md"
  - ".planning/phases/06-quick-search-palette/06-10-SUMMARY.md"
  - ".planning/phases/06-quick-search-palette/06-11-PLAN.md"
  - ".planning/phases/06-quick-search-palette/06-11-SUMMARY.md"
  - ".planning/phases/06-quick-search-palette/06-12-PLAN.md"
  - ".planning/phases/06-quick-search-palette/06-12-SUMMARY.md"
  - ".planning/phases/06-quick-search-palette/06-13-PLAN.md"
  - ".planning/phases/06-quick-search-palette/06-13-SUMMARY.md"
  - "e2e/fixtures.ts"
  - "e2e/palette-hostile.spec.ts"
  - "e2e/palette-perf.spec.ts"
  - "e2e/palette-popup.spec.ts"
  - "e2e/palette-theme.spec.ts"
  - "e2e/palette-visual.spec.ts"
  - "e2e/palette.spec.ts"
  - "e2e/semantic-status.spec.ts"
  - "e2e/shortcut.spec.ts"
  - "e2e/sink-palette.spec.ts"
  - "e2e/sink.spec.ts"
  - "public/palette-host.js"
  - "public/theme-init-palette.js"
  - "scripts/assert-build.mjs"
  - "src/components/palette/palette-footer.tsx"
  - "src/components/palette/palette-row.tsx"
  - "src/components/palette/palette.tsx"
  - "src/components/semantic-status.tsx"
  - "src/components/shortcut-hint.tsx"
  - "src/components/status-line.tsx"
  - "src/entrypoints/app/App.tsx"
  - "src/entrypoints/background.ts"
  - "src/entrypoints/kitchen-sink/Phase6Sink.tsx"
  - "src/entrypoints/palette-popup/main.tsx"
  - "src/entrypoints/palette/index.html"
  - "src/entrypoints/palette/main.tsx"
  - "src/hooks/use-shortcut.ts"
  - "src/hooks/use-theme.ts"
  - "src/lib/app-url.ts"
  - "src/lib/shortcut.ts"
  - "src/palette/command.ts"
  - "src/palette/messages.ts"
  - "tests/palette-host.test.ts"
  - "tests/theme-apply.test.ts"
  - "wxt.config.ts"
covered_digest: "v3:sha256:a106e9a885889aabf0f1e515e5d7ceb0940116417c14e9557b0f1684af09b32f"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: human_needed
  previous_score: "5/5 roadmap success criteria verified in code (headless evidence); 9 headed-only items outstanding"
  gaps_closed:
    - "G-6-7: System theme with a dark browser preference rendered the overlay white (06-12)"
    - "G-6-9: unavailable sentence overflowed into Retry beside the inline shortcut hint (06-13)"
  gaps_remaining: []
  regressions: []
---

# Phase 6: Quick Search Palette Verification Report

**Phase Goal:** From any web page, a keyboard shortcut opens Diggit's search as a command palette that is fully isolated from the page. Where an overlay can't run, the shortcut falls back to the extension popup.
**Verified:** 2026-12-06
**Status:** passed
**Re-verification:** Yes, after gap closure 06-12 (G-6-7) and 06-13 (G-6-9), and after UAT (06-UAT.md, status complete, 9 of 9 passed by the user in a real browser).
**Mode:** mvp (ROADMAP). The phase goal is not a User Story string, so the user-story format guard was not applied; verification used the five roadmap success criteria directly, as in the prior report.

## Result

The goal is achieved in the codebase. All five roadmap success criteria still hold on the current code. The two gap plans were read in the actual source, not taken from their SUMMARYs, and both are implemented and wired. The nine headed-only items the previous report listed as outstanding were run by the user in a real browser (UAT 9/9 pass, including re-checks of tests 7 and 9 after the fixes), so the human verification list is now empty. What is left is residual risk, listed under Warnings: Playwright specs that were not re-run after the final commits, Linux CI and Linux baselines that only exist after a push, and five open code-review warnings.

I did not run the Playwright suite (told not to). The e2e evidence below is therefore either read-from-source (specs exist, assert what is claimed) or reported by the 06-12 and 06-13 SUMMARYs; I label which.

## Changes since the prior report (16cb022 to HEAD, non-planning files)

23 files. Source: `public/palette-host.js`, `public/theme-init-palette.js`, `src/entrypoints/palette/index.html`, `src/hooks/use-theme.ts`, `src/components/palette/palette.tsx`, `src/components/semantic-status.tsx`, `status-line.tsx`, `shortcut-hint.tsx`, `src/entrypoints/app/App.tsx`, `src/entrypoints/kitchen-sink/Phase6Sink.tsx`. Tests: `tests/palette-host.test.ts`, `tests/theme-apply.test.ts` (new), `e2e/palette-theme.spec.ts` (new), plus edits to `palette-visual`, `shortcut`, `sink-palette`, `sink`, `semantic-status` specs, `fixtures.ts`, four darwin sink PNGs.

## Goal Achievement

### Observable Truths (roadmap success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Global shortcut on any normal page opens a palette with the field focused and the same results as the full page | VERIFIED | Unchanged by the gap plans; prior wiring re-read where touched. `palette.tsx` still mounts the same `useSearch`/`useRows` path; the only edit is one `useFollowTheme(...)` call at the top of `Palette`. `.output/chrome-mv3` rebuilt by me via `pnpm verify:build` contains `palette-host.js`, `palette.html`, `palette-popup.html`, `theme-init-palette.js`. Real key press on X, Reddit, YouTube, LinkedIn and a plain page: UAT test 1 pass (user, real browser). |
| 2 | Arrows move, Enter opens in a new tab, Cmd/Ctrl+Enter opens in a background tab, Esc or a click outside closes | VERIFIED | No change to `onFieldKeyDown`, `open()`, `close()` or `messages.ts` in the gap diffs. `tests/palette-messages.test.ts` passes in my `pnpm test` run. `e2e/palette.spec.ts` still covers the interactions (not re-run by me). |
| 3 | Typing never triggers host-page shortcuts; the palette looks and behaves the same on odd root font sizes, dark schemes, strict CSP and fullscreen video | VERIFIED | The one structural change is `palette-host.js` `color-scheme:light !important` to `color-scheme:light dark !important` on the owner iframe, with a matching fixed `light dark` root in `theme-init-palette.js`. Isolation properties are untouched (no window message channel, `all:initial`, `popover=manual`, `!important` geometry); `assert-build` re-confirms "palette-host.js has no window message channel to the host page" and no network calls. The change is pinned by a unit test: `tests/palette-host.test.ts` "declares exactly one color-scheme, light dark" (passes). UAT tests 1 and 2 (real fullscreen, YouTube playback keys): pass. |
| 4 | On chrome:// pages, the Web Store and PDFs the same shortcut opens the extension popup with the same search | VERIFIED | `command.ts` unchanged by the gap plans; `tests/palette-command.test.ts` passes. Popup now also follows theme through `useFollowTheme('page')` in the shared `Palette` (read in source). UAT tests 3 and 4 (real chrome://, Web Store, PDF, zoom 100% and 125%): pass. |
| 5 | User can see the active shortcut inside Diggit and follow a link to change it | VERIFIED | `ShortcutHint` still renders the full-page inline hint, the palette footer variant and the "No shortcut set · Set one" state. The `hideWhenNarrow` prop was removed (grep: zero remaining references in `src`, `e2e`, `tests`); `App.tsx` now passes `trailing={unavailable ? undefined : <ShortcutHint variant="inline" />}`, so the footer keeps the shortcut and the full page hides the inline hint only while the unavailable sentence shows (the user's G-6-9 decision, recorded in UAT). `tests/shortcut.test.ts` passes. UAT tests 5 and 6 (live shortcut change, non-Mac key caps): pass. |

**Score:** 5/5 roadmap truths verified. 0 behavior-unverified.

### Gap closures

| Gap | Truth | Status | Evidence |
|-----|-------|--------|----------|
| G-6-7 (06-12) | With System theme and Chrome or the OS in dark mode, the overlay renders dark, like the popup; follows live changes | VERIFIED (code and unit proof; headed re-check done) | Code: `palette-host.js` owner `color-scheme:light dark !important`; `theme-init-palette.js` sets fixed root `light dark` and toggles `.dark` from the real preference; `use-theme.ts` exports pure `resolveDark` and `applyTheme(root, theme, prefersDark, target)` where `overlay-frame` toggles `.dark` only and never the root scheme, plus `useFollowTheme(target)` with a `themeItem.watch` listener and a `matchMedia` change listener while System; `useTheme()` is `useFollowTheme('page')` plus persistence; `Palette` calls `useFollowTheme('overlay-frame' or 'page')`. Tests I ran: `pnpm test`, 1095 passed, 1 skipped, including `tests/theme-apply.test.ts` (runs the init script in a vm for every theme and preference, and pins that `applyTheme('overlay-frame')` never sets the root scheme) and the owner-scheme pin in `tests/palette-host.test.ts`. Real-preference e2e `e2e/palette-theme.spec.ts` (7 tests, no skip or fixme, grep clean) exists; its pass is the 06-12 SUMMARY's claim on darwin, not my run. Headed: UAT test 7 re-run after the fix, pass ("my chrome is in dark mode already but palette shows white" is resolved). |
| G-6-9 (06-13) | With meaning search unavailable the full-page status line never overflows: hint hidden, sentence truncated to one line, full sentence in a tooltip | VERIFIED (code; headed re-check done on the kitchen sink) | Code: `App.tsx` hides the inline hint while unavailable; `status-line.tsx` gives the count `shrink-100000` while unavailable so it collapses first, and moves the separator inside the count so no orphan dot is left; `semantic-status.tsx` `UnavailableSentence` is `min-w-0`, `truncate`, a tab stop and a `Tooltip` only while `scrollWidth > clientWidth` (ResizeObserver), tooltip `aria-hidden`, full text always in the live region; the shadcn `Tooltip` is the repo's existing `ui/tooltip.tsx` (Base UI), unmodified. Kitchen sink adds `unavailable-640` (truncated) and keeps `unavailable-520`, both without the hint. Evidence: `pnpm test` pass (no unit test targets this layout); layout and tooltip checks are e2e only (`palette-visual` full-page geometry, `shortcut`, `semantic-status` "unavailable, truncated (G-6-9)"). Per the 06-13 SUMMARY the Task 1 and 2 specs passed and the tooltip test passed once alone; the rest were not re-run after Task 3 (see Warnings). Headed: UAT test 9 re-run on the e2e kitchen sink, pass: rows truncate with an ellipsis before Retry, no hint, tooltip on hover and focus. Deferred item 1 is closed in `deferred-items.md`. |

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `public/palette-host.js`, `public/theme-init-palette.js` | VERIFIED | Substantive, wired (executed by `command.ts` / loaded by `palette/index.html`); `.output` copies identical to `public/` after my rebuild. |
| `src/hooks/use-theme.ts` | VERIFIED | `useFollowTheme`, `applyTheme`, `resolveDark` consumed by `useTheme` (full page) and `Palette` (overlay and popup). |
| `src/components/semantic-status.tsx`, `status-line.tsx`, `shortcut-hint.tsx`, `App.tsx` | VERIFIED | Wired; `hideWhenNarrow` fully removed with no dangling references. |
| `src/entrypoints/kitchen-sink/Phase6Sink.tsx` | VERIFIED | Dev-only sink; `assert-build` confirms "no kitchen sink" in the production build. |
| Phase 6 e2e specs, darwin baselines | VERIFIED (present, substantive) | Linux baselines absent (Warnings). |

### Key Link Verification

| From | To | Status | Details |
|------|----|--------|---------|
| `Palette` | `useFollowTheme` | WIRED | `palette.tsx` import and call, target by `variant`. |
| `useFollowTheme` | `themeItem` and `matchMedia` | WIRED | `getValue`/`watch` and a change listener while System. |
| `palette/index.html` | `theme-init-palette.js` | WIRED | classic script before first paint; present in build. |
| `palette-host.js` owner scheme | frame `prefers-color-scheme` | WIRED | `light dark` on both ends, pinned by unit tests. |
| `App.tsx` | `StatusLine` `trailing` | WIRED | hint omitted while `status.view.kind === 'unavailable'`. |
| `StatusLine` | `SemanticSegment` -> `UnavailableSentence` -> `Tooltip` | WIRED | truncation observer drives `disabled` and `tabIndex`. |

### Data-Flow Trace (Level 4)

Unchanged from the prior report for results, recent saves and shortcut keys (all FLOWING). New: `useFollowTheme` reads `themeItem` (real storage) and `matchMedia` (real preference), not literals; `UnavailableSentence` text comes from `unavailableText(view.reason)` driven by the live semantic status, and truncation is measured from the DOM, not hard-coded. FLOWING.

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Whole Vitest suite (palette host, messages, command, shortcut, route, theme-apply, search-bench and the rest) | `pnpm test` | 62 files passed, 1 skipped; 1095 passed, 1 skipped. search-bench passed in this run (p50 scan 17.8 ms at 10k), no rerun needed | PASS |
| Production build contract | `pnpm verify:build` | "assert-build passed": manifest exactly activeTab, alarms, offscreen, scripting, storage, unlimitedStorage; open-palette command; one dynamic-URL web resource; min Chrome 127; no default_popup, host_permissions, content_scripts or `<all_urls>`; no kitchen sink; no test hooks in any built script; palette-host.js has no network calls and no window message channel; 130.3 MB under 150 MB | PASS |
| `hideWhenNarrow` fully removed | `grep -rn hideWhenNarrow src e2e tests` | no output | PASS |
| No skip/fixme in the new theme spec | `grep -nE "test\.(skip\|fixme)" e2e/palette-theme.spec.ts` | no output; 7 tests listed | PASS |
| Debt markers in phase implementation files | `grep -nE "TBD\|FIXME\|XXX"` over source files | no output | PASS |
| Full Playwright suite | not run (instructed) | n/a | SKIP |

### Probe Execution

Step 7c: SKIPPED. No `probe-*.sh` is declared by any Phase 6 plan or summary.

### Requirements Coverage

| Requirement | Status | Evidence |
|-------------|--------|----------|
| QS-01 shortcut opens a focused palette | SATISFIED | Truth 1, UAT 1. 06-12 also claims it; the dark-theme follower does not touch focus. |
| QS-02 arrows, Enter, Cmd/Ctrl+Enter, Esc, click outside | SATISFIED | Truth 2. |
| QS-03 keys never reach the host; consistent on every site | SATISFIED | Truth 3 plus G-6-7 (looks the same in dark). UAT 1, 2, 7. |
| QS-04 popup fallback | SATISFIED | Truth 4, UAT 3, 4. |
| QS-05 see the shortcut, link to change it | SATISFIED | Truth 5, UAT 5, 6, 9. |

All five are `[x]` / Complete in REQUIREMENTS.md and map only to Phase 6. No ORPHANED requirements. Note: 06-13 lists `requirements-completed: []`; that is a plan-frontmatter nit, since G-6-9 is a UI-SPEC rule change to QS-05's surface, not a new requirement.

### Prohibitions

Unchanged from the prior report, none contradicted by the gap diffs. Judgment-tier items remain non-authoritative judge verdicts, flagged `unverified-prohibition`, low risk: Diggit never rebinds the shortcut (06-07; the diffs add no `commands.update`); sink and baselines hold synthetic data only (06-10, 06-11). The new `palette-theme.spec.ts` and sink changes use the same synthetic sample libraries.

### Anti-Patterns Found

None new. No TBD/FIXME/XXX in the covered implementation files. The earlier "unavailable sentence overflows into Retry" warning is closed by G-6-9. The open review items are unchanged (below).

### Human Verification

None outstanding. The nine items from the prior report were run by the user in a real browser and recorded in `06-UAT.md` (9 of 9 pass). Two were reopened after the gap fixes (tests 7 and 9) and re-passed. Caveats recorded by the user: test 8 (50k library) was checked by feel on the 10k demo library because Diggit has no 50k loader, so the 50k figure rests on the 10k automated budgets (64 ms open-to-typeable, 45 ms keystroke paint p50) plus that feel check; test 7 Part B (Linux baselines) is a follow-up after push, not a pass of Linux screenshots.

## Warnings (residual risk, not gaps)

None of these is a defect in the code; each is evidence that does not exist yet.

1. **Specs not re-run after the final commits (06-13 Task 3 and the 06-12 and 06-13 changes).** After the tooltip commit the SUMMARY says only the new `unavailable, truncated (G-6-9)` test was run; `sink.spec.ts`, `sink-palette.spec.ts`, `palette-visual.spec.ts` (full page), `shortcut.spec.ts` and the other `semantic-status.spec.ts` tests were not, and the full Playwright suite was not run after either gap plan. Those specs passed before Task 3 (per SUMMARY) and the tooltip only adds a closed popup and a conditional `tabIndex`, so a screenshot or geometry change is not expected, but it is unproven. Read of the code shows no reason for a regression (the tooltip is closed in every shot; `tabIndex` does not paint), so this stays a warning. The user's UAT re-checks of tests 7 and 9 in a real browser, on the final code, cover the visible behavior.
2. **Linux CI check of `e2e/palette-theme.spec.ts` on the first push.** Its flags (`--blink-settings=preferredColorScheme`) were confirmed on darwin only. The spec fails loudly rather than skipping. If the precondition fails on ubuntu-latest it is a new Phase 6 gap; the unit proofs (`theme-apply`, `palette-host`) cover the code side meanwhile.
3. **Linux screenshot baselines.** No `*-chromium-linux.png` exists for the sink-palette or palette-visual specs; CI screenshot tests fail by design until `.github/workflows/update-snapshots.yml` is run after push. The four sink-phase6 darwin PNGs were regenerated by 06-13 and reviewed by eye by the executor and the user.
4. **Five open code-review warnings** (`06-REVIEW-DISPOSITION.md`, all `open`, none Critical): WR-01 the `closed` latch is not released if `palette.close` fails; WR-02 the host script picks the last `dialog:modal` in DOM order, not the top-most; WR-03 the snapshot workflow concurrency group can be cancelled by an unrelated label; WR-04 Shift/Alt-click and context menu use the native anchor, bypassing the validated open path; WR-05 a failed foreground open silently closes the palette and a saved `http://` URL maps to the library page. Plus nine info items. Recommend triaging WR-01, WR-02 and WR-05 before the Web Store launch.
5. **50k library** is proven only by the 10k automated budgets and a by-feel check (see Human Verification).
6. `tests/search-bench.test.ts` is load-sensitive (it flaked in two 06-12 runs and one 06-13 run under machine load); it passed in my run.

## Gaps Summary

No gaps. The roadmap goal and all five success criteria hold on the current code. Both gap-closure plans are implemented as their summaries describe (checked in source, not trusted), wired, unit-pinned where a unit test is possible, and re-checked headed by the user. The remaining items are follow-ups after a push (Linux CI and baselines) and un-run specs, recorded above as residual risk.

---

_Verified: 2026-12-06_
_Verifier: Claude (gsd-verifier)_
