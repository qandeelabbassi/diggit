---
status: diagnosed
trigger: "UAT G-6-7: With System theme and Chrome/OS dark, on-page palette overlay renders light (popup fallback renders dark)"
created: 2026-12-06T17:00:00Z
updated: 2026-12-06T17:55:00Z
---

## Current Focus

hypothesis: CONFIRMED. The injected iframe element carries `color-scheme: light !important` (public/palette-host.js HOST_FRAME_STYLE). Chromium derives an embedded document's `prefers-color-scheme` from its owner element's color-scheme, so inside palette.html `matchMedia('(prefers-color-scheme: dark)')` is always false; theme-init-palette.js resolves 'system' with that query, so System always resolves to light in the overlay. The popup is a top-level document, so its query sees the real browser preference and renders dark.
test: done (see Evidence, probe runs in scratchpad)
expecting: n/a
next_action: return ROOT CAUSE FOUND to orchestrator (goal: find_root_cause_only)
bug_class: Bohrbug (deterministic)
known_pattern_candidate: none (no knowledge base exists)

reasoning_checkpoint:
  hypothesis: "The overlay renders light under System + dark because the owner iframe's forced `color-scheme: light` makes the frame's prefers-color-scheme report light, and theme-init-palette.js resolves System from that frame-local query."
  confirming_evidence:
    - "Real browser dark (--force-dark-mode or --blink-settings=preferredColorScheme=0, no Playwright emulation): app, top-level palette.html and palette-popup.html all report mm=true and render dark; the overlay frame reports mm=false, no .dark, panel rgb(255,255,255) on light, color-scheme:dark and plain hosts."
    - "Controlled single-variable flip on the unmodified build: setting ONLY the owner iframe's color-scheme from light to dark while open flips the frame's matchMedia false->true and fires one change event."
    - "Patched clones: owner `normal`, `dark`, or `light dark` all give frame mm=true under real dark; only the shipped `light` gives false."
  falsification_test: "If the frame reported mm=true under a real dark preference with the owner at color-scheme:light, or stayed false after the owner flip, the hypothesis would be wrong. Neither happened."
  fix_rationale: "Either stop pinning the owner to a single light scheme (owner `light dark` + frame root `light dark`, so the used schemes match and the canvas stays transparent) or resolve System from a source that is not the frame's own media query (host isolated-world matchMedia passed in). Both address the resolution input, not the symptom."
  blind_spots: "Real macOS/Chrome appearance toggle while the overlay is open was not exercised (simulated by owner flip and host-only CDP emulation). --force-dark-mode behaviour on the Linux CI image not verified. Chrome's own Settings > Appearance > Mode was not toggled; the popup being dark in UAT shows the browser exposes dark to top-level extension pages."
  candidate_causes:
    - "code: palette-host.js pins owner color-scheme to light (CONFIRMED contributor)"
    - "code: theme-init-palette.js resolves System via the frame-local prefers-color-scheme (CONFIRMED contributor)"
    - "data: persisted theme not 'system' / frame localStorage partitioned (ELIMINATED)"
    - "environment: browser not exposing dark to web content (ELIMINATED, popup dark at the same time)"
    - "config: Tailwind dark variant not applying in frame (ELIMINATED, explicit dark renders dark)"
  and_gate: "yes: the light render needs BOTH the forced light owner scheme AND System being resolved from the frame's own media query; removing either one fixes the first paint. A third, independent gap (no live listener in either palette surface) affects only switches while open."

## Symptoms

expected: Overlay palette panel is dark when Diggit's theme is System and the browser/OS prefers dark.
actual: User reported "my chrome is in dark mode already but palette shows white". Popup fallback (palette-popup.html) rendered DARK on chrome://extensions at the same time; overlay (palette.html in iframe from public/palette-host.js) rendered LIGHT.
errors: None reported
reproduction: Test 7 in .planning/phases/06-quick-search-palette/06-UAT.md
started: Discovered during UAT

## Eliminated

- hypothesis: Chrome is not exposing a dark preference to web content (environment)
  evidence: UAT popup (palette-popup.html) rendered dark at the same time; in the probe, top-level extension pages and host pages report prefers-color-scheme dark under a real dark preference.
  timestamp: 2026-12-06T17:50:00Z

- hypothesis: Persisted theme is not 'system', or the frame reads a different (partitioned) localStorage (data)
  evidence: popup reads the same diggit-theme mirror and rendered dark, so the theme is system or dark; explicit 'dark' renders dark in the overlay (probe base-realdark-explicitdark, e2e palette-overlay-dark baseline); the frame's localStorage saw the mirror change to 'dark' when chrome.storage was set from app.html (unpartitioned).
  timestamp: 2026-12-06T17:50:00Z

- hypothesis: Tailwind `dark:` variant or tokens do not apply inside the frame (config)
  evidence: whenever html has .dark in the frame, panel bg is rgb(23,23,23) and the panel pixel is [30,30,30].
  timestamp: 2026-12-06T17:50:00Z

## Evidence

- timestamp: 2026-12-06T17:05:00Z
  checked: public/palette-host.js HOST_FRAME_STYLE
  found: iframe element style is `all:initial !important; ... color-scheme:light !important; background:transparent !important`.
  implication: the embedding element's used color-scheme is always light, whatever the OS/browser prefers.

