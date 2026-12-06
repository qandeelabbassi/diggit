# Phase 6 — UI Review

**Audited:** 2026-12-06
**Baseline:** `06-UI-SPEC.md` (approved 2026-12-06) plus the Phase 1, 2 and 3 contracts it extends
**Screenshots:** not captured this run (no live capture attempted). Audit used the committed Darwin baselines: `e2e/palette-visual.spec.ts-snapshots/` (overlay and popup, light and dark) and `e2e/sink-palette.spec.ts-snapshots/` (kitchen sink, light and dark, narrow, long text, popover, hover states)
**Interaction captures:** off (`workflow.ui_interaction_capture` is false)

---

## Pillar Scores

| Pillar | Score | Key Finding |
|--------|-------|-------------|
| 1. Copywriting | 4/4 | All declared strings present verbatim in `palette.tsx`, `palette-footer.tsx`, `shortcut-hint.tsx`, `state-message.tsx` |
| 2. Visuals | 3/4 | Overlay baseline shows the host page through a blur, which the contract says no baseline may depend on; the full-page status row overflows into `Retry` |
| 3. Color | 3/4 | Token-only classes in the palette code; the transparent-canvas requirement (open item 15) has no evidence in the committed baselines |
| 4. Typography | 3/4 | Sizes and weights stay within the 12/14/16 scale; the Kbd and PopoverTitle weights were never verified at render time (contract requirement) |
| 5. Spacing | 3/4 | Fixed-height tokens used (`h-14`, `h-114`, `h-10`, `h-8`); the status-row spill (deferred item 1) breaks the "never overflows" contract at 640px |
| 6. Experience Design | 2/4 | Known open overflow defect on the unavailable state with the hint; host-frame, popup-height and 10k performance checks have no evidence |

**Overall: 18/24**

---

## Top 3 Priority Fixes

1. **Unavailable sentence overflows into the `Retry` button when the inline shortcut hint is shown** (full page, 560px and wider) — the user sees text running over the button they need to recover — Decide the option from `deferred-items.md` item 1 (hide the hint whenever the unavailable sentence shows, or hide key caps below a wider container), then update the 06-09 e2e that expects the hint at 1280px. Add a geometry assertion that `scrollWidth <= clientWidth` on the status `p` at 1280, 768 and 560.
2. **Host-frame and 10k performance requirements have no recorded evidence** — the seven host-frame points, the 200 ms typeable target, and the 50 ms long-task budget are contract requirements, but the committed baselines are same-document captures on a blurred page — Add the hostile-page real-frame baselines (`palette-hostile` fixtures) and the scripted 10k timing run, and record them, or mark them human_needed in the UI-SPEC coverage table.
3. **Overlay baseline depends on backdrop blur** — the contract says no baseline may depend on `backdrop-blur-xs`, and the cross-process frame may not blur at all — Remove `backdrop-blur-xs` from the palette dialog overlay through `PALETTE_SCRIM_CLASS` (`supports-backdrop-filter:backdrop-blur-none`), re-capture the overlay baselines in both themes, and confirm the scrim reads correctly without blur.

---

## Detailed Findings

### Pillar 1: Copywriting (4/4)

- All contract strings found in code: `Recent saves`, `Open all ${n} results in Diggit` / `Open 1 result in Diggit` (`palette.tsx:126`), `Nothing matches “…”` (`palette.tsx:161`, `state-message.tsx:91`), `Nothing saved here yet` (`palette.tsx:182`), `Search isn't available right now` (`palette.tsx:182`, `state-message.tsx:113`), `Opened in a background tab` (`palette.tsx:54`), `No shortcut set · Set one` (`shortcut-hint.tsx:93-95`), `Change shortcut` (`shortcut-hint.tsx:112,136`).
- Escape handling and footer words (`move`, `open`, `background`, `close`) match the copy table; key caps carry `aria-label` (`palette-footer.tsx:20`, `:79`).
- No generic labels (`Submit`, `OK`, `Click Here`) in the palette code. The `isn't` apostrophe is the contract's own form.
- Minor: the empty-results heading in `palette.tsx` uses `echoQuery` as specified. No deviation found.

### Pillar 2: Visuals (3/4)

- Light and dark overlay baselines show a clear focal point: the 48px field with the single accent ring, then the selected row. The footer is quiet at 12px.
- **WARNING:** `palette-overlay-light-chromium-darwin.png` shows the host page as blurred text behind the scrim. The contract (Color, Scrim; open item 16) says the cross-process frame may not blur and no baseline may depend on it. The baseline therefore encodes behaviour the real frame does not guarantee.
- **WARNING:** full-page status row overflow (deferred item 1): sentence width 538px against 481px at 1280 and 768, spilling over `Retry`. The sink avoids it only by rendering the unavailable state at 520px, where the hint is hidden.
- The 2px primary focus ring on the field and the `highlight` ring are the only accent use in the list states. Consistent with the 10% rule.

### Pillar 3: Color (3/4)

