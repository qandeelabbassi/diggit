---
phase: 06-quick-search-palette
verified: 2026-12-06T20:00:00Z
status: human_needed
score: 5/5 roadmap success criteria verified in code (headless evidence); 9 headed-only items outstanding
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
  - "e2e/palette-hostile.spec.ts"
  - "e2e/palette-perf.spec.ts"
  - "e2e/palette-popup.spec.ts"
  - "e2e/palette-visual.spec.ts"
  - "e2e/palette.spec.ts"
  - "e2e/shortcut.spec.ts"
  - "e2e/sink-palette.spec.ts"
  - "public/palette-host.js"
  - "scripts/assert-build.mjs"
  - "src/components/palette/palette-footer.tsx"
  - "src/components/palette/palette-row.tsx"
  - "src/components/palette/palette.tsx"
  - "src/components/shortcut-hint.tsx"
  - "src/entrypoints/background.ts"
  - "src/entrypoints/palette-popup/main.tsx"
  - "src/entrypoints/palette/main.tsx"
  - "src/hooks/use-shortcut.ts"
  - "src/lib/app-url.ts"
  - "src/lib/shortcut.ts"
  - "src/palette/command.ts"
  - "src/palette/messages.ts"
  - "wxt.config.ts"
covered_digest: "v3:sha256:7dc3089c51db2d30a15c8cc13027f5f7d201c00d0475577dd89779c790fb6c80"
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "Real shortcut press on a production build on X, Reddit, YouTube, LinkedIn and a plain https page"
    expected: "Palette opens over the page with the field focused and lists the user's own library; typing searches; Enter opens a tab; Esc closes. Proves the activeTab grant from a real command gesture and the frame's storage in production."
    why_human: "Playwright cannot simulate a commands gesture (the e2e build calls the same handler through a test hook and holds localhost host permissions). activeTab-from-command is the only thing that lets scripting.executeScript run in production."
  - test: "YouTube playback keys and real fullscreen"
    expected: "j, k, space, f and / typed in the palette never seek, pause, toggle fullscreen or focus YouTube search; in real fullscreen the palette is visible and focused; first Esc exits fullscreen, second Esc closes the palette (D-10)."
    why_human: "Real fullscreen with a real video and site scripts is not reproducible headless; the e2e uses a fixture fullscreen div and video."
  - test: "Popup fallback on chrome://extensions, the Chrome Web Store and a PDF, pinned and unpinned, then press again, then click the toolbar button"
    expected: "Each opens the popup with the same search; second press closes it; toolbar button still opens the full page."
    why_human: "Real chrome:// pages, the Web Store and Chrome's PDF viewer plus action.openPopup behaviour with a real toolbar; the Web Store e2e is opt-in."
  - test: "Popup at 100% and 125% browser zoom"
    expected: "640 by 592, no scrollbar, nothing clipped (if clipped, drop the popup list to h-100)."
    why_human: "A real popup window's zoom and clipping is not observable headless."
  - test: "Live shortcut change at chrome://extensions/shortcuts, then clear it"
    expected: "Status-row hint and palette footer show the new keys without a reload; with none both show 'No shortcut set · Set one' and nothing else nags."
    why_human: "Needs the real Chrome shortcuts page; commands.onChanged does not exist in Chrome 156, so re-read on focus/visibility is the only mechanism and is only provable against real Chrome."
  - test: "Windows or Linux key caps"
    expected: "Hint reads Ctrl, Shift, K with accessible name 'Control Shift K'."
    why_human: "Needs a non-Mac machine; the unit parser tests cover the string form but not the real Chrome report."
  - test: "Baseline look on a real busy site and Linux baselines"
    expected: "Overlay, narrow footer and unassigned line look right in light and dark. Linux PNGs for sink-palette and palette-visual must be generated by the update-snapshots workflow before CI screenshot tests can pass."
    why_human: "Pixel baselines were eyeballed once on darwin; Linux baselines do not exist yet, so those CI screenshot tests fail by design until the workflow is run."
  - test: "50k library"
    expected: "Open-to-typeable and keystroke paint stay within the 10k budgets' spirit (typeable quickly, paint p50 at most about 100 ms) with a real large library."
    why_human: "No scripted 50k loader exists; the 10k budget is proven headless (median 64 ms open-to-typeable, p50 45 ms paint) but 50k is a human check."
  - test: "Status-line overflow decision (deferred-items.md item 1)"
    expected: "Decide between hiding the inline shortcut hint whenever the 'meaning search unavailable' sentence shows, or showing key caps only above a wider container. Currently, with meaning search unavailable on the full page, the sentence overflows about 57px into Retry at 1280px."
    why_human: "Visible UI defect in an error state. Fixing it changes the UI-SPEC rule for the full-page hint, so it needs a product decision; the 06-09 and 06-11 geometry checks pass because they test the row box, not the text."
