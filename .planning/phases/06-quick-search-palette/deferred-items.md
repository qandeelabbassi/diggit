# Phase 6 deferred items

## From 06-09 (out of scope, found while running e2e/palette-hostile.spec.ts)

Four cases in `e2e/palette-hostile.spec.ts` fail on the empty profile they use, which since 06-08 opens on the first-run state:

- `the palette draws above a fullscreen div|video ...` (T-06-08): the centre pixel of the panel reads 242, the test wants at least 245 (the first-run message sits in the middle of the panel).
- `with html font-size: 6px|40px and an aggressive reset ...` (T-06-08): `#search-input` is disabled in first run, so `toBeFocused()` can never pass.

Neither touches the shortcut hint (the footer is at the bottom, away from the centre pixel). Fix by loading a library first in those specs (or asserting the first-run button's focus). 06-11 owns the hostile-page baselines and is the natural place.
