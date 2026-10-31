---
phase: 01-searchable-sample-library
plan: 01
subsystem: infra
tags: [wxt, vite, react, tailwind4, shadcn, base-ui, eslint, vitest, set-04]

requires: []
provides:
  - "Exact-pinned WXT 0.21.5 / React 19.3.1 / TypeScript 6.0.3 scaffold that builds a loadable .output/chrome-mv3"
  - "shadcn (base-nova, Base UI) with 17 generated ui primitives and the UI-SPEC token block in src/assets/style.css"
  - "SET-04 lint gate (eslint-plugin-better-tailwindcss) with a Vitest ESLint-API proof test"
  - "pnpm check gate (lint + typecheck + vitest)"
affects: [01-02, 01-03, 01-04, 01-05, 01-06]

plan_head_before: 125b1f4bc52792dfba8c029f9deaae40267ce908
plan_head_after: 1370d7d45f5cd62bbf325a87454006ca7a458a2d

actuals:
  tokens: 30174
  tasks: 3
  # MEASURED: git rev-list --count 125b1f4..1370d7d = 4. Three are plan commits (42f6a73, 70028dc, 1370d7d);
  # the fourth is the orchestrator's config-only commit 114e626 (allow_default_branch_commits) made mid-plan.
  commits: 4

tech-stack:
  added: [wxt 0.21.5, "@wxt-dev/module-react 1.2.2", react 19.3.1, dexie 4.4.6, dexie-react-hooks 4.4.0, minisearch 7.2.0, "@webext-core/messaging 4.0.0", "@tanstack/react-virtual 3.14.24", "@fontsource-variable/inter 5.3.0", lucide-react 1.66.0, "@base-ui/react 1.9.0", cn 0.5.1, class-variance-authority 0.7.1, tw-animate-css 1.4.0, shadcn 4.22.1, typescript 6.0.3, tailwindcss 4.3.3, eslint 10.13.0, vitest 5.0.5, "@playwright/test 1.64.1"]
  patterns:
    - "Tokens only: all colour/radius/weight/animation values live in src/assets/style.css (@theme, @utility); TSX uses scale classes"
    - "Arbitrary-value and space-* bans apply to app code only; components/ui keeps palette, black/white and weight bans"
    - "Lint proof fixtures are strings inside tests/lint-rule.test.ts so pnpm lint stays green"

key-files:
  created:
    - package.json
    - pnpm-lock.yaml
    - .nvmrc
    - .gitignore
    - tsconfig.json
    - wxt.config.ts
    - components.json
    - eslint.config.js
    - vitest.config.ts
    - src/assets/style.css
    - src/lib/utils.ts
    - src/entrypoints/app/index.html
    - src/entrypoints/app/main.tsx
    - src/entrypoints/app/App.tsx
    - tests/lint-rule.test.ts
  modified:
    - .planning/phases/01-searchable-sample-library/01-UI-SPEC.md

key-decisions:
  - "Pinned the shadcn runtime package to exactly 4.22.1 (same version as the approved CLI); init had added it as ^4.23.0 because style.css imports shadcn/tailwind.css"
  - "Body font-family and font-size are restated in an unlayered rule in style.css because Chrome injects an unlayered `body { font-family: system-ui; font-size: 75% }` into extension pages that beats anything in @layer base"
  - "Class order is not enforced by a lint rule in this plan (the plan lists only conflicting/unknown/restricted); no Prettier Tailwind plugin is installed"
  - "src/components/ui/toggle-group.tsx exempted from the style-prop ban: the generated file passes its --gap custom property through style"

patterns-established:
  - "TDD gate for config-like work: RED commit carries the test plus a baseline eslint config so the target test fails on its assertion, not on a missing config"
  - "Verify extension-page styling with Playwright + CDP matched styles, not just the built CSS"

requirements-completed: [SET-04]

