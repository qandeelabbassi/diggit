# Phase 4 deferred items

Out-of-scope discoveries logged by plan executors. Not fixed in the plan that found them.

## Found in 04-12

1. **`e2e/semantic.spec.ts` "swap: the merged list replaces the keyword list silently and the selection follows its item" fails.** The query `pricing agencies` returns no keyword rows (`rows.count()` is 0 at line 294) on the standard sample library, so the case never reaches its swap assertions. It fails the same way when run alone, and nothing 04-12 touches (a kitchen-sink view, a sink spec, a fake YouTube helper, one text-align class in the LinkedIn notice) takes part in search. It is a Phase 3 search-quality interaction (the `03-10` "tighter keyword typo tolerance" and "floor 0.50" changes landed after the case was written), so the case's query or its expectation needs revisiting there. All other e2e cases pass (152 passed, 5 skipped).
2. **Hovered default `Button` is 4.25:1 in light mode.** `bg-primary/80` under white text measures 4.25:1 (`#ffffff` on `#716ae9`) when the pointer is over a primary button, under the 4.5:1 AA floor. At rest it passes. It affects every default-variant button (for example the confirm of the Reddit, X and LinkedIn disconnect dialogs while unticked), not anything Phase 4 added. The sink's dialog axe passes park the pointer in a corner, as the tooltip cases already do. A fix belongs in the shared `button.tsx` hover token (a hover that keeps 4.5:1), which is a Phase 1 design-system change.