- timestamp: 2026-12-06T17:05:00Z
  checked: public/theme-init-palette.js vs public/theme-init.js; src/entrypoints/palette/index.html vs palette-popup/index.html
  found: both resolve 'system' via `matchMedia('(prefers-color-scheme: dark)').matches`. Overlay (palette.html) loads theme-init-palette.js (no root color-scheme); popup (palette-popup.html, top-level window) loads theme-init.js. Neither palette entry mounts useTheme (only theme-control.tsx calls it), so the palette has no live matchMedia 'change' listener and no themeItem.watch: the theme is resolved exactly once, before first paint.
  implication: the only difference between overlay and popup theme resolution is the document context (iframe under a color-scheme:light owner vs top-level window). Live OS/theme switches cannot update either palette surface while open.

- timestamp: 2026-12-06T17:05:00Z
  checked: e2e/palette-visual.spec.ts setTheme/withLibrary, e2e/palette-hostile.spec.ts
  found: setTheme accepts only 'light' | 'dark' and writes an explicit theme; no spec uses theme 'system' with emulated/forced dark for the overlay frame. The fixture launches with Playwright's default colorScheme ('light').
  implication: no existing gate covers System + dark for the overlay, which explains why the bug passed CI/verification.

- timestamp: 2026-12-06T17:05:00Z
  checked: .output/chrome-mv3-e2e freshness
  found: built 19:50; no src/public/e2e commits since 19:45; built palette-host.js and theme-init-palette.js are byte-identical to public/.
  implication: the existing e2e build is valid for reproduction; no rebuild needed.

- timestamp: 2026-12-06T17:20:00Z
  checked: scratchpad probe (/private/tmp/claude-501/s/111789095216/scratchpad/probe.mjs) against an unmodified clone of .output/chrome-mv3-e2e, theme=system, headless Chromium (channel chromium), Playwright 1.64.1
  found: |
    REAL dark (launch arg --force-dark-mode, colorScheme:null, no emulation): app.html mm=true/.dark; top-level palette.html mm=true/.dark; palette-popup.html mm=true/.dark/root scheme dark;
    overlay frame on /light, /dark (color-scheme:dark host) and /plain hosts: host page mm=true, iframe element computed color-scheme 'light', frame mm=FALSE, html.dark=FALSE, panel bg rgb(255,255,255), panel pixel [247,247,247].
    EMULATED dark (Playwright colorScheme:'dark'): overlay frame mm=TRUE, html.dark=true, panel rgb(23,23,23): the CDP media override reaches the OOPIF and outranks the owner element's color-scheme, so emulation does NOT reproduce the bug.
    Live flip of emulation while open: frame mm flips (true->false / false->true) but html.dark never changes.
    Scrim (pixel 40,700) unaffected in all runs: /dark host 200,60,60 -> 180,54,54 (10% dim, no slab).
  implication: Bug reproduced exactly as reported (popup dark, overlay light) with a real browser-level dark preference. The frame's prefers-color-scheme does not see the OS/browser preference; it sees light. The palette also has no live listener. Emulation-based tests would give a false pass.

- timestamp: 2026-12-06T17:40:00Z
  checked: owner-flip on the unmodified build under real dark (only the iframe element's inline color-scheme changed light -> dark while open)
  found: frame matchMedia false -> true, 1 change event; html.dark stays false; canvas turns into a slab (scrim 230,230,230) because the frame root is `normal`.
  implication: the owner element's color-scheme is the input that the frame's prefers-color-scheme follows. Confirms the mechanism, and shows the palette has no live listener.

- timestamp: 2026-12-06T17:45:00Z
  checked: patched scratchpad clones of the build (palette-host.js / theme-init-palette.js only), real light via --blink-settings=preferredColorScheme=1, real dark via --force-dark-mode or preferredColorScheme=0
  found: |
    owner none (normal): frame mm follows browser, but slab on the color-scheme:dark host (200,60,60 -> 230,230,230).
    owner dark: frame mm true, slab on every host.
    owner `light dark`, root normal (F1a): correct under real light; slab on every host under real dark.
    owner `light dark` + frame root `light dark` (F1b): System -> light under real light and dark under real dark; explicit dark under real light -> dark; explicit light under real dark -> light; scrim exactly 10% dim on light, dark-scheme and plain hosts in all cases (200,60,60 -> 180,54,54).
    owner light + host passes its own matchMedia result in the frame URL hash (F2): correct first paint in both modes, canvas transparent, but the frame's own media query stays light, so no live OS following is possible.
    F1b live: a host-only preference change (raw CDP on the page target) reaches the frame via the owner (1 change event), canvas stays transparent, but html.dark does not change (no listener).
  implication: F1b is a working fix shape that keeps the transparency contract; it must be paired with a live listener to follow OS switches while open.

- timestamp: 2026-12-06T17:48:00Z
  checked: theme change in chrome.storage while the overlay is open (base build)
  found: frame localStorage mirror becomes 'dark' but html.dark stays false.
  implication: the palette has no themeItem.watch either; theme switches while open are not applied (popup likewise, by code reading).

## Resolution

root_cause: "public/palette-host.js pins the iframe element to `color-scheme: light !important`; Chromium makes an embedded document's prefers-color-scheme follow its owner element's color-scheme, so inside palette.html the media query is always light; AND public/theme-init-palette.js resolves theme 'system' from that frame-local media query, so System always resolves to light in the overlay (the popup is top-level and sees the real preference). Contributing: the palette mounts no live matchMedia/themeItem listener, and Playwright colorScheme emulation overrides the frame's media directly, so emulation-based tests cannot catch this."
fix:
verification:
files_changed: []