coverage:
  - id: D1
    description: "pnpm build produces a loadable .output/chrome-mv3 whose app.html renders a shadcn Button styled by the UI-SPEC tokens and bundled Inter font"
    requirement: SET-04
    verification:
      - kind: command
        ref: "pnpm build && test -f .output/chrome-mv3/app.html && pnpm typecheck"
        status: pass
    human_judgment: false
  - id: D2
    description: "Off-system styling (arbitrary value, raw palette, weight, style prop, colour literal) fails lint in app code; arbitrary values are allowed only inside components/ui"
    requirement: SET-04
    verification:
      - kind: unit
        ref: "tests/lint-rule.test.ts#flags off-system styling in app code"
        status: pass
      - kind: unit
        ref: "tests/lint-rule.test.ts#allows arbitrary values inside shadcn-owned components/ui but still bans raw palette colours"
        status: pass
    human_judgment: false
  - id: D3
    description: "A compliant component, and a component with no className, produce zero lint messages"
    requirement: SET-04
    verification:
      - kind: unit
        ref: "tests/lint-rule.test.ts#passes a compliant component using only tokens, scale values and variants"
        status: pass
      - kind: unit
        ref: "tests/lint-rule.test.ts#passes a component with no className at all (rules never require classes)"
        status: pass
    human_judgment: false
  - id: D4
    description: "pnpm check (lint + typecheck + unit tests) exits 0 on the repo"
    requirement: SET-04
    verification:
      - kind: command
        ref: "pnpm check"
        status: pass
    human_judgment: false
  - id: D5
    description: "The built manifest requests only unlimitedStorage: no host permissions, content scripts or externally_connectable"
    verification:
      - kind: command
        ref: "node check of .output/chrome-mv3/manifest.json (Task 2 acceptance criterion)"
        status: pass
    human_judgment: false

duration: 10min
completed: 2026-11-01
status: complete
---

# Phase 1 Plan 01: Toolchain, Tokens and SET-04 Lint Gate Summary

**Exact-pinned WXT/React/Tailwind 4 scaffold with 17 shadcn (Base UI) primitives, the UI-SPEC token system and Inter Variable, and an ESLint gate that fails off-system styling, proven by a Vitest ESLint-API test and a green `pnpm check`.**

## Performance

- **Duration:** about 10 min of active execution (excludes the wait on the protected-branch checkpoint)
- **Started:** 2026-10-31T19:22:21Z
- **Completed:** 2026-10-31T19:32Z
- **Tasks:** 3 (Task 1 was the user-approved package legitimacy gate, no commit)
- **Files modified:** 34 changed since the plan base, counting 17 generated ui files and the lockfile

## Accomplishments

- Installed the approved stack with exact pins only (typescript 6.0.3, wxt 0.21.5), `postinstall: wxt prepare`, `.nvmrc` 24. `pnpm build` yields a loadable `.output/chrome-mv3` (manifest has `permissions: ["unlimitedStorage"]` and nothing else) with exactly one bundled font file.
- Ran `shadcn@4.22.1 init -b base -p nova` safely (temporary `vite.config.ts` stub, own tsconfig `paths`); nothing was written outside the repo (parent directory listing unchanged). Added 17 ui primitives. `shadcn info` reports 17 and the filesystem has 17.
- Applied the UI-SPEC token block verbatim, `--highlight` and `--scrim*` tokens, edited radii to 4/6/8px, `--font-weight-medium: 600`, `--container-narrow`, pickaxe animation tokens and `@utility` entries, and a reduced-motion block.
- Verified in a real Chrome 156 extension page (Playwright, outside the repo): the Button computes to `rgb(79, 70, 229)` on white text at 14px / 600, radii resolve to 4/6/8px, and Inter Variable reports `loaded`.
- SET-04 lint gate: `no-restricted-classes` (palette, black/white, weights, arbitrary values and `space-x/y` in app code only), `no-conflicting-classes`, `no-unknown-classes`, plus `no-restricted-syntax` for the `style` prop and colour literals.

## Task Commits

1. **Task 1: Package legitimacy gate** - no commit (review-only; user approved)
2. **Task 2: Toolchain tracer** - `42f6a73` (feat)
3. **Task 3: Token system and SET-04 lint gate** (TDD)
   - RED `70028dc` (test): failing lint-rule test plus baseline eslint config
   - GREEN `1370d7d` (feat): tokens, SET-04 rules, UI-SPEC provenance
   - REFACTOR: none needed