---

# Phase 6: Quick Search Palette Verification Report

**Phase Goal:** From any web page, a keyboard shortcut opens Diggit's search as a command palette that is fully isolated from the page. Where an overlay can't run, the shortcut falls back to the extension popup.
**Verified:** 2026-12-06
**Status:** human_needed
**Re-verification:** No, initial verification
**Mode:** mvp (ROADMAP). The phase goal is not a User Story string, so the user-story format guard was not applied; verification used the four-part roadmap success criteria directly.

## Goal Achievement

The goal is achieved in the codebase. Every roadmap success criterion has a real implementation, wired end to end, with unit tests that I re-ran and e2e specs that I read. Nothing is stubbed. What remains is the set of checks that only a headed Chrome with a real key press can settle, plus one visible UI defect awaiting a product decision. No gaps.

### Observable Truths (roadmap success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Global shortcut on any normal page opens a palette with the field focused and the same results as the full page | VERIFIED (real key press is human item 1) | `wxt.config.ts` declares the `open-palette` command (Ctrl+Shift+K, Command+Shift+K on Mac) and `activeTab` + `scripting`, no host_permissions, no content_scripts. `background.ts:107` routes `commands.onCommand` to `handlePaletteCommand` with nothing awaited first. `command.ts` injects `public/palette-host.js` via `scripting.executeScript`; that script appends an extension-origin `palette.html` iframe (dynamic URL). `palette.tsx` focuses the field on mount, on window focus and on re-enable, and reads results from the same `useSearch`/`useRows` hooks as the full page, slicing to 50. `e2e/palette.spec.ts` compares the first 8 row hrefs with the full page. Built `.output/chrome-mv3` contains `palette-host.js`, `palette.html`, `palette-popup.html`; `pnpm verify:build` passes (manifest pinned). |
| 2 | Arrows move, Enter opens in a new tab, Cmd/Ctrl+Enter opens in a background tab, Esc or a click outside closes | VERIFIED | `palette.tsx` `onFieldKeyDown` (ArrowUp/Down clamp, Enter, meta/ctrl+Enter), `open()` sends `palette.open` to the worker, which re-validates the URL (`messages.ts` `onPaletteOpen`, sender id check, `resolveOpenUrl` allow-list). Esc and scrim click go through the modal `Dialog` `onOpenChange` to `close()`, which sends `palette.close`; the worker messages the host script to remove the frame. Background opens keep the palette open, mark the row with a Check and announce it. Unit tests `palette-messages.test.ts` pass; `palette.spec.ts` covers arrows, Esc, query reset, click, background open and scrim. |
| 3 | Typing never triggers host-page shortcuts; the palette looks and behaves the same on odd root font sizes, dark schemes, strict CSP and fullscreen video | VERIFIED headless (real YouTube and real fullscreen are human item 2) | Isolation is structural: a cross-origin extension iframe, no window message channel (`assert-build` checks `palette-host.js` has none and no network calls). `palette-host.js` uses `all:initial`, `!important` fixed full-viewport frame, `color-scheme:light` transparent background, `popover="manual"` + `showPopover()` for the top layer over fullscreen, and mounts inside the top-most `dialog:modal`. `e2e/palette-hostile.spec.ts` has real hostile fixtures: capture-phase listeners for j k / ? space f recording zero events while typing; 6px and 40px root fonts with a reset (panel 640px, field 16px); `color-scheme: dark`; `frame-src 'none'` CSP; fullscreen div and video; host html/body class, style, overflow and scroll unchanged; focus restore. `palette-visual.spec.ts` has overlay baselines on hostile pages in light and dark (darwin). |
| 4 | On chrome:// pages, the Web Store and PDFs the same shortcut opens the extension popup with the same search | VERIFIED headless (real chrome://, Web Store, PDF is human item 3) | `command.ts` `handlePaletteCommand`: any `executeScript` rejection or a host script result of `unsupported` (non-text/html, non-http(s)) routes to `noOverlay` -> `createPopupFallback`: `setPopup(tabId, palette-popup.html)` -> `openPopup()` -> always clear in `finally`; an open popup is closed instead (toggle); one in-flight attempt is shared; any rejection opens or focuses the full page. No `default_popup` in the manifest (asserted by `assert-build`). `palette-popup/main.tsx` renders the same `Palette` component with `variant="popup"`. `tests/palette-command.test.ts` (23 tests) re-run and pass; `e2e/palette-popup.spec.ts` covers a real `chrome://` page, a PDF, the second-press close, and the toolbar button staying intact. The Web Store case is opt-in e2e only. |
| 5 | User can see the active shortcut inside Diggit and follow a link to change it | VERIFIED headless (live change and non-Mac caps are human items 5, 6) | `use-shortcut.ts` reads `browser.commands.getAll()` for the `open-palette` command, re-reads on window focus and visibilitychange, and uses `commands.onChanged` only where present. `shortcut.ts` parses Mac symbol and word forms; empty means unassigned. `ShortcutHint` renders the full-page inline hint (status row, with a popover titled "Quick search shortcut" and a Change shortcut button), the palette footer variant, and the quiet "No shortcut set · Set one" state. `ChangeShortcutButton` sends `shortcuts.open`; the worker opens `chrome://extensions/shortcuts` from one fixed URL with a sender id check. Diggit never rebinds. `App.tsx:68` mounts the inline hint in the `StatusLine` trailing slot. `tests/shortcut.test.ts` passes; `e2e/shortcut.spec.ts` (7 tests) and the sink spec cover the states. |

