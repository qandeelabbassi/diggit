# Walking Skeleton — Diggit

**Phase:** 1
**Generated:** 2026-10-31

## Capability Proven End-to-End

From the Diggit toolbar icon the user opens the full page (`app.html`), clicks `Load sample library`, and the 40 sample items are written to the on-device Dexie database and listed newest first, still there after a reload, from an unpacked build loaded in Chrome (plan 01-02, task 1, on the plan 01-01 toolchain; proven by `e2e/skeleton.spec.ts`).

## Architectural Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Framework | WXT `~0.21.4` (Vite 8) + React 19.3.1 + TypeScript `~6.0.3` (pinned below 6.1 for typescript-eslint 8.72) | STACK.md; MV3-native, unlisted pages, runtime-registered scripts later (Phase 4), `WxtVitest` |
| Extension surfaces | Service worker `src/entrypoints/background.ts` (open-or-focus `app.html`, owns the offscreen document lifecycle, holds no state); full page `src/entrypoints/app/` → `app.html`; offscreen document `src/entrypoints/offscreen/` → `offscreen.html` (reason `WORKERS`); unlisted `kitchen-sink.html` skipped in production builds | CONTEXT search-architecture decision; no popup, no content scripts, no host permissions in Phase 1 |
| Data layer | Dexie 4.4.6, database `diggit`, v1 stores `items: 'id, sortDate, platform, isDemo'` and `meta: 'key'`; `Item.id = platform:nativeId`; `isDemo: 0 \| 1` (booleans are not indexable); `meta.seq` bumped in the same transaction as every items write | Dexie is the source of truth; every search structure is derived and rebuildable. Field names are stable for Phase 6 date semantics |
| Search | `SearchEngine` interface (`add / remove / search / browse`) with a MiniSearch 7.2.0 keyword leg, running in a module Worker inside the offscreen document; one shared tokenizer module `src/search/tokenize.ts` (fold + light stemming) used by the index and the highlighter; index rebuilt from Dexie on offscreen start and reconciled on every `meta.seq` change via `liveQuery` | Phase 3 adds the semantic leg + RRF behind the same interface; Phase 4 palette reuses the same service |
| Messaging | `@webext-core/messaging` 4.0.0: `bgMsg` (handled only by the SW: `offscreen.ensure`) and `searchMsg` (handled only by the offscreen page: `search.query`, `search.status`); sender id checked on every handler | Disjoint message types per receiving context |
| UI system | Tailwind 4.3.3 + shadcn CLI 4.22.1 (Base UI base, `nova` preset overridden by the UI-SPEC token block); Inter Variable latin-only bundled; lucide-react icons; `@tanstack/react-virtual` window virtualizer for the list | shadcn is the only component and token system; lint-enforced |
| Enforcement | ESLint 10 flat config + `eslint-plugin-better-tailwindcss` 4.9.1 (`no-restricted-classes` for arbitrary values in app code, raw palette, black/white, off-scale weights; `no-conflicting-classes`, `no-unknown-classes`), `no-restricted-syntax` for the `style` prop and colour literals (only `result-list.tsx` exempt); arbitrary-value ban scoped to app code per the 2026-10-31 UI-SPEC amendment | SET-04 |
| Auth | None. Phase 1 has no accounts and no network; platform sessions arrive in Phase 2+ | Product principle: no Diggit accounts |
| Theme | `light \| dark \| system` in WXT `storage` (`local:theme`), mirrored to `localStorage['diggit-theme']`; `public/theme-init.js` (external classic script) sets `.dark` + `color-scheme` before first paint | MV3 CSP forbids inline scripts |
| Testing | Vitest 5.0.5 + `WxtVitest()` + fake-indexeddb (pure modules in plain Node); Playwright 1.64.1 `launchPersistentContext` (`channel: 'chromium'`) against `.output/chrome-mv3-e2e` built with `wxt build --mode e2e`; SW test hook only in non-production builds; macOS screenshot baselines | `pnpm check` (lint + typecheck + unit) is the per-commit gate; `pnpm e2e` per plan |
| Deployment target | Local unpacked build: `pnpm install && pnpm build` → load `.output/chrome-mv3` at `chrome://extensions` (Developer mode → Load unpacked). No CI (repo has no remote) | Every phase ends with a loadable unpacked build |
| Directory layout | `src/entrypoints/*` (contexts), `src/db` (schema + write helpers), `src/search` (tokenizer, engine, worker), `src/messaging`, `src/demo` (standard library + seeded generator), `src/lib` (pure helpers), `src/hooks`, `src/components` (app compositions), `src/components/ui` (shadcn-owned, never hand-edited), `tests/` (Vitest), `e2e/` (Playwright), `scripts/` | `src/search`, `src/db`, `src/demo`, `src/lib` stay free of `browser.*` and Worker globals so Vitest covers them in Node |

## Stack Touched in Phase 1

- [ ] Project scaffold (WXT, React, TS, Tailwind, shadcn, ESLint, Vitest, Playwright) — plan 01-01
- [ ] Routing — `app.html` plus the `#/sample/{id}` hash route — plans 01-02, 01-04
- [ ] Database — real write (`seedDemo` in one transaction) and real read (`useLiveQuery` newest-first) — plan 01-02
- [ ] UI — `Load sample library` button wired to the database — plan 01-02; search box wired to the offscreen Worker — plan 01-03
- [ ] Deployment — documented local full-stack run: `pnpm build`, load `.output/chrome-mv3` unpacked — plan 01-02 (toolchain from 01-01)

## Out of Scope (Deferred to Later Slices)

- Meaning-based search, embeddings, RRF fusion, `embedderId` vectors (Phase 3)
- Real connectors, sync engine, host permissions, per-platform status (Phase 2, Phase 5)
- Command palette overlay, global shortcut, popup (Phase 4)
- Platform/date filters, sort control, settings page, delete-all (Phase 6)
- Onboarding, Web Store packaging and listing (Phase 7)
- MiniSearch JSON snapshot persistence (deferred; add only if startup rebuild becomes slow)
- GitHub Actions CI and Linux screenshot baselines (once a remote exists)

## Subsequent Slice Plan

- Phase 2: real Reddit saves arrive through the shared resumable sync engine and land in the same `items` table (writes bump `meta.seq`; the Worker indexes them with no new wiring)
- Phase 3: semantic leg + RRF plug in behind `SearchEngine`; a second Worker or model inside the same offscreen document
- Phase 4: palette iframe reuses `searchMsg` and `ResultRow`
- Phase 5: YouTube, X, LinkedIn connectors (same `items` schema)
- Phase 6: filters/sort over `platform` and `sortDate` indexes; `SearchEngine.browse()` takes over browse at 50k
- Phase 7: onboarding and store submission