**Plan metadata:** committed with this SUMMARY (docs: complete plan)

## TDD Notes (Task 3)

- **RED:** `tests/lint-rule.test.ts`, target "flags off-system styling in app code". Ran with the TAP reporter: exit 1, 2 of 4 tests failed (the target and the components/ui test) on `expected 0 to be greater than or equal to 5` and `... to 1`; the compliant and no-className tests passed against the baseline config, as expected. `gsd_run check tdd-red-evidence` returned `RED_EVIDENCE_OK` (`target_test_failed`). Semantic assessment: the target ran and failed on the planned assertion because the SET-04 rules were not yet configured, not because of a load, import or fixture fault.
- **GREEN:** all 4 tests pass; `pnpm check` exits 0.
- The RED commit carried a baseline `eslint.config.js` (js + typescript-eslint recommended, ignores only) so the ESLint API could load a config; without it the failure would have been a missing-config fault, which is INVALID_RED.

## Files Created/Modified

- `package.json`, `pnpm-lock.yaml`, `.nvmrc`, `.gitignore` - pinned manifest, scripts (`check`, `e2e`, ...), ignores
- `tsconfig.json` - extends `.wxt/tsconfig.json`, own `@/*` paths, `jsx: react-jsx`
- `wxt.config.ts` - srcDir `src`, React module, Tailwind vite plugin, manifest (`unlimitedStorage` only)
- `components.json`, `src/lib/utils.ts` - written by the shadcn CLI
- `src/components/ui/` (17 files, CLI output): alert, badge, button, card, dropdown-menu, empty, input-group, input, kbd, label, skeleton, switch, textarea, toast, toggle-group, toggle, tooltip. `textarea` is an extra pulled in by `input-group`.
- `src/assets/style.css` - tokens, `@theme inline`, `@utility` entries, Inter `@font-face`, reduced motion
- `src/entrypoints/app/{index.html,main.tsx,App.tsx}` - app page with wordmark and Button
- `eslint.config.js`, `vitest.config.ts`, `tests/lint-rule.test.ts` - lint gate, test harness, proof test
- `01-UI-SPEC.md` - Component Inventory provenance (17 components, shadcn@4.22.1, 2026-11-01), `shadcn_initialized: true`, Open Item 15 marked resolved

## Decisions Made

- Pinned `shadcn` (runtime package) to 4.22.1, matching the approved CLI. User/orchestrator accepted this.
- Unlayered `body` font/size rule in `style.css` (see Deviation 2).
- `toggle-group.tsx` is the only generated ui file that trips the `style` prop ban; it is exempted in `eslint.config.js` with a comment and was not edited.
- Class ordering lint is not enabled (not in the plan's rule list). Revisit if class-order drift becomes a problem; the plugin's `enforce-consistent-class-order` would need the generated ui files handled first.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] tsconfig needed `jsx`**
- **Found during:** Task 2
- **Issue:** `pnpm typecheck` failed with TS17004 on every `.tsx` file because neither `.wxt/tsconfig.json` nor the plan's tsconfig sets `jsx`.
- **Fix:** Added `"jsx": "react-jsx"` to `tsconfig.json`.
- **Files modified:** tsconfig.json
- **Verification:** `pnpm typecheck` exits 0
- **Committed in:** 42f6a73