**Score:** 5/5 truths verified in code and headless evidence; 0 present-but-behavior-unverified (every behavior-dependent truth has a unit or e2e test: toggle/focus restore, single-flight popup fallback, popup clear, query reset on Esc, hash hand-over reset).

### Plan-level must-haves spot-checked (beyond the roadmap SCs)

| Truth | Status | Evidence |
|-------|--------|----------|
| Production manifest exactly: activeTab, alarms, offscreen, scripting, storage, unlimitedStorage; one command; one web_accessible_resources entry (http/https, use_dynamic_url); min Chrome 127; no host_permissions, content_scripts, default_popup | VERIFIED | Read `.output/chrome-mv3/manifest.json` directly; `pnpm verify:build` ran and passed ("assert-build passed", including "palette-host.js has no window message channel to the host page" and "no test hooks ... in any built script"). |
| Message handlers reject foreign senders; `palette.open` URL allow-list | VERIFIED | `messages.ts` reads: `sender.id !== extensionId` throws in all four handlers; `palette.close` also requires a sender tab; `palette-messages.test.ts` passes. |
| Open all N results carries the query to the full page by hash and clears it | VERIFIED | `palette.tsx` `openApp`, `App.tsx` `hashQuery` / hashchange handler / `replaceState` back to `#/`; `route.test.ts` passes; `palette.spec.ts` covers reload not re-seeding. |
| 10k performance budgets | VERIFIED headless | `palette-perf.spec.ts` reports median open-to-typeable 64 ms (budget 200), keystroke paint p50 45 ms (budget 100), no long task over 50 ms. 50k is human item 8. |
| UI-SPEC motion backstop | VERIFIED | `palette-visual.spec.ts` asserts `getAnimations()` empty under emulated reduced motion, with the media query asserted true first. |
| UI-SPEC isolation backstop (`verification: backstop`) | VERIFIED with explicit evidence | Held-out fixtures in `palette-hostile.spec.ts` exercise all seven host-frame contract points; real-site behaviour is routed to human items 1 and 2 regardless. |

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `public/palette-host.js` (77 lines) | VERIFIED | Substantive and wired: executed by `command.ts`, present in the build output. |
| `src/palette/command.ts`, `messages.ts` | VERIFIED | Substantive; wired from `background.ts` (lines 5-6, 106-110, 278-282). |
| `src/components/palette/palette.tsx` (644), `palette-row.tsx`, `palette-footer.tsx` | VERIFIED | Full state machine (list, pending, importing, first-run, error, no-match); used by both `entrypoints/palette/main.tsx` and `entrypoints/palette-popup/main.tsx`. |
| `src/entrypoints/palette/`, `palette-popup/` | VERIFIED | Both built to `palette.html` and `palette-popup.html` in `.output/chrome-mv3`. |
| `src/lib/shortcut.ts`, `src/hooks/use-shortcut.ts`, `src/components/shortcut-hint.tsx` | VERIFIED | Used by the full page and the palette footer. |
| `e2e/palette*.spec.ts`, `shortcut.spec.ts`, `sink-palette.spec.ts` + darwin baselines | VERIFIED | Substantive (spot-read the hostile hotkey, geometry and popup specs). Linux baselines absent (see warnings). |

