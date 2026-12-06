# Phase 6 deferred items

Found during 06-10 (kitchen sink). Out of the plan's scope: logged, not fixed. Decision owner: the 06-11 plan or the orchestrator.

## 1. The unavailable sentence overflows into Retry when the inline shortcut hint sits beside it (full page)

- **Where:** `StatusLine` (`trailing` slot) with `ShortcutHint variant="inline"`, as `App.tsx` builds it. `hideWhenNarrow` hides the whole hint only below the container's 560px `narrow` width.
- **Measured** (real app, meaning search failed with `load`, viewport widths 1280 down to 560): the status `p` has `scrollWidth` 538 against `clientWidth` 481 at 1280 and 768, and 273 at 560. The semantic sentence never truncates, so it spills about 57px over the `Retry` button at 1280 and more as the row narrows. The row needs about 777px for sentence, Retry and the full hint; the widest row the page offers is 720px.
- **Why the 06-07 and 06-09 geometry checks did not catch it:** they assert the hint, `Retry` and the info icon stay inside the row's box, which they do; the overflowing text is inside the `p`.
- **06-10 handling:** the sink renders the unavailable state at 520px only (the UI-SPEC list), where the hint is hidden, and does not put the broken 640px combination in a baseline.
- **Options:** hide the hint whenever the unavailable sentence shows (then update the 06-09 e2e that expects it back at 1280px), or show key caps only above a wider container and hide below it. Either changes UI-SPEC "Shortcut hint on the full page", so it needs a decision.

## 2. Four `e2e/palette-hostile.spec.ts` cases failed on an empty profile (first-run state)

Recorded by 06-09 and fixed in `749bc79` (the specs load a library first). Listed here only because the 06-09 summary points at this file.