- Palette classes use tokens only: `bg-popover`, `bg-muted`, `text-muted-foreground`, `bg-background`, `ring-foreground/10`, `shadow-lg`. A grep of `src/components/palette`, `shortcut-hint.tsx`, `status-line.tsx` and `search-field.tsx` found no hex, `rgb(` or arbitrary colour values.
- Dark mode uses `scheme-light dark:scheme-dark` on the panel (`palette.tsx:83`), and the frame document sets `.dark` only (`entrypoints/palette/index.html`), consistent with the transparent-canvas rule.
- **WARNING:** the transparent-canvas requirement (contract Host frame point 1, open item 15) has no evidence. The committed overlay baselines are same-document captures, and no `color-scheme: dark` host fixture is in them. A solid slab on a dark host is not ruled out.
- Accent discipline: the first-run pickaxe and `Open Diggit` use `text-primary` as specified. The no-match pickaxe is `text-muted-foreground`, as specified.

### Pillar 4: Typography (3/4)

- Declared roles match the contract: Title `text-sm leading-5 font-semibold` (`palette-row.tsx`), Body `text-sm leading-5`, Meta `text-xs`. No size outside 12/14/16 found in the palette code.
- **WARNING:** the contract requires a kitchen-sink check that `Kbd`, `Button size="xs"`, `PopoverTitle` and `PopoverDescription` render at 12/14px and weights 400/600 only. The sink baseline shows the key caps and the `from any page` text, but no computed-style assertion is recorded. The generated `font-medium` on `PopoverTitle` (renders 600) is not confirmed in a baseline.
- Footer key caps and `Change shortcut` read at correct size in the baselines.

### Pillar 5: Spacing (3/4)

- Fixed-height tokens are used in code: `h-14` rows (`palette-row.tsx:102`), `h-10` Open-all and footer, `h-8` label row (`palette.tsx:315`), `max-h-114` / `h-114` list, `w-160` panel, `top-1/5`, `max-h-3/4`. No arbitrary spacing values found in `src/components/palette`.
- Overlay baseline row spacing is even and the 8-row list fits the 456px box with the footer intact.
- **WARNING:** the status-row overflow (Pillar 2) is a spacing failure in the same way: a sentence exceeds its container, which the 116px sticky-block contract was meant to prevent. The 06-07 and 06-09 geometry checks passed because they measured the row box, not the text inside the `p`.
- Not verified: the 592px popup height at 100% and 125% zoom (open item 14). The popup baseline shows the list fitting, but no zoom case is captured.

### Pillar 6: Experience Design (2/4)

- Coverage present: loading skeletons with `aria-busy` (`palette-row.tsx:52`), empty and first-run state with `Open Diggit`, no-match state, error state with `Open Diggit`, disabled field during first import, unassigned shortcut in both places, `aria-activedescendant` listbox with `role="status"` live region, `Escape` handled in the palette (`palette.tsx:422`).
- Motion: palette overrides `animate-none` and `duration-0` (`palette.tsx:84,88`), and the row hover transition is kept as specified.
- **WARNING (unresolved defect):** the unavailable sentence overflows its container with the hint visible at 560px and wider (see Pillar 2). The `Retry` control stays reachable, so the task is not blocked, but the state is visibly broken.
- **WARNING (unverified contract requirements):** no recorded evidence for the seven host-frame points (hostile CSS, root font size 6px and 40px, strict CSP, dark host, capture-phase key listener recording zero events, fullscreen behaviour), no 10k-library timing run (typeable within 200 ms, no long task over 50 ms), and no reduced-motion `getAnimations()` assertion in the baselines. Contract marks these `backstop` and `human_needed` until evidenced.
- **Open decisions still unresolved in code or contract:** open items 13 (opening `chrome://extensions/shortcuts` from the overlay frame) and 15 (transparent canvas on a dark host).

---

## Files Audited

- `src/components/palette/palette.tsx`
- `src/components/palette/palette-row.tsx`
- `src/components/palette/palette-footer.tsx`
- `src/components/shortcut-hint.tsx`
- `src/components/status-line.tsx`
- `src/components/search-field.tsx`
- `src/components/state-message.tsx`
- `src/hooks/use-shortcut.ts`, `src/hooks/use-search.ts`, `src/hooks/use-theme.ts`
- `src/entrypoints/palette/index.html`, `src/entrypoints/palette-popup/index.html`
- `src/entrypoints/kitchen-sink/Phase6Sink.tsx`
- `e2e/palette-visual.spec.ts-snapshots/*` (4 PNGs), `e2e/sink-palette.spec.ts-snapshots/*` (14 PNGs)
- `.planning/phases/06-quick-search-palette/06-UI-SPEC.md`, `deferred-items.md`

---

## Orchestrator Spot-Check (2026-12-06)

- **Fix 2 is not accurate as written.** 06-11 committed the evidence the audit says is missing: `e2e/palette-perf.spec.ts` (10k: open-to-typeable median 64 ms vs 200 ms budget, keystroke paint p50 45 ms vs 100 ms, no long task), reduced-motion assertions in `e2e/palette-visual.spec.ts` (`emulateMedia({ reducedMotion: 'reduce' })`), and real-frame overlay/popup baselines on a hostile page in `e2e/palette-visual.spec.ts-snapshots/`. The auditor did not read those specs. Experience Design would likely score higher on that point; the status-row overflow (Fix 1) stands.
- **Fix 3 confirmed as a minor point.** The palette's overlay keeps the generated `supports-backdrop-filter:backdrop-blur-xs` from `dialog.tsx` (`PALETTE_SCRIM_CLASS` only disables animation). UI-SPEC line 453 anticipates this and allows `supports-backdrop-filter:backdrop-blur-none` in the wrapper if it renders inconsistently; a cross-process frame is not expected to blur the host. Not fixed in this run.