### Key Link Verification

| From | To | Status | Details |
|------|----|--------|---------|
| `background.ts` `commands.onCommand` | `handlePaletteCommand` | WIRED | Line 107-108, filtered by `PALETTE_COMMAND`. |
| `command.ts` | `public/palette-host.js` | WIRED | `scripting.executeScript` with `/palette-host.js`. |
| `palette-host.js` | `palette.html` | WIRED | `chrome.runtime.getURL('palette.html')` iframe, `web_accessible_resources` match in the manifest. |
| `palette.tsx` | worker (`palette.open`, `palette.close`, `palette.openApp`, `shortcuts.open`) | WIRED | `bgMsg.sendMessage`; handlers registered through `registerPaletteMessages` at `background.ts:110`. |
| worker `palette.close` | host script | WIRED | `tabs.sendMessage(PALETTE_CLOSE_MESSAGE, { frameId: 0 })`, listener in `palette-host.js`. |
| `command.ts` fallback | `palette-popup.html` | WIRED | `setPopup`/`openPopup`/clear; popup page mounts `Palette variant="popup"`. |
| `palette.tsx` Open all | `App.tsx` | WIRED | `#/?q=` hash read once and reset. |
| `ShortcutHint` | `App.tsx` StatusLine and `PaletteFooter` | WIRED | `App.tsx:68`; `palette-footer.tsx`. |

### Data-Flow Trace (Level 4)

| Artifact | Data | Source | Real data | Status |
|----------|------|--------|-----------|--------|
| `Palette` results | `search.response.ids` | `useSearch` (same engine as the full page) -> `useRows` -> Dexie | Yes | FLOWING |
| `Palette` recent saves | `recentIds` | `useRecentIds` (Dexie query, sortDate desc then id desc) | Yes | FLOWING |
| `ShortcutHint` | keys | `browser.commands.getAll()` | Yes | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Host script, messages, shortcut parser, route parser | `pnpm exec vitest run tests/palette-host.test.ts tests/palette-messages.test.ts tests/shortcut.test.ts tests/route.test.ts` | 62 passed | PASS |
| Command routing, popup single-flight, clear-in-finally | `pnpm exec vitest run tests/palette-command.test.ts tests/safe-href.test.ts` | 23 passed | PASS |
| Production build contract | `pnpm verify:build` | assert-build passed (manifest, CSP, no host perms, no test hooks, no channel to host page, 130.3 MB) | PASS |
| Full e2e suite | not run by this verifier (a full run is in progress in the background per the orchestrator) | Summary claims 206 passed, 6 skipped; unconfirmed by me | SKIP |

### Probe Execution

Step 7c: SKIPPED. No `probe-*.sh` is declared by any Phase 6 plan or summary.

### Requirements Coverage

All five IDs are declared in plan frontmatter and map to Phase 6 in REQUIREMENTS.md (checked `[x]`, traceability "Complete"). No ORPHANED requirements: REQUIREMENTS.md maps only QS-01 to QS-05 to Phase 6 and every one appears in at least one plan's `requirements`.

| Requirement | Source Plans | Status | Evidence |
|-------------|--------------|--------|----------|
| QS-01 shortcut opens a focused palette | 06-01, 06-02, 06-05, 06-06, 06-08, 06-10, 06-11 | SATISFIED (real key press human item 1) | Truth 1 |
| QS-02 arrows, Enter, Cmd/Ctrl+Enter, Esc, click outside | 06-02, 06-05, 06-06, 06-08, 06-10, 06-11 | SATISFIED | Truth 2 |
| QS-03 keys never reach the host; consistent on every site | 06-01, 06-02, 06-03, 06-11 | SATISFIED headless (real sites human items 1, 2) | Truth 3 |
| QS-04 popup fallback on chrome://, Web Store, PDFs | 06-04, 06-11 | SATISFIED headless (human item 3) | Truth 4 |
| QS-05 see the shortcut, link to change it | 06-07, 06-09, 06-10, 06-11 | SATISFIED headless (human items 5, 6, 9) | Truth 5 |

### Prohibitions (must_haves.prohibitions)