**2. [Rule 1 - Bug] Inter font never applied on extension pages**
- **Found during:** Task 3 (browser check of the tracer's "bundled Inter font" claim)
- **Issue:** The build contained Inter and `html` computed to it, but `body` computed to `system-ui, sans-serif` at 75% size. CDP showed Chrome injects an unlayered `body { font-family: system-ui, sans-serif; font-size: 75% }` into extension pages, which beats rules inside `@layer base`. Font reported `unloaded`.
- **Fix:** Restated `font-family: var(--font-sans); font-size: 1rem` on `body` in an unlayered rule in `style.css`.
- **Files modified:** src/assets/style.css
- **Verification:** Playwright on the built extension: body/button computed font is Inter Variable, `document.fonts` reports `loaded`.
- **Committed in:** 1370d7d
- **Note for later plans:** any base-layer typography rule can lose to this injected rule on extension pages.

**3. [Rule 3 - Blocking] shadcn runtime dependency, extra generated file, lint scope**
- **Found during:** Task 2 and Task 3
- **Issue:** (a) `shadcn init` added the runtime package `shadcn` as `^4.23.0` (needed for `shadcn/tailwind.css`); it was not in the approved list. (b) `input-group` pulled in `textarea.tsx`. (c) `eslint .` also linted `.planning/`, `.claude/` sketch sources, and the generated `toggle-group.tsx` trips the `style` prop ban.
- **Fix:** (a) Pinned `shadcn` exactly to 4.22.1; the orchestrator confirmed it is the same package and version as the approved CLI (shadcn-ui/ui, publisher `shadcn`, no install scripts). (b) Kept the file as CLI output. (c) Ignored `.planning/**`, `.claude/**`, `.agents/**`, `.gsd/**` in ESLint and exempted `src/components/ui/toggle-group.tsx` from `no-restricted-syntax` with a comment.
- **Files modified:** package.json, pnpm-lock.yaml, eslint.config.js
- **Verification:** `pnpm check` exits 0; exact-pin check passes
- **Committed in:** 42f6a73, 1370d7d

**4. [Rule 2 - Missing critical] Chrome-injected styles and unlayered cascade not in plan**
- Covered by Deviation 2; listed separately only to flag that `style.css` also gained a deliberate comment documenting it.

**5. Process note:** the first run stopped at a protected-branch guard (HEAD on `main`). The orchestrator set `git.allow_default_branch_commits: true` (commit 114e626) on the user's decision and I resumed; this is why `commits:` measures 4 rather than 3.

---

**Total deviations:** 3 auto-fixed (1 Rule 1, 2 Rule 3), plus 1 documentation entry and 1 process note
**Impact on plan:** All fixes were needed for the plan's own truths (typecheck, bundled Inter, a green `pnpm check`). No scope creep.

## Auth Gates

None.

## Issues Encountered

- The protected-branch guard halted the first attempt before any commit; resolved by the user's decision relayed through the orchestrator.
- `postinstall: wxt prepare` fails on a fresh tree until an entrypoint exists; the app entrypoint was created before the first prepare.

## Known Stubs

| File | Line | Reason |
|------|------|--------|
| `src/entrypoints/app/App.tsx` | 8 | `Load sample library` Button is intentionally inert; plan 01-02 wires it to the Dexie seed. Recorded in `.planning/WINDOWS.md`. |

## Threat Flags

None. No network endpoints, auth paths or schema changes were introduced. T-01-01 (manifest check), T-01-02 (parent-directory diff empty) and T-01-SC (user-approved gate, exact pins, lockfile committed, TypeScript 6.0.3) were all mitigated as planned. One note for T-01-SC: transitive `cn@0.2.6` (via `@shadcn/registry`) sits in the lockfile next to the pinned `cn@0.5.1`.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 01-02 can build on `pnpm check`, the `@/` alias, the shadcn set and the tokens. The next plans add the `offscreen` permission (01-03) and `storage` (01-05) to `wxt.config.ts`.
- No kitchen-sink entrypoint or production-build assertion script exists yet; they belong to later plans (01-06 per the plan text). Playwright is installed but has no config.
- Watch the injected-body-style behaviour (Deviation 2) when adding any typography rule.

## Self-Check: PASSED

- All 15 key files listed in the frontmatter exist on disk.
- Commits `42f6a73`, `70028dc`, `1370d7d` are ancestors of HEAD.
- Re-ran all Task 2 and Task 3 acceptance criteria and the plan-level verification after the final commit: `pnpm check` exits 0 (4 tests), `pnpm build` exits 0, manifest permissions are exactly `["unlimitedStorage"]`, every dependency is an exact `x.y.z`, the build has 1 woff2, `src/components/ui` has 17 `.tsx` files, the parent directory listing is unchanged, no `geist` or `prettier-plugin-*` remains, and `Could not enumerate` is gone from the UI-SPEC.

---
*Phase: 01-searchable-sample-library*
*Completed: 2026-11-01*
