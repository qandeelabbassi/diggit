---
phase: 02-reddit-sync-end-to-end
reviewed: 2026-11-01T00:00:00Z
depth: standard
files_reviewed: 2
files_reviewed_list:
  - src/components/disconnect-dialog.tsx
  - e2e/sink.spec.ts
findings:
  critical: 0
  warning: 3
  info: 3
  total: 6
status: issues_found
---

# Phase 2: Code Review Report (incremental, plan 02-14 / G-02-10)

**Reviewed:** 2026-11-01T00:00:00Z
**Depth:** standard
**Files Reviewed:** 2
**Status:** issues_found

## Summary

Scope: the diff since ee48973 (disconnect dialog widening, footer wrap, solid destructive confirm, geometry test, two baselines).

Verified directly (ran the project's `cn` 0.5.1 against the real generated class strings):
- `cn(<AlertDialogContent base>, 'data-[size=default]:sm:max-w-lg')` drops `data-[size=default]:sm:max-w-sm` and keeps the `max-w-xs` entries, so the width override works.
- `cn(<destructive variant>, DESTRUCTIVE_CONFIRM)` removes `bg-destructive/10`, `text-destructive`, `hover:bg-destructive/20`, `dark:bg-destructive/20` and `dark:hover:bg-destructive/30`. The `dark:bg-destructive` and `dark:hover:bg-destructive/90` entries are required, not redundant. The focus-visible border and ring classes are intentionally kept.
- `sm:flex-wrap` coexists with `sm:flex-row sm:justify-end` (separate merge groups).
- Dark contrast is fine (`#0a0a0a` on `#ff6467`). Light rest state is `#fff` on `#dc2626` (about 4.8:1).
- ESLint reports nothing on both files. No arbitrary values were introduced and styling is token-only.
- The geometry test is not vacuous at 1280 and 640: the old `max-w-sm` (352 px content) cannot fit about 450 px of buttons in one row, so the right-edge and one-row assertions would have failed on the old code.

No blockers. The findings below are contrast on hover, test brittleness, and a formatting typo.

## Warnings

### WR-01: Hover state of the solid destructive confirm drops below the 4.5:1 floor the change exists to meet

**File:** `src/components/disconnect-dialog.tsx:23-24`
**Issue:** The comment justifies the restyle by AA contrast (4.8:1 at rest), but `hover:bg-destructive/90` blends `#dc2626` with the footer background (`bg-muted/50` over `#fff`, roughly `#fafafa`) to about `#df3b3b`. White text on that is about 4.4:1, back under 4.5:1 in light mode exactly while the pointer is on the button. Axe does not exercise hover, so the test suite cannot catch it. The comment's contrast claim therefore only holds for the resting state. At rest 4.8:1 is already thin, and the 90% alpha makes the button lighter, the wrong direction for white text.
**Fix:** Do not lighten the fill on hover. Keep the colour and signal hover another way (token-only), for example:
```ts
const DESTRUCTIVE_CONFIRM =
  'bg-destructive text-primary-foreground hover:bg-destructive dark:bg-destructive dark:hover:bg-destructive hover:ring-3 hover:ring-destructive/30';
```
Alternatively document that the AA claim covers the rest state only, and add a hover contrast assertion.

### WR-02: The one-row assertion at 640 px has only about 30 px of slack and contradicts the "wrap" fallback it also ships

**File:** `e2e/sink.spec.ts:57-62` (and the loop call sites at 283 and 287); `src/components/disconnect-dialog.tsx:112`
**Issue:** From the committed baseline, the two buttons occupy about 448 px of a 480 px content row (about 7% slack) in the darwin font rendering. The footer deliberately gets `sm:flex-wrap` so a wider font produces two rows instead of overflow. The test then asserts `oneRow` for every width >= 640 with the destructive label. On a CI image with different font metrics (or any font fallback), the product behaves as designed (wraps, nothing overflows) but the test fails on "footer buttons share a row". The spec therefore couples a layout-fallback behaviour to a font-metrics-dependent hard assertion. Existing baselines are also darwin-only, whereas CLAUDE.md prescribes a fixed Linux container for baselines.
**Fix:** Either keep `oneRow` only for the 1280 case, which is the case the design targets, or accept either layout when wrapped as long as containment holds. If the one-row invariant is a requirement, pin the font and run on the baseline OS. Alternatively give the footer more room (for example `max-w-xl`) so the margin is not marginal.

### WR-03: Geometry test does not wait for animations to settle, unlike its sibling test

**File:** `e2e/sink.spec.ts:269-293`
**Issue:** The existing dialog test asserts `expect(await animations()).toBe(0)` after `settle()` before measuring. The new test measures `boundingBox()` after only a two-rAF `settle()` (about 33 ms) while the popup uses `duration-100` zoom-in-95. `openSink` sets `reducedMotion: 'reduce'`, which probably makes this benign today. But the 0.5 px tolerance is applied to boxes read from a possibly mid-transform element (scale 0.95 to 1). Children scale uniformly so containment usually holds, but the guarantee is accidental. It also makes the screenshot `toHaveScreenshot` the only thing that stabilises the frame.
**Fix:** After each `settle()` add `await page.waitForFunction(() => document.getAnimations().length === 0);` (or reuse the `animations()` helper used by the neighbouring test) before `expectInsideDialog`.

## Info

### IN-01: Formatting typo `plural =new`

**File:** `src/components/disconnect-dialog.tsx:26`
**Issue:** `const plural =new Intl.PluralRules('en');` is a missing-space slip introduced in this diff. ESLint does not flag it, and Prettier is not installed (`pnpm exec prettier` not found), so nothing in the gate catches it.
**Fix:** `const plural = new Intl.PluralRules('en');`

### IN-02: Visual order differs between stacked and wrapped footer layouts

**File:** `src/components/disconnect-dialog.tsx:112`
**Issue:** Below `sm` the footer is `flex-col-reverse` (confirm on top, `Keep Reddit connected` at the bottom). From `sm` up with `flex-wrap` and `flex-row`, a wrap puts `Keep Reddit connected` on the first row and the destructive confirm on the second, which is the opposite stacking. The safe action keeping its position in the first row is arguably fine, but it is an inconsistency, and the geometry test never exercises the wrapped state to confirm it looks acceptable (nothing covers a wrap in the 640+ range).
**Fix:** Acceptable as is. Optionally add `sm:flex-wrap-reverse`-style handling or a short note in the doc comment that wrapped order is intentional.

### IN-03: Redundant viewport set and uncovered widths in the new test

**File:** `e2e/sink.spec.ts:271-278`
**Issue:** `setViewportSize({ width: 1280 })` is called before `openSink` and again in the first loop iteration. The widths covered (1280, 640, 520) skip the real narrow popup/sheet widths (about 360 px and below), where `max-w-xs` (320 px) with `whitespace-nowrap shrink-0` buttons has about 288 px of content for a roughly 260 px destructive label. That is also marginal. The `count: 0` variant (no checkbox, short height) is not covered.
**Fix:** Drop the first `setViewportSize`; add 360 (and optionally 320) to the width list with `oneRow: false`.

---

_Reviewed: 2026-11-01T00:00:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