| Prohibition | Tier | Status |
|-------------|------|--------|
| Palette must not store the typed query (06-02) | test | Verified: query is component state; Esc closes and the next open is a new frame; `palette.spec.ts` asserts an empty field on reopen. |
| Host page unmodified beyond inserting and removing the iframe (06-03) | test | Verified: `palette-hostile.spec.ts` asserts html/body class, style, overflow and scroll unchanged. |
| Typed keys not observable by the host (06-03) | test | Verified: capture-phase listener fixtures record nothing. |
| Fallback must not permanently change toolbar behaviour (06-04) | test | Verified: no `default_popup` (asserted in the build), popup set per tab and cleared in `finally`; unit test and e2e toolbar-click check. |
| Query reaches the full page only through the hash and is cleared (06-05) | test | Verified (`App.tsx` replaceState, `route.test.ts`). |
| Diggit must not change the user's binding (06-07) | judgment | Non-authoritative judge verdict: the code only calls `commands.getAll` and opens a fixed `chrome://extensions/shortcuts` URL; no `commands.update` or equivalent. Flag: unverified-prohibition, human review recommended (low risk). |
| No nagging when unassigned (06-09) | test | Verified: quiet inline text, no toast or banner code path. |
| Sink and baselines contain no real user data (06-10) | judgment | Non-authoritative: fixtures only (synthetic sample libraries). Flag: unverified-prohibition, human review recommended. |
| Overlay/popup baselines and perf attachments contain no real user data (06-11) | judgment | Non-authoritative: specs load the synthetic standard and large sample libraries only. Flag: unverified-prohibition, human review recommended. |

### Anti-Patterns Found

No TBD/FIXME/XXX markers in the phase's implementation files (grep clean). No stubs: `return null` hits were not scanned into render paths that lack other population.

| File | Pattern | Severity | Impact |
|------|---------|----------|--------|
| `src/entrypoints/app/App.tsx` StatusLine + `ShortcutHint` | Unavailable-meaning sentence overflows into Retry (about 57px at 1280px) | Warning | Visible defect in an error state; logged in `deferred-items.md`, needs a UI-SPEC decision (human item 9). Not a must-have failure. |
| `palette.tsx:392-410` (REVIEW WR-01) | `closed` latch is never released if `palette.close` fails; overlay can stick until the shortcut is pressed again (the toggle still closes it) | Warning | Robustness gap on an unlikely path (invalidated context, unreachable worker). Disposition `open`. |
| `public/palette-host.js:40-47` (WR-02) | Picks the last `dialog:modal` in DOM order, not the top-most modal | Warning | Only matters with two nested or reordered host modals; single modal case is tested. |
| `palette.tsx` row click (WR-04) | Shift/Alt-click and context menu use the native anchor, bypassing the validated open path; sample rows may open a blocked page | Warning | Edge interaction, not a goal-defining one. |
| `palette.tsx:523-529` (WR-05) | Failed foreground open silently closes the palette; saved `http://` URL maps to the library page | Warning | Wrong-target/silent failure on edge cases. |
| `.github/workflows/update-snapshots.yml` (WR-03) | Concurrency group lets an unrelated label cancel a snapshot run | Warning | CI tooling only. |
| Missing `*-chromium-linux.png` baselines | Screenshot tests fail on Linux CI until the update-snapshots workflow is run | Warning | Known, documented handoff in 06-11-SUMMARY. |

All 14 review findings are still `open` in `06-REVIEW-DISPOSITION.md`; none is Critical and none contradicts a roadmap success criterion.

### Human Verification Required

See the `human_verification` frontmatter list: 9 items (the 06-11-SUMMARY UAT list). They are headed-Chrome checks and a product decision, not code gaps. The code paths for each exist and have headless coverage.

### Gaps Summary

No gaps. Every roadmap success criterion has a real, wired implementation backed by re-run unit tests, a passing production build contract and substantive e2e specs. The phase is `human_needed` because the key press itself (activeTab granted by a real command gesture), real-site and real-fullscreen behaviour, real chrome://, Web Store and PDF fallbacks, popup zoom, live shortcut changes, non-Mac key caps, Linux baselines, the 50k library and the status-line overflow decision cannot be proven headless. Recommend triaging review warnings WR-01, WR-02 and WR-05 before launch. I did not run the full e2e suite (one is already in progress); its pass count here is the SUMMARY's claim, not my evidence.

---

_Verified: 2026-12-06_
_Verifier: Claude (gsd-verifier)_
