# Phase 1: Searchable Sample Library - Research

**Researched:** 2026-10-31
**Domain:** MV3 extension scaffold (WXT), offscreen-document search service (MiniSearch in a Worker), Dexie data layer, shadcn/Base UI with lint-enforced tokens, virtualized list, Playwright/Vitest verification
**Confidence:** HIGH (every load-bearing claim below was reproduced in a throwaway spike built and run this session against the exact pinned stack; the spike lives in `/tmp/spike`, is NOT in the repo, and its key sources are reproduced under Code Examples)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Search architecture**
- Keyword search runs in a dedicated Worker inside the offscreen document from day one (the final layout; Phase 3 embeddings and the Phase 4 overlay share this one search service). The service worker creates the offscreen document on demand (check `runtime.getContexts` first); the full page talks to it via typed messaging (`@webext-core/messaging`).
- The index is rebuilt from Dexie each time the offscreen document starts (well under 1 s at 10k). No persisted MiniSearch snapshot in Phase 1; Dexie is the source of truth and the index is derived.
- Code is shaped behind a `SearchEngine` interface (add / remove / search / browse) with a MiniSearch keyword leg, so the semantic leg and RRF plug in at Phase 3 without changing callers.
- Match tuning: prefix matching on every term, fuzzy 0.2 on terms of 4+ characters, AND-style combine; field boosts title 2, author/context 1.5, text 1. Matched terms (including prefix/fuzzy matches) are returned to the UI for highlighting (no second matcher in the UI).

**Data model and storage**
- One Dexie `items` table; id = `platform:nativeId` (demo items use a `demo` native id namespace). Indexes on sort date, `platform` and `isDemo`. Fields per the UI-SPEC Demo Data Contract: `platform`, `author`, `context?`, `title?`, `text`, `url`, `dateKind` (`posted`|`saved`), date, `media?`, `isDemo`. Keep field names stable for Phase 6 date semantics.
- Extension pages write through one shared db module; the search Worker watches for changes (Dexie live queries / change notification) and updates its index incrementally. Verify Dexie `versionchange` behaviour with the offscreen document open.
- The 10k test library is generated in the browser at click time from a fixed seed (deterministic, same items every time); no large fixture shipped in the package. The same generator also produces 50k for benchmarks/tests.
- Newest-first list and search results: the search Worker returns ordered ids (plus matched terms); the page loads only the visible rows from Dexie (`bulkGet`) as the virtualizer needs them.

**Tooling and testing**
- Test depth: Vitest (search engine, db module, generator, snippet/highlight helpers; fake-indexeddb) + Playwright smoke test against the built unpacked extension + kitchen-sink page screenshots and axe in light and dark + the scripted 10k scroll performance trace (no long task over 50 ms).
- Screenshot baselines are recorded locally on macOS for now (Playwright per-OS suffix); a Linux CI baseline set comes later when the repo has a remote.
- One `pnpm check` script (lint + typecheck + tests) is the gate every plan must pass. No CI in Phase 1 (repo has no remote).
- List virtualization uses `@tanstack/react-virtual` (resolves UI-SPEC open item 10).

### Claude's Discretion
- Exact message contract names, worker file layout, generator vocabulary and seed, and the internal shape of the `SearchEngine` interface beyond the operations listed above.

### Deferred Ideas (OUT OF SCOPE)
- MiniSearch JSON snapshot persistence (add only if startup rebuild becomes slow).
- GitHub Actions CI and Linux screenshot baselines (once a remote exists).

Also out of this phase (CONTEXT domain): semantic search, embeddings, RRF fusion (Phase 3); real connectors (Phase 2+); overlay/palette (Phase 4); platform/date filters and settings page (Phase 6). All visual, copy, interaction and demo-data decisions are locked in `01-UI-SPEC.md` (approved 2026-10-31) and are not re-researched here.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| SRCH-01 | Find items by exact keywords across post text, titles, author/handle, subreddit/channel and video description, with prefix matching and typo tolerance | MiniSearch 7.2.0 options verified (prefix all terms, fuzzy 0.2 only on 4+ char terms, AND, boosts); typo/prefix/diacritic behaviour proven by Vitest spike; worker query latency measured (7-12 ms typical, 31 ms worst case at 10k) |
| SRCH-06 | Each result shows platform, author/handle, snippet with matched words highlighted, date labelled posted/saved, opens the original item | Worker returns matched `terms` (union of `result.terms`); shared tokenizer/`processTerm` module so UI highlight matches the index tokenizer; demo item link strategy (`/app.html#/sample/{id}`) |
| VIEW-01 | Browse all saved items newest first, scrolling smoothly at 10k+ | Dexie `sortDate` index + `primaryKeys()` (51 ms at 10k); `useWindowVirtualizer` fixed 128px rows: 600-frame scroll p95 16.8 ms, zero long tasks, 23 DOM rows; `bulkGet` of 40 rows 1.2 ms |
| SET-03 | Light, dark or system theme | External classic `theme-init.js` in `public/` verified to run under the default MV3 CSP and set `.dark` before first paint; WXT `storage` auto-import exists for the persisted choice |
| SET-04 | All UI via shadcn/ui tokens only; off-system styling fails lint | ESLint flat config with `eslint-plugin-better-tailwindcss` 4.9.1 verified: flags arbitrary values, raw palette, weights, `style` prop, colour literals; passes `data-[state=on]:` / `[&_svg]:` variants; scoped override needed for `components/ui/**` (shadcn output itself contains arbitrary values); ESLint-API Vitest test proves failure |
| LNCH-01 | Try search on sample data in a demo mode without logging into any platform | Deterministic seeded generator (78 ms for 10k), one-transaction chunked seed (about 0.9 s for 10k), `isDemo` stored as 0/1 (booleans are not indexable), sketch `data.js` conversion mapping |
</phase_requirements>

## Summary

The architecture decided in CONTEXT.md works end to end on the pinned stack. I built a scratch WXT 0.21.5 / Vite 8.3.5 / React 19.3.1 / Dexie 4.4.6 / MiniSearch 7.2.0 extension and ran it in Playwright 1.64.1 (Chrome for Testing 156, `channel: 'chromium'`, headless). Verified: the service worker creates the offscreen document on demand with a single-flight guard; a module Worker spawned by `new Worker(new URL(...), { type: 'module' })` inside the offscreen page bundles and runs; the page talks to the offscreen document directly over `@webext-core/messaging` after one "ensure" call to the service worker; a Dexie `liveQuery` inside the Worker reacts to writes made from the page (cross-context change observation works); a schema upgrade from another context does not block when Dexie's default `versionchange` handler is left intact; cold index rebuild is 0.67 s at 10k and 3.9 s at 50k; the 10k scroll has zero long tasks.

The plan has to defend against about a dozen concrete landmines that only show up when you actually do this. The five most expensive if missed: (1) `shadcn init` fails in a WXT project ("could not detect a supported framework") and, once worked around, silently writes files **outside the project** unless `tsconfig.json` declares its own `paths`; (2) shadcn's own generated `components/ui/*` contain dozens of arbitrary values (`text-[0.8rem]`, `z-[calc(...)]`, `[transform:...]`), so the UI-SPEC's "ban `\[.+\]` everywhere including `components/ui`" rule cannot pass; the arbitrary-value ban must be scoped to app code; (3) a `return false` in a Dexie `versionchange` handler cancels Dexie's default close and blocks every schema upgrade; (4) `isDemo` as a boolean is silently not indexed by IndexedDB, so it must be stored as `0 | 1`; (5) MiniSearch's default tokenizer splits `don't` into `don`+`t`, so highlighting with the sketch's `[\p{L}\p{N}']+` splitter would disagree with the index; the tokenizer and `processTerm` must live in one shared module used by both the worker and the highlighter.

**Primary recommendation:** Build the four slices in order (scaffold + tokens + lint + kitchen sink; data layer + engine + offscreen worker + messaging; screens + demo seeding + theme; Playwright smoke/screenshots/axe/scroll trace). Copy the verified code under "Code Examples", keep `SearchEngine` pure (no `chrome.*`, no Worker globals) so Vitest covers it in Node, and drive the page through a single `useSearch` hook that carries a `queryId` and the index `seq` so stale and not-yet-indexed responses are dropped.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Open/focus the full page on toolbar click | Service worker | - | `action.onClicked` is only deliverable to the SW; open-or-focus logic uses `runtime.getContexts({contextTypes:['TAB']})` (no `tabs` permission) |
| Offscreen document lifecycle (create on demand, single-flight) | Service worker | - | Only the SW should call `offscreen.createDocument`; pages ask it via an `offscreen.ensure` message |
| Keyword index + query execution | Search Worker (inside offscreen document) | - | Off the UI thread; same service Phase 3/4 reuse; MiniSearch lives only here |
| Request/response bridge page <-> Worker | Offscreen document main thread | - | Workers have no `chrome.runtime`; the offscreen main thread registers the `search.*` handlers and `postMessage`s to the Worker |
| Source-of-truth storage | Dexie/IndexedDB (shared origin) | - | Shared by page, offscreen and Worker; only the page writes in Phase 1 |
| Index change detection | Search Worker (`liveQuery` on a tiny `meta` row) | Page (bumps `meta.seq` in the write transaction) | Verified cross-context; no "tell the offscreen what changed" messages that can be lost |
| Browse list ordering (empty query) | Page (Dexie `sortDate` index) | Engine `browse()` (same data, unused by page in Phase 1) | Works while the index is still building; 51 ms at 10k |
| Windowed rendering, selection, keyboard model | Browser/page (React + `useWindowVirtualizer`) | - | Pure UI state; rows fetched by id from Dexie as they become visible |
| Highlighting + snippet window | Browser/page (shared tokenizer module + engine-returned terms) | - | UI only splits text and compares to the engine's terms; no second matcher |
| Theme resolution before first paint | Static asset (`public/theme-init.js`) | Page (React `ThemeControl`, WXT `storage`) | MV3 forbids inline scripts; localStorage mirror is the only synchronous read |
| Demo data generation + seed | Page (chunked generation, one Dexie transaction) | - | Generated at click time, never shipped; atomic so an interrupted seed leaves nothing |
| Style-system enforcement | Build/CI tooling (ESLint + Vitest ESLint-API test) | Playwright (screenshots, axe) | Lint is the SET-04 gate; screenshots/axe catch what lint cannot |

## Standard Stack

### Core
| Library | Version (pin) | Purpose | Why Standard |
|---------|---------------|---------|--------------|
| wxt | `~0.21.4` (resolved 0.21.5 in spike) | MV3 framework on Vite 8 | STACK.md decision; verified building `.output/chrome-mv3` with Vite 8.3.5 on Node 24.22.2 [VERIFIED: npm registry + spike build] |
| @wxt-dev/module-react | 1.2.2 | React plugin for WXT | Pulls `@vitejs/plugin-react` 6.1.2 on Vite 8 [VERIFIED: npm registry] |
| react / react-dom | 19.3.1 | UI | [VERIFIED: npm registry] |
| typescript | `~6.0.3` (NOT 7.0.2) | Language | typescript-eslint 8.72.x peers `<6.1.0` [CITED: STACK.md]; `npm view typescript version` returns 7.0.2 so an unpinned install breaks lint |
| tailwindcss + @tailwindcss/vite | 4.3.3 (exact, same version) | Styling engine | [VERIFIED: npm registry]; all UI-SPEC odd tokens resolved (see Pitfall 13) |
| shadcn CLI | 4.22.1 via `pnpm dlx shadcn@4.22.1` (4.23.0 now on npm) | Component source generator | UI-SPEC pins 4.22.1; used in spike |
| @base-ui/react | 1.9.0 (installed by shadcn) | Primitives | Base UI base [VERIFIED: spike `package.json` after init] |
| dexie | 4.4.6 (exact; 4.4.7 now on npm, untested) | IndexedDB | All Dexie behaviour below verified on 4.4.6 |
| dexie-react-hooks | 4.4.0 | `useLiveQuery` in the page | Live "does the library exist / how many" reads, loading state = `undefined` |
| minisearch | 7.2.0 | Keyword leg | [VERIFIED: npm registry + spike] |
| @webext-core/messaging | 4.0.0 (4.0.1 now on npm, untested) | Typed page<->SW<->offscreen RPC | Source read: a context with no handler for a type returns `false` and does not respond, so disjoint types are safe |
| @tanstack/react-virtual | 3.14.24 | Window virtualizer | UI-SPEC open item 10 resolved by CONTEXT; verified scroll perf |
| @fontsource-variable/inter | 5.3.0 | Bundled font | UI-SPEC; see Pitfall 12 for latin-only |

### Supporting
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| lucide-react | 1.66.0 | Icons | shadcn default; individually imported |
| class-variance-authority, tw-animate-css | 0.7.1 / 1.4.0 | shadcn dependencies | Installed by `shadcn init` |
| `cn` | ^0.5.1 | shadcn 4.22 `cn()` helper (`src/lib/utils.ts` is `export { cn } from "cn"`) | Installed by `shadcn init`; not clsx+tailwind-merge in this CLI version. Repo `shadcn-ui/cn` per registry metadata |
| eslint | 10.13.0 | Lint | typescript-eslint 8.72.0 and the Tailwind plugin both peer-support ESLint 10 [CITED: STACK.md] |
| typescript-eslint | 8.72.0 | TS lint | requires TS `<6.1.0` |
| eslint-plugin-better-tailwindcss | 4.9.1 (4.10.0 exists, untested) | SET-04 enforcement | config verified below |
| eslint-plugin-react-hooks | 7.1.1 | Hooks rules | verified loads with flat config |
| @eslint/js | latest | Base ESLint config | |
| vitest | 5.0.5 | Unit tests | `WxtVitest()` from `wxt/testing/vitest-plugin` verified |
| fake-indexeddb | 6.2.6 (6.2.7 exists) | Dexie in Node tests | `setupFiles: ['fake-indexeddb/auto']` verified |
| @playwright/test | 1.64.1 (exact) | E2E, screenshots, perf | `npx playwright install chromium` downloaded Chrome Headless Shell 156.0.8078.4 (the machine had only chromium-1169 from an older Playwright) |
| @axe-core/playwright | 4.14.0 | a11y | verified runs on `chrome-extension://` pages |
| @types/chrome | 0.3.7 | `browser.*` types WXT re-exports | |
| @types/node | ^24 | needed so `tsc --noEmit` accepts `node:fs/os/path` in `e2e/` and config files | spike failed typecheck without it |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `@tanstack/react-virtual` | Hand-rolled fixed-height windowing (about 60 lines) | Rows are fixed 128px so feasible, but window scroll + `scrollMargin` + `scrollToIndex` + `scrollPaddingStart` are already solved; CONTEXT decided the library |
| Hand-rolled Worker RPC (30 lines) | Comlink | Not worth a dependency for 3 message kinds |
| Page-side Dexie browse | `engine.browse()` from the Worker | Both implemented; page-side chosen (works during index build, live-updating). See Open Question 3 |

**Installation (exact commands used in the spike; reorder as needed):**
```bash
pnpm add -E wxt@~0.21.4 @wxt-dev/module-react react@19.3.1 react-dom@19.3.1 dexie@4.4.6 dexie-react-hooks@4.4.0 \
  minisearch@7.2.0 @webext-core/messaging@4.0.0 @tanstack/react-virtual@3.14.24 @fontsource-variable/inter@5.3.0
pnpm add -D -E typescript@6.0.3 tailwindcss@4.3.3 @tailwindcss/vite@4.3.3 @types/react @types/react-dom @types/chrome @types/node@24 \
  eslint@10.13.0 typescript-eslint@8.72.0 eslint-plugin-better-tailwindcss@4.9.1 eslint-plugin-react-hooks@7.1.1 @eslint/js \
  vitest@5.0.5 fake-indexeddb@6.2.6 @playwright/test@1.64.1 @axe-core/playwright@4.14.0
npx playwright install chromium
# shadcn: see Pitfall 1 (temporary vite.config.ts stub + tsconfig paths first), then:
pnpm dlx shadcn@4.22.1 init -b base -p nova -y --css-variables
pnpm dlx shadcn@4.22.1 add button input-group badge switch label toggle-group dropdown-menu tooltip skeleton empty alert card kbd toast -y
```
No direct `vite` dependency is needed; WXT brings Vite 8.3.5.

**Version verification (npm view, 2026-10-31):** wxt 0.21.5; @wxt-dev/module-react 1.2.2; @webext-core/messaging 4.0.1; dexie 4.4.7; dexie-react-hooks 4.4.0; minisearch 7.2.0; @tanstack/react-virtual 3.14.24 (2026-10-29); shadcn 4.23.0; @base-ui/react 1.9.0; eslint-plugin-better-tailwindcss 4.10.0; @fontsource-variable/inter 5.3.0; vitest 5.0.5; fake-indexeddb 6.2.7; @playwright/test 1.64.1; @axe-core/playwright 4.14.0; typescript 7.0.2 (latest) / 6.0.3 (pin); typescript-eslint 8.72.1; eslint 10.14.0; tailwindcss 4.3.3; lucide-react 1.66.0. Everything in the spike ran on the "pin" column versions, so keep those and do not float.

## Package Legitimacy Audit

Run via `gsd-tools query package-legitimacy check --ecosystem npm ...` this session.

| Package | Registry | Age / last publish | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|--------------------|-----------|-------------|---------|-------------|
| @wxt-dev/module-react | npm | 2026-03-14 | 483k/wk | wxt-dev/wxt | OK | Approved |
| dexie-react-hooks | npm | 2026-03-18 | 684k/wk | dexie/Dexie.js | OK | Approved |
| minisearch | npm | 2025-09-16 | 5.7M/wk | lucaong/minisearch | OK | Approved |
| @fontsource-variable/inter | npm | 2026-07-19 | 9.5M/wk | fontsource | OK | Approved |
| tw-animate-css | npm | 2025-09-24 | 45M/wk | - | OK | Approved |
| class-variance-authority | npm | 2024-11-26 | 78M/wk | - | OK | Approved |
| @tailwindcss/vite | npm | 2026-07-16 | 56M/wk | tailwindlabs | OK | Approved |
| wxt | npm | 2026-10-26 (0.21.5) | 1.06M/wk | wxt-dev/wxt | SUS (`too-new`) | Flagged, see note |
| @webext-core/messaging | npm | 2026-10-25 | 152k/wk | aklinker1/webext-core | SUS (`too-new`) | Flagged, see note |
| dexie | npm | 2026-10-19 | 3.4M/wk | dexie/Dexie.js | SUS (`too-new`) | Flagged, see note |
| @tanstack/react-virtual | npm | 2026-10-29 | 39M/wk | TanStack/virtual | SUS (`too-new`) | Flagged, see note |
| shadcn | npm | 2026-10-27 | 16.7M/wk | shadcn-ui/ui | SUS (`too-new`) | Flagged, see note |
| @base-ui/react | npm | 2026-10-09 | 26M/wk | mui/base-ui | SUS (`too-new`) | Flagged, see note |
| cn | npm | 2026-10-30 | 17.5M/wk | shadcn-ui/cn | SUS (`too-new`) | Flagged, see note |
| eslint-plugin-better-tailwindcss | npm | 2026-10-19 | 2.1M/wk | schoero/... | SUS (`too-new`) | Flagged, see note |
| lucide-react | npm | 2026-10-31 | 127M/wk | lucide-icons | SUS (`too-new`) | Flagged, see note |
| fake-indexeddb | npm | 2026-10-30 | 11M/wk | dumbmatter/fakeIndexedDB | SUS (`too-new`) | Flagged, see note |
| vitest, @playwright/test, @axe-core/playwright | npm | Oct 2026 | 170M / 104M / 21M per wk | official repos | SUS (`too-new`) | Flagged, see note |

**Packages removed due to SLOP verdict:** none.
**Packages flagged SUS:** all of the "too-new" rows above. The only reason code on every one is `too-new` (latest release within about two weeks); every one has a source repo, no `postinstall` script (signals show `postinstall: null`), and 150k to 170M weekly downloads, so this is release cadence, not a slopsquat signal. Planner: satisfy the SUS gate with **one** consolidated `checkpoint:human-verify` at the end of plan 1 (review `package.json` + `pnpm-lock.yaml` against the exact pins in this document, and install with the lockfile frozen) rather than one checkpoint per package. Note the `cn` package: shadcn 4.22.1's generated `src/lib/utils.ts` is `export { cn } from "cn"`, which is unusual; the registry metadata lists `git+https://github.com/shadcn-ui/cn.git` and its description reads "Fast, small, compiled class-name merging for Tailwind CSS. Drop-in replacement for clsx + tailwind-merge." [VERIFIED: `npm view cn`]. It is installed by the official CLI, not discovered by search.
All package names above come from STACK.md / the UI-SPEC or from the shadcn CLI's own install output, not from web search. No `[ASSUMED]` package names.

## Architecture Patterns

### System Architecture Diagram

```
                       toolbar click
 Chrome UI ─────────────────────────────▶ SERVICE WORKER (background.ts)
                                           │  action.onClicked -> openApp(): getContexts(TAB) -> focus or tabs.create(/app.html)
                                           │  onMessage 'offscreen.ensure' -> getContexts(OFFSCREEN_DOCUMENT)
                                           │        -> single-flight createDocument({url:'offscreen.html', reasons:['WORKERS']})
                                           │  (holds NO state; no Dexie in Phase 1)
                                           ▲
            1. offscreen.ensure (once per    │
               page load, retried on error)  │
                                           │
 FULL PAGE app.html (React)  ──────────────┘
  ├─ theme-init.js (classic script, head) ─▶ sets .dark from localStorage['diggit-theme'] before paint
  ├─ useLiveQuery(browse ids)  ◀── Dexie.items.orderBy('sortDate').reverse().primaryKeys()   (empty query)
  ├─ useLiveQuery(count / meta.seq)
  ├─ useSearch(query)  ── 2. search.query {queryId, query} ──▶ OFFSCREEN DOCUMENT (main thread, offscreen.html)
  │       ▲                                                      │ onMessage('search.*') registered synchronously
  │       │ {queryId, seq, total, ids[], terms[]}                │ forwards by postMessage + request id
  │       └──────────────────────────────────────────────────────┤
  ├─ rows: ids -> visible blocks of 32 -> Dexie.items.bulkGet(ids)   (1.2 ms for 40 rows)
  ├─ ResultList: useWindowVirtualizer, rows h-32, overscan 8, scrollPaddingStart 116
  ├─ highlight(): split with shared SPLIT regex, compare processTerm(token) to engine `terms`
  └─ seed(): generate in slices (no tx open) -> ONE Dexie rw tx: chunked bulkPut + meta.seq++  ──┐
                                                                                                  │ writes
                              ┌───────────────────────────────────────────────────────────────┐   ▼
                              │ SEARCH WORKER (module Worker, search.worker.ts)                │  DEXIE / IndexedDB 'diggit'
                              │  boot: reconcile() = ids diff -> bulkGet -> addAllAsync        │◀── same origin, shared by
                              │  liveQuery(meta.seq).subscribe -> serialized reconcile()       │    page, offscreen, Worker
                              │  query: ms.search(q, searchOptions) -> sort score desc, date   │
                              │         desc -> {ids, terms=∪result.terms, seq}                │
                              └────────────────────────────────────────────────────────────────┘
 Item click: <a href="/app.html#/sample/{encodeURIComponent(id)}" target="_blank"> (demo)  |  real https URL (later phases)
```

### Recommended Project Structure
```
diggit/
├── wxt.config.ts            # srcDir 'src', react module, tailwind vite plugin, kitchen-sink skip hook
├── tsconfig.json            # extends .wxt/tsconfig.json AND declares paths {"@/*": ["./src/*"]} (Pitfall 1)
├── components.json          # created by shadcn init (aliases @/components, @/lib/utils, @/components/ui)
├── eslint.config.js  vitest.config.ts  playwright.config.ts
├── .nvmrc (24)  package.json (engines, packageManager, scripts)  .gitignore (.output .wxt node_modules test-results)
├── public/
│   ├── theme-init.js        # classic script, copied verbatim to output root
│   ├── icon/{16,32,48,128}.png   # WXT auto-discovers `icon/<size>.png` (regex in wxt/dist/internal/manifest.mjs)
│   └── demo-thumbs/thumb-{1..6}.svg
├── src/
│   ├── assets/style.css     # tailwind, shadcn tokens + UI-SPEC token block, @theme, @utility, @font-face
│   ├── entrypoints/
│   │   ├── background.ts            # openApp + offscreen.ensure ONLY
│   │   ├── app/{index.html,main.tsx,App.tsx}        # -> app.html
│   │   ├── kitchen-sink/{index.html,main.tsx}        # -> kitchen-sink.html (skipped in production mode)
│   │   └── offscreen/{index.html,main.ts}            # -> offscreen.html; registers search.* handlers, owns the Worker
│   ├── search/              # pure + worker: engine.ts (SearchEngine, KeywordEngine), search.worker.ts, tokenize.ts (shared)
│   ├── db/                  # db.ts (Dexie schema, versionchange), items.ts (write helpers, seq), seed.ts
│   ├── demo/                # generator.ts (seeded), standard-library.ts (40 items), thumbs.ts
│   ├── messaging/           # protocol.ts (bgMsg, searchMsg)
│   ├── lib/                 # utils.ts (shadcn cn), dates.ts (rel()), snippet.ts, highlight.ts
│   ├── hooks/               # use-search.ts, use-theme.ts, use-rows.ts
│   └── components/          # app compositions (Header, SearchField, ResultList, ResultRow, StateMessage, PickaxeMark ...)
│       └── ui/              # shadcn-owned (never hand-edit)
├── tests/                   # vitest: engine, db, generator, snippet/highlight, dates, lint-rule
└── e2e/                     # playwright: fixtures.ts, smoke.spec.ts, sink.spec.ts, perf.spec.ts
```
Keep `src/search/engine.ts` and everything under `src/db`, `src/demo`, `src/lib` free of `chrome.*`/`browser.*` and Worker globals so Vitest runs them in plain Node.

### Pattern 1: WXT config, kitchen-sink exclusion, build modes
`wxt build` (mode `production`) skips `kitchen-sink`; `wxt build --mode e2e` includes it and writes to a **different directory** (`.output/chrome-mv3-e2e`), so a production build and an E2E build coexist. Verified: production build printed `WARN The following entrypoints have been skipped: - kitchen-sink` and `.output/chrome-mv3` had no `kitchen-sink.html`; the `--mode e2e` build contained it under `.output/chrome-mv3-e2e/`. The mechanism is the `entrypoints:resolved` hook setting `e.skipped = true` (the `skipped` field is documented in `wxt/dist/types.d.mts`: "When true, the entrypoint will not be built by WXT"). Per-entrypoint `<meta name="manifest.exclude">` only filters by *browser*, not by mode, so it cannot do this. [VERIFIED: spike + wxt/dist source]

### Pattern 2: Offscreen document lifecycle
- No WXT entrypoint type exists for offscreen; use an **unlisted page** `src/entrypoints/offscreen/index.html` (outputs `offscreen.html`) and add `'offscreen'` to `manifest.permissions`.
- SW: `getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})` then `offscreen.createDocument({url:'offscreen.html', reasons:['WORKERS'], justification:'Run the local search index in a Worker'})` behind a module-level `creating ??=` promise. Verified: three simultaneous `offscreen.ensure` calls produced exactly one document (all three resolved `created:true` because they shared the promise). Because the SW can be killed and `getContexts` is async, also `try/catch` the "only a single offscreen document" error and treat it as success.
- The page **always** sends `offscreen.ensure` before its first `search.*` call and, on any `sendMessage` failure ("Receiving end does not exist" / "No response"), calls `ensure` again and retries once.
- `createDocument` resolves after the offscreen page has loaded; a `type="module"` script runs before load, so top-level `searchMsg.onMessage(...)` registration is in place. The handlers still `await ready` (Worker boot) before answering.
- `closeDocument` + `ensure` is the supported way to force a cold rebuild in tests (used to measure startup).

### Pattern 3: Messaging with disjoint types
Two `defineExtensionMessaging` instances: `bgMsg` (handled only by the SW: `offscreen.ensure`) and `searchMsg` (handled only by the offscreen page: `search.query`, `search.status`). Source read: `defineGenericMessanging.onMessage` returns `undefined` for a type with no registered listener and the extension adapter returns `false` (no async response), so a broadcast `runtime.sendMessage` is answered only by the context that owns the type. Landmines: (1) `runtime.sendMessage` serializes as JSON; the 10k-id response (about 150 KB) round-trips in 38 ms worst case, fine; (2) a send with no listening context rejects with `Could not establish connection. Receiving end does not exist.`; (3) only one `onMessage` per type per context ("only one listener can be setup for {type}") so register in one place.

### Pattern 4: Search Worker and incremental index sync (verified design)
- Boot: `reconcile()` reads all primary keys, diffs against the in-memory `indexed` Set, `bulkGet`s the missing docs, `ms.addAllAsync(docs, {chunkSize: 2000})`, discards removed ids. The same function runs on startup and on every change signal, so there is one code path.
- Change signal: the page bumps a `meta` row (`{key:'seq', value: n+1}`) **inside the same transaction** as every items write; the Worker runs `liveQuery(() => db.meta.get('seq')).subscribe(...)`. Verified: after the page wrote 10k items and `meta.seq`, the Worker's index went from 0 to 10000 without any message, and after a delete + seq bump it went back to 0. Dexie delivers this across contexts (BroadcastChannel-based) with no extra wiring.
- **Serialize `reconcile()`** (promise chain). Two overlapping triggers compute the same `toAdd` and MiniSearch throws on a duplicate id. Also guard each add with `ms.has(id)`.
- Index lag signal: every `search.query` response carries `seq` = the `meta.seq` the index reflects (read at the *start* of the reconcile that completed). The page compares to its live `meta.seq`; when behind it shows `Getting search ready…` and re-issues the current query once `seq` catches up (poll `search.status` every 200 ms only while behind). This covers both cold boot and the 0.7 s re-index after seeding 10k.
- Cold start measured (Worker `reconcile` from empty, includes Dexie read): 10k 672 ms, 50k 3875 ms. Matches the CONTEXT "well under 1 s at 10k"; the snapshot idea stays deferred.
- Query measured in the Worker / round trip from the page: typical 2-12 ms / 3-16 ms at 10k; single-letter worst case (`a`, matches all 10,000) 31.8 ms / 40 ms at 10k and 168 ms / 198 ms at 50k. Typing `typescrpt react` char by char with React re-rendering 2-4.5k results painted within 29-42 ms per keystroke.
- Typed engine interface (Claude's discretion, shape that worked):
  `interface SearchEngine { add(items: Item[]): void; remove(ids: string[]): void; search(q: string): { ids: string[]; terms: string[] }; browse(): string[] }`. `KeywordEngine` wraps MiniSearch and keeps a `Map<id, sortDate>` so `browse()` is a lazily sorted array (invalidated on add/remove). The Worker is a thin shell around it.

### Pattern 5: MiniSearch options that realize the decided tuning
```ts
// src/search/tokenize.ts  (imported by the Worker AND the page highlighter: ONE tokenizer)
export const SPLIT = /[\n\r\p{Z}\p{P}]+/u;                         // = MiniSearch's default SPACE_OR_PUNCTUATION
export const processTerm = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
```
`indexOptions = { fields: ['title','author','context','text'], storeFields: ['sortDate'], idField: 'id', processTerm }`;
`searchOptions = { prefix: true, fuzzy: (term) => (term.length >= 4 ? 0.2 : false), combineWith: 'AND', boost: { title: 2, author: 1.5, context: 1.5, text: 1 } }`.
Verified in Vitest: `prici` finds `pricing` (prefix) and the title-boosted doc ranks first; `pricng agency` (typo on a 6-char term) still finds it; `pricing zzzz` returns nothing (AND); `jose` finds `José` (diacritics folded by `processTerm`); `cat` (3 chars) does not fuzzy-match; `agen` returns terms `agency` and `agencies` (expanded prefix terms are in `result.terms`, so the whole word highlights). Sorting: `res.sort((a,b) => (b.score-a.score) || (b.sortDate-a.sortDate))`, `sortDate` coming from `storeFields`.
Matched terms for the UI: the union of `result.terms` over all results (1002 terms for a one-letter query at 10k, about 100 for realistic queries); safe because any row containing such a token would itself have matched. Fuzzy-matched terms are included, as decided.
**Highlight consistency (Pitfall 5):** split text with `new RegExp('(' + SPLIT.source + ')', 'u')` (keep separators) and test `terms.has(processTerm(token))`. Do **not** use the sketch's `[\p{L}\p{N}']+` splitter: MiniSearch tokenizes `don't` as `don`,`t`, so the query `don` matches but the sketch splitter sees the token `don't` and highlights nothing [VERIFIED: node run: `ms.search('don')` returned terms `['don']`; `ms.search('dont')` returned `[]`].

### Pattern 6: Virtualized list with window scroll, sticky search block, lazy row loading
Verified settings: `useWindowVirtualizer({ count, estimateSize: () => 128, overscan: 8, scrollMargin: <list offsetTop>, scrollPaddingStart: 116 })`; row wrapper `position:absolute; top:0; transform: translateY(${row.start - virtualizer.options.scrollMargin}px); height:128`. Measure the margin from `listRef.current.offsetTop` in a layout effect (spike hard-coded 180 = 64 header + 116 sticky block; the narrow breakpoint can change heights). Row data: group visible indexes into blocks of 32, `db.items.bulkGet(ids.slice(block*32, block*32+32))` for blocks not yet cached, store in a `Map<string, Item>` ref, and force a re-render; render a `bg-muted` placeholder row (same 128px box) until loaded. Result of a 600-frame programmatic scroll (90 px per frame = 54,000 px, about 420 rows) with 10k items: frame p50 16.7 ms, p95 16.8 ms, max 33.3 ms (one frame), **zero long tasks**, 23 rows in the DOM. Selection and `aria-activedescendant`: on ArrowUp/Down call `virtualizer.scrollToIndex(i, { align: 'auto' })` so the target row is always rendered (its `id` must exist when referenced).

### Pattern 7: Theme without a flash
`public/theme-init.js` (classic script, no `type="module"`) referenced by `<script src="/theme-init.js"></script>` in `<head>` **before** the module script. Vite leaves a public-dir classic script untouched and WXT copies it to the output root. Verified: after `localStorage['diggit-theme']='dark'` and a reload, `<html class="dark" style="color-scheme: dark">` before React mounted, under the default MV3 CSP (no inline script). Persisted choice: `storage.defineItem<'light'|'dark'|'system'>('local:theme', { fallback: 'system' })` (the `storage` global is auto-imported from `wxt/utils/storage`, confirmed in `.wxt/types/imports.d.ts`; the `storage` permission is required) with a `localStorage['diggit-theme']` mirror written on every change and a `storage.watch` + `matchMedia('(prefers-color-scheme: dark)').addEventListener('change', ...)` handler for `system`. Tailwind needs `@custom-variant dark (&:is(.dark *));` (shadcn init writes it).

### Pattern 8: Lint enforcement (SET-04), verified flat config
See Code Examples. Key facts: (a) `settings['better-tailwindcss'].entryPoint = 'src/assets/style.css'`; (b) `no-restricted-classes` patterns are tested against the full class including variants, so palette/weights patterns are anchored with `(^|:)`; (c) the plugin's documented arbitrary-value regex `\[([^\[\]]*?)\](?!:)` flags `w-[317px]`, `bg-[#123456]`, `mt-[3px]`, `p-[13px]` and, being negative-lookahead on `:`, does **not** flag arbitrary *variants* such as `data-[state=on]:bg-muted` or `[&_svg]:size-4`, which app code legitimately needs; (d) `cn('w-[317px]')` calls are linted (default callees include `cn`, `cva`, `clsx`, `twMerge`; the fixture imported `cn` from `@/lib/utils`, which re-exports `cn` from the `cn` package, and was still linted); (e) the `components/ui/**` override must drop the arbitrary rule (Pitfall 2); (f) the `style` prop and hex/rgb/oklch literals are forbidden with `no-restricted-syntax` selectors `JSXAttribute[name.name='style']` and a `Literal[value=/.../]` regex, with the `result-list.tsx` file excluded via `ignores`; (g) the SET-04 proof test is a Vitest test using the ESLint Node API: `new ESLint({cwd}).lintText(BAD, {filePath: 'src/components/fixture.tsx'})` expects `better-tailwindcss/no-restricted-classes` (3+ messages) and `no-restricted-syntax`, and a compliant string produces zero messages. The BAD fixture lives as a string in the test, so `pnpm lint` itself stays green.

### Anti-Patterns to Avoid
- **Awaiting a non-Dexie promise inside `db.transaction()`** (e.g. `await new Promise(r => setTimeout(r))` to yield): the IDB transaction auto-commits and the next Dexie call throws (the spike failed with a bare `Error: r`). Generate data in slices *before* opening the transaction; inside it only `await` Dexie calls.
- **Returning `false` from a `db.on('versionchange')` handler** (Pitfall 3).
- **Storing booleans in indexed fields** (Pitfall 4).
- **Any Dexie, MiniSearch or `chrome.*` in the service worker beyond offscreen/open-tab duty** in Phase 1; the SW is killed at will.
- **Editing `components/ui/*`** to fix sizes; use `className` at the call site (Pitfall 11).
- **`dangerouslySetInnerHTML` for highlights**: build `<mark>` React nodes from the split array.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Prefix + typo + boost + AND search | A trie/Levenshtein scorer (the sketch `search()` is throwaway demo code) | MiniSearch 7.2.0 | Done and measured; options map 1:1 to the decisions |
| Windowed list | scroll math | `@tanstack/react-virtual` `useWindowVirtualizer` | `scrollMargin`, `scrollPaddingStart`, `scrollToIndex` already handle the sticky block |
| Cross-context change detection | custom messaging/outbox | Dexie `liveQuery` on a `meta.seq` row | Verified cross-context with zero plumbing |
| Typed extension RPC | raw `runtime.onMessage` switch | `@webext-core/messaging` | Typed, errors serialized |
| Class-name conflict/validity/restriction linting | custom ESLint rule | `eslint-plugin-better-tailwindcss` | Understands Tailwind 4 `@theme`/`@utility` via `entryPoint` |
| Toasts | custom toast div | shadcn `toast` (Base UI) via `<Toaster limit={1} timeout={4000}>` + `toast.add({ title })` | Verified API (see Code Examples); `limit` and `timeout` exist on the provider |
| Empty/skeleton/alert/kbd | styled divs | shadcn `empty`, `skeleton`, `alert`, `kbd` | Project shadcn rules |
| Seeded randomness | `Math.random` | 10-line mulberry32 PRNG | Deterministic 10k/50k fixtures (Vitest + Playwright rely on stable output) |
| Date formatting | a date library | the sketch `rel()` + `Intl.DateTimeFormat('en', {month:'short', year:'numeric'})` | UI-SPEC date rule is 8 lines |
| Matching in the UI | a second matcher | Engine-returned `terms` + shared `SPLIT`/`processTerm` | Locked by CONTEXT |

**Key insight:** every piece that looks like "custom search UI work" in the sketches (stemming, substring, Levenshtein) was throwaway demo code; the production behaviour is exactly MiniSearch options + a shared tokenizer, so the highlight and the match can never disagree.

## Common Pitfalls

### Pitfall 1: `shadcn init` fails in a WXT project, then writes outside the project
**What goes wrong:** `pnpm dlx shadcn@4.22.1 init -b base ...` exits with "We could not detect a supported framework". Also, bare `init` is interactive (preset prompt) and hangs a non-interactive run.
**Why:** framework detection looks for a file glob `vite.config.*` (found in `@shadcn/registry` 0.2.0 source); WXT has none. After forcing detection, shadcn reads `compilerOptions.paths` through `extends`, where WXT's `.wxt/tsconfig.json` has `"@/*": ["../src/*"]` resolved relative to `.wxt/`, so shadcn wrote `utils.ts` to `<parent of project>/src/lib/utils.ts` ("Created 1 file: ../src/lib/utils.ts" in the first run).
**How to avoid (all verified):** (1) create a throwaway `vite.config.ts` containing `export default {};` for the duration of `init` and delete it afterward (WXT does not read it); (2) `tsconfig.json` must declare its own `"paths": { "@/*": ["./src/*"] }` (this replaces the inherited map; WXT's own aliases come from Vite, not from TS paths); (3) pass `-b base -p nova -y --css-variables` (`-p` accepts `nova | vega | maia | lyra | mira | luma | sera | rhea`; `base-nova` is rejected); (4) after init, delete the temporary `vite.config.ts`, delete `@fontsource-variable/geist` and its `@import`/`--font-sans` reference, and overwrite the token block per UI-SPEC; (5) check `git status` for stray files above the repo root.
**Warning signs:** `components.json` aliases present but `src/lib/utils.ts` missing; files appearing in `..`.

### Pitfall 2: shadcn's own components violate the UI-SPEC lint rules
**What goes wrong:** applying `\[.+\]` to `src/components/ui/**` yields hundreds of errors. Measured bracket counts per file: toast 18, input-group 10, button 8, dropdown-menu 6, badge 5, toggle 4, alert 4, card 3, empty 3. Examples in generated code: `text-[0.8rem]`, `rounded-[min(var(--radius-md),12px)]`, `focus-visible:ring-[3px]`, `z-[calc(1000-var(--toast-index))]`, `[transform:translateX(...)]`, `[&_svg]:pointer-events-none`, `has-data-[icon=inline-start]:pl-1.5`.
**How to avoid:** the arbitrary-value rule applies to app code only; `components/ui/**` keeps the palette/black-white/weights restrictions (verified: the generated ui files contain **no** raw palette colours, `bg-white/black`, hex literals or off-list weights) plus `no-conflicting-classes`/`no-unknown-classes` (verified passing). This still satisfies success criterion 5 ("a component styled outside shadcn/ui tokens fails the lint check") because every hand-written component lives outside `components/ui`. Update the UI-SPEC Enforcement note accordingly (it says ui/* is under the same rules); flag to the user as a spec amendment.

### Pitfall 3: `return false` in a Dexie `versionchange` handler blocks upgrades
**What goes wrong:** with a handler that returned `false`, `indexedDB.open('diggit', 20)` from another context was **blocked forever** and the page hung.
**Why:** `Events(..., 'versionchange')` uses `reverseStoppableEventChain` (Dexie source, `dexie.mjs` line 547): handlers run newest-first and a `false` return stops the chain, skipping Dexie's default handler, which is the thing that calls `db.close({disableAutoOpen:false})`.
**How to avoid:** either register no handler or a handler that returns `undefined`. Verified with the default handler: the upgrade to IDB version 20 completed without `onblocked`, the Worker's declared-v1 Dexie auto-reopened ("page reopen: count 10000 verno 1 idb 20"), kept answering queries, and its `liveQuery` kept reacting. In production a schema bump only happens on extension update, which tears down the offscreen document anyway, but the Vitest db test should assert the default handler is intact (e.g. no `false`-returning subscribers).

### Pitfall 4: Booleans are not valid IndexedDB keys
`isDemo: true` indexed via `'id, sortDate, platform, isDemo'` produces an index with no entries: `where('isDemo').equals(1).count()` returned 0 and `orderBy('isDemo').count()` returned 0 after inserting `{flag:true}`/`{flag:false}` rows [VERIFIED: Vitest]. Store `isDemo: 0 | 1` (type it as that union), delete with `where('isDemo').equals(1).delete()` (verified deleting 10k and the Worker following).

### Pitfall 5: Tokenizer mismatch between index and highlighter
See Pattern 5. Also optional refinement (Claude's discretion): fold apostrophes (`'` and `’`) out of text and queries in `processTerm` so `dont` finds `don't`; whatever is chosen must be applied in the shared `processTerm`/tokenizer, never in only one side. Emoji and symbols (`\p{S}`) are *not* separators in MiniSearch (`$100`, `C++` stay single tokens), so the shared `SPLIT` must be reused, not re-derived.

### Pitfall 6: No stemming means "agency" does not find "agencies"
Verified: `ms.search('agency', {prefix:true, fuzzy:...})` against `agencies` returned 0 hits (edit distance 3, and fuzzy applies to the whole term, not the prefix). The sketch's `search()` stems (`stem = w => w.replace(/(ies|y)$/, 'i').replace(/(ing|ed|es|s|e)$/, '')`) and substring-matches (`w.includes(t)`), so a demo query that "worked" in the sketch (for example `agencies` -> `agency`, `pricing` -> `priced`) will not work with the decided MiniSearch tuning. Not a locked-decision violation (SRCH-01 says only prefix and typo tolerance). See Open Question 1; write demo-library test queries against actual MiniSearch behaviour, not the sketch.

### Pitfall 7: Fuzzy also applies to short prefix terms
`fuzzy: term => term.length >= 4 ? 0.2 : false` makes a 4-char partial like `pric` also match 1-edit neighbours (`prick`, `price`). That is the decided behaviour and those words enter the highlight set. Acceptable; just do not write tests that assume a 4-char prefix is exact.

### Pitfall 8: Overlapping `reconcile()` throws a MiniSearch duplicate-id error
See Pattern 4. Serialize and `ms.has` guard.

### Pitfall 9: Dexie transaction + non-Dexie await
See Anti-Patterns. Seeding recipe verified: generate 10k items (78 ms) outside any transaction, then `db.transaction('rw', db.items, db.meta, async () => { for (let i=0;i<n;i+=1000) await db.items.bulkPut(items.slice(i,i+1000)); await db.meta.put({key:'seq', value}) })`. One transaction, so an interrupted seed leaves zero demo items (UI-SPEC "partial" row). Measured about 0.87 s for 10k. The seed produced one 95-203 ms long task on the page (generation plus React re-render of the 10k-id list); that is outside the scroll trace but means the E2E scroll test must start its `PerformanceObserver` **after** seeding settles. If the user-visible jank during seeding matters, generate in slices of 1,000 separated by `await scheduler.yield?.()` / `setTimeout` before the transaction opens.

### Pitfall 10: `browser.runtime.getURL` is path-typed in WXT
`browser.runtime.getURL('app.html')` fails typecheck; WXT's typed overload wants `/app.html` (or a `PublicPath`). Also `tsconfig` from WXT sets `noUncheckedIndexedAccess: true`, so `arr[i]` is `T | undefined` (generator code needed `!`). `chrome` is not a declared global in this setup (`Cannot find name 'chrome'` even with `@types/chrome` installed); use WXT's auto-imported `browser` in `src/entrypoints/**`. Worker files cannot use `DedicatedWorkerGlobalScope` (WXT's tsconfig `lib` is `ESNext, DOM, DOM.Iterable`); cast `self` to a minimal local interface `{ postMessage(m: unknown): void; onmessage: ((e: MessageEvent) => void) | null }`.

### Pitfall 11: shadcn "sm" sizes render at 12.8px
Measured computed sizes on the kitchen sink: `Button size="sm"` 12.8px, `ToggleGroupItem` (sm) 12.8px (both from `text-[0.8rem]` in the generated source). Everything else matched the UI-SPEC scale: `Button` 14px/600, `Badge` 12px/600, `Kbd` 12px/600, `Switch` label 14px/600, `EmptyTitle` 14px/600, `EmptyDescription` 14px/400, `Alert` 14px/400, `InputGroupAddon` 14px. Fix at the call site with `className="text-xs"` on the `ToggleGroupItem`/ghost `Button` (the shadcn `cn()` merges and the later `text-xs` wins); never edit `components/ui/*`. Weights: with `--font-weight-medium: 600` in `@theme inline` every computed weight was 400 or 600 (verified). `EmptyTitle` is 14px, not the 16px "Heading" role; wrap or override with `text-base` in `StateMessage`.

### Pitfall 12: Inter "latin only" has no stock entry point
`@fontsource-variable/inter` ships `index.css`/`wght.css` with **7** `@font-face` blocks (cyrillic, greek, vietnamese, latin-ext, latin ...), so all seven woff2 files would be packaged. To ship latin only, write one `@font-face` in `style.css` pointing at `@fontsource-variable/inter/files/inter-latin-wght-normal.woff2` (bare module specifier in `url()` resolves in this Vite/Tailwind build) with the latin `unicode-range`, and omit the package CSS import. Verified: the build output contained exactly one font file, `assets/inter-latin-wght-normal-<hash>.woff2`.

### Pitfall 13: Tokens that need confirming (UI-SPEC open item 13), now confirmed
Present in the compiled CSS under Tailwind 4.3.3: `size-5.5`, `size-6.5`, `w-18`, `aspect-4/3`, `min-h-9`, `w-7/10`, `w-19/20`, `@max-narrow:` (from `--container-narrow: 35rem`), `bg-highlight` (from `--color-highlight`). **Landmine:** shadcn's `@theme inline` block already defines `--radius-sm/md/lg` as `calc(var(--radius) * ...)`; a second definition added earlier in the block loses (last wins: computed radii were calc-derived until the existing lines were edited). **Edit the existing three lines** to `4px / 6px / 8px`. After editing, `getComputedStyle(:root).getPropertyValue('--radius-sm|md|lg')` returned `4px`, `6px`, `8px`.

### Pitfall 14: axe on a bare kitchen sink reports structure violations
`landmark-one-main`, `page-has-heading-one`, `region` (8 nodes) on both themes. Wrap the sink in `<main>` with an `<h1>` and sections, and assert zero violations; color-contrast showed no violations in either theme for the sampled components (the full sink must be re-run with the real token block).

### Pitfall 15: Playwright specifics
- Use `launchPersistentContext(dir, { channel: 'chromium', headless: true, args: ['--disable-extensions-except=…','--load-extension=…'] })`; extension id from `serviceWorker.url().split('/')[2]`. Wait with `context.serviceWorkers()` or `waitForEvent('serviceworker')`.
- The toolbar click cannot be simulated; expose a hook only in non-production builds: `if (import.meta.env.MODE !== 'production') globalThis.__test = { openApp, ensureOffscreen }` and call it with `sw.evaluate(() => globalThis.__test.openApp())`. Verified: two calls leave exactly one `app.html` tab (open-or-focus works).
- With no `projects` entry, a custom `snapshotPathTemplate` using `{projectName}` yields `name--.png`; omit the custom template and define `projects: [{ name: 'chromium' }]` so default per-OS suffixes (CONTEXT: "Playwright per-OS suffix") apply.
- `toHaveScreenshot` works on `chrome-extension://` pages; use `emulateMedia({ colorScheme, reducedMotion: 'reduce' })` and assert `document.getAnimations().length === 0` (verified 0).
- Offscreen documents do not appear in `context.pages()`; inspect them through the page's messaging or `sw.evaluate(getContexts)`.
- Seeding 10k and a first screenshot take about 1-2 s; budget a 60 s test timeout.
- Record baselines, then **run twice** to prove they are stable before committing (I generated but did not re-compare; see Assumptions A3).

### Pitfall 16: `pnpm check` must run `wxt prepare` first
Types for `#imports`, `defineBackground`, `browser`, `storage` come from `.wxt/`; add `"postinstall": "wxt prepare"` or `tsc` fails on a fresh clone. Also add `@types/node` or `tsc --noEmit` fails on `e2e/` and the config files.

## Code Examples

All from the working spike (Chrome 156, WXT 0.21.5), trimmed.

### `wxt.config.ts`
```ts
import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({ plugins: [tailwindcss()] }),
  manifest: {
    name: 'Diggit',
    permissions: ['offscreen', 'storage', 'unlimitedStorage'],
    action: { default_title: 'Diggit' },          // no default_popup: onClicked fires
  },
  hooks: {
    'entrypoints:resolved': (wxt, entrypoints) => {
      if (wxt.config.mode === 'production') {
        for (const e of entrypoints) if (e.name === 'kitchen-sink') e.skipped = true;
      }
    },
  },
});
```
Resulting production manifest (verified): `{"manifest_version":3,"name":"Diggit","version":"0.0.0","permissions":["offscreen","storage","unlimitedStorage"],"action":{"default_title":"Diggit"},"background":{"service_worker":"background.js"}}` plus auto-discovered `icons` once `public/icon/16.png` etc. exist. No host permissions, no content scripts, no `web_accessible_resources` needed: the module Worker is created from an extension page, so its same-origin URL (`/assets/search.worker-<hash>.js`) loads under the default CSP.

### `src/entrypoints/background.ts`
```ts
import { bgMsg } from '@/messaging/protocol';

export default defineBackground(() => {
  let creating: Promise<void> | null = null;

  async function ensureOffscreen(): Promise<boolean> {
    const existing = await browser.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    if (existing.length) return false;
    creating ??= browser.offscreen
      .createDocument({ url: 'offscreen.html', reasons: ['WORKERS'], justification: 'Run the local search index in a Worker' })
      .finally(() => { creating = null; });
    await creating;
    return true;
  }
  async function openApp() {
    const url = browser.runtime.getURL('/app.html');
    const tabs = await browser.runtime.getContexts({ contextTypes: ['TAB'] });
    const hit = tabs.find((c) => c.documentUrl?.startsWith(url));
    if (hit) { await browser.tabs.update(hit.tabId, { active: true }); await browser.windows.update(hit.windowId, { focused: true }); }
    else await browser.tabs.create({ url });
  }
  bgMsg.onMessage('offscreen.ensure', async () => ({ created: await ensureOffscreen() }));
  browser.action.onClicked.addListener(() => void openApp());
  if (import.meta.env.MODE !== 'production') (globalThis as Record<string, unknown>).__test = { ensureOffscreen, openApp };
});
```
Add a `try/catch` around `createDocument` that swallows the "single offscreen document" error. Listeners are registered synchronously at top level (SW restart safe).

### `src/messaging/protocol.ts`
```ts
import { defineExtensionMessaging } from '@webext-core/messaging';
export interface BackgroundProtocol { 'offscreen.ensure'(): { created: boolean } }
export interface SearchResponse { queryId: number; seq: number; total: number; ids: string[]; terms: string[] }
export interface SearchProtocol {
  'search.query'(d: { queryId: number; query: string }): SearchResponse;
  'search.status'(): { ready: boolean; indexed: number; seq: number };
}
export const bgMsg = defineExtensionMessaging<BackgroundProtocol>();     // handled by SW only
export const searchMsg = defineExtensionMessaging<SearchProtocol>();      // handled by offscreen only
```

### `src/entrypoints/offscreen/main.ts` (bridge)
```ts
import { searchMsg } from '@/messaging/protocol';
const worker = new Worker(new URL('../../search/search.worker.ts', import.meta.url), { type: 'module' });
let rid = 0; const pending = new Map<number, (v: any) => void>();
let ready!: () => void; const booted = new Promise<void>((r) => (ready = r));
worker.onmessage = (ev) => { const m = ev.data; if (m.kind === 'ready') ready(); else if (m.rid != null) { pending.get(m.rid)?.(m); pending.delete(m.rid); } };
const call = (msg: object) => new Promise<any>((res) => { const id = ++rid; pending.set(id, res); worker.postMessage({ ...msg, rid: id }); });
searchMsg.onMessage('search.query', async ({ data }) => { await booted; return call({ kind: 'query', ...data }); });
searchMsg.onMessage('search.status', async () => call({ kind: 'status' }));
```
The built bundle rewrites the Worker URL to `new URL('/assets/search.worker-<hash>.js', self.location.href)`; no WAR entry needed.

### Dexie schema (`src/db/db.ts`)
```ts
import Dexie, { type EntityTable } from 'dexie';
export interface Item {
  id: string;                         // `${platform}:${nativeId}`, demo: e.g. 'reddit:demo-0007'
  platform: 'x' | 'reddit' | 'youtube' | 'linkedin';
  author: string; context?: string; title?: string; text: string; url: string;
  dateKind: 'posted' | 'saved'; sortDate: number;       // epoch ms: the single date shown and sorted on
  media?: { kind: 'video' | 'image'; thumbnail: string; duration?: string };
  isDemo: 0 | 1;                      // NOT boolean (Pitfall 4)
}
export const db = new Dexie('diggit') as Dexie & {
  items: EntityTable<Item, 'id'>; meta: EntityTable<{ key: string; value: number }, 'key'>;
};
db.version(1).stores({ items: 'id, sortDate, platform, isDemo', meta: 'key' });
// Do NOT add a versionchange handler that returns false (Pitfall 3).
```

### Search Worker core
```ts
const ms = new MiniSearch(indexOptions); const indexed = new Set<string>(); let chain = Promise.resolve(); let indexedSeq = 0;
const reconcile = () => (chain = chain.then(async () => {
  const seq = (await db.meta.get('seq'))?.value ?? 0;
  const keys = (await db.items.toCollection().primaryKeys()) as string[]; const keySet = new Set(keys);
  const gone = [...indexed].filter((k) => !keySet.has(k)); if (gone.length) { ms.discardAll(gone); gone.forEach((k) => indexed.delete(k)); }
  const fresh = keys.filter((k) => !indexed.has(k));
  if (fresh.length) { const docs = (await db.items.bulkGet(fresh)).filter((d) => d && !ms.has(d.id)); await ms.addAllAsync(docs, { chunkSize: 2000 }); fresh.forEach((k) => indexed.add(k)); }
  indexedSeq = seq;
}));
void reconcile().then(() => { post({ kind: 'ready' }); liveQuery(() => db.meta.get('seq')).subscribe({ next: () => void reconcile() }); });
// query: const res = ms.search(q, searchOptions); res.sort((a,b) => (b.score-a.score) || (b.sortDate-a.sortDate));
//        terms = new Set(); for (const r of res) for (const t of r.terms) terms.add(t);
//        post({ kind:'result', rid, queryId, seq: indexedSeq, total: res.length, ids: res.map(r => r.id), terms: [...terms] })
```

### ESLint flat config (verified; excerpt)
```js
const PALETTE = '(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)';
const colorRules = [
  { pattern: `(^|:)(bg|text|border|ring|fill|stroke|from|via|to|outline|divide|decoration|shadow)-${PALETTE}-\\d{2,3}`, message: 'Raw palette colour. Use a token.' },
  { pattern: '(^|:)(bg-black|bg-white|text-black|text-white)(\\/\\d+)?$', message: 'Raw black/white. Use a token.' },
  { pattern: '(^|:)font-(thin|extralight|light|bold|extrabold|black)$', message: 'Only weights 400 and 600.' },
];
const arbitrary = { pattern: '\\[([^\\[\\]]*?)\\](?!:)', message: 'Arbitrary value. Use a scale token or a @theme/@utility entry in style.css.' };
export default tseslint.config(
  { ignores: ['.output/**', '.wxt/**', 'node_modules/**', 'playwright-report/**', 'test-results/**'] },
  js.configs.recommended, ...tseslint.configs.recommended,
  { files: ['src/**/*.{ts,tsx}'], plugins: { 'better-tailwindcss': tailwind, 'react-hooks': reactHooks },
    settings: { 'better-tailwindcss': { entryPoint: 'src/assets/style.css' } },
    rules: { ...reactHooks.configs.recommended.rules,
      'better-tailwindcss/no-conflicting-classes': 'error', 'better-tailwindcss/no-unknown-classes': 'error',
      'better-tailwindcss/no-restricted-classes': ['error', { restrict: [...colorRules, arbitrary] }] } },
  { files: ['src/components/ui/**/*.tsx'], rules: { 'better-tailwindcss/no-restricted-classes': ['error', { restrict: colorRules }] } },
  { files: ['src/**/*.tsx'], ignores: ['src/components/ui/**', 'src/components/result-list.tsx'],
    rules: { 'no-restricted-syntax': ['error',
      { selector: "JSXAttribute[name.name='style']", message: 'No inline style prop (only result-list.tsx).' },
      { selector: "Literal[value=/#[0-9a-fA-F]{3,8}\\b|\\b(rgb|rgba|hsl|hsla|oklch)\\(/]", message: 'No colour literals in TSX.' }] } },
);
```
Observed output on the BAD fixture: 10 errors including all intended ones (`w-[317px]`, `bg-[#123456]`, `text-red-500`, `mt-[3px]`, `font-bold`, `p-[13px]`, `bg-white`, `style`, `'#fff'`), and no error for `data-[state=on]:bg-muted`, `[&_svg]:size-4`, `text-sm`. Caveat: the colour-literal regex also matches any string containing `#` followed by 3-8 hex-looking characters (for example a route `'#dead'`); `'#/sample/'` is safe. Use `result-list.tsx` as the only `style` exemption exactly as the UI-SPEC says.

### Playwright fixture and scroll trace (skeleton)
```ts
export const test = base.extend<{ context: BrowserContext; extensionId: string; sw: Worker }>({
  context: async ({}, use) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diggit-pw-'));
    const ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true,
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] }); await use(ctx); await ctx.close(); },
  sw: async ({ context }, use) => { let [sw] = context.serviceWorkers(); if (!sw) sw = await context.waitForEvent('serviceworker'); await use(sw); },
  extensionId: async ({ sw }, use) => use(sw.url().split('/')[2]!),
});
// after the 10k library is loaded and the list has settled:
const r = await page.evaluate(async () => {
  const long: number[] = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => long.push(e.duration))).observe({ type: 'longtask' });  // NOT buffered
  const frames: number[] = []; let last = performance.now();
  await new Promise<void>((done) => { let n = 0; const step = (t: number) => { frames.push(t - last); last = t; scrollBy(0, 90); ++n < 600 ? requestAnimationFrame(step) : done(); }; requestAnimationFrame(step); });
  await new Promise((r) => setTimeout(r, 300)); return { long, frames };
});
expect(r.long).toEqual([]);   // PerformanceObserver 'longtask' only reports tasks over 50 ms, so empty == "no long task over 50 ms"
```
Measured: `{longTasks: [], p50: 16.7, p95: 16.8, max: 33.3, domRows: 23}`. Do not register the observer with `buffered: true`: the buffered entries from page load/seeding (203 ms in the spike) pollute the result.

### shadcn toast (Base UI) usage
`<Toaster limit={1} timeout={4000}>{app}</Toaster>` mounted once (it renders provider + portal + viewport + list); fire with `toast.add({ title: 'Sample library loaded' })` (exports from `@/components/ui/toast`: `Toaster, toast, ...`). To guarantee "a new toast replaces the visible one", call `toast.close()` (all) before `toast.add`. `TooltipProvider` must wrap the app (the CLI prints this reminder). The generated `Toast` uses `rounded-2xl`, `shadow-lg`, `text-sm font-medium`: verify on the sink that this matches the 12/14/16 and radius expectations before leaning on it.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `@xenova/transformers`, Plasmo, shadow-root overlay | WXT + extension-origin iframe (Phase 4) | STACK.md decisions | Not Phase 1 relevant except WXT |
| shadcn default Radix | Base UI base, `toast` component (no Sonner) | July 2026 | `render` not `asChild`; `Toaster` from `@/components/ui/toast` |
| shadcn `cn` = clsx + tailwind-merge inline | `export { cn } from "cn"` | shadcn CLI 4.22 | New runtime dependency `cn` |
| Tailwind JS config | CSS-first `@theme` + `@utility` (+ plugin `entryPoint`) | Tailwind 4 | Custom tokens live only in `style.css` |
| TypeScript 7 native | Stay on 6.0.3 | typescript-eslint peer | Do not float `typescript` |

**Deprecated/outdated in this phase:** the UI-SPEC Enforcement sentence "components/ui/* is linted under the same rules" (cannot hold, Pitfall 2); the UI-SPEC statement that `shadcn init` is run with "Preset none" (the CLI requires a preset; `nova` is chosen and then overridden).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Dexie 4.4.7, @webext-core/messaging 4.0.1, shadcn 4.23.0, eslint-plugin-better-tailwindcss 4.10.0, fake-indexeddb 6.2.7 behave like the tested pins | Standard Stack | Low; mitigated by exact pins |
| A2 | `wxt dev` (HMR, dev-mode CSP) works with the offscreen page and module Worker; I only ran production-style builds (`wxt build`, `--mode e2e`) | Pattern 2 | Developer-experience only; verification uses built output |
| A3 | Playwright macOS screenshot baselines are stable between runs on the same machine (I wrote baselines, did not re-compare) | Pitfall 15 | Flaky visual tests; plan must run the suite twice before committing baselines |
| A4 | Rendering the pickaxe SVG to the four icon PNGs with a Playwright script (`page.screenshot({omitBackground:true})`) is adequate; not tried | Project Structure | Minor; fallback is `@wxt-dev/auto-icons` or any SVG-to-PNG CLI |
| A5 | Folding apostrophes in `processTerm` is desirable (`dont` -> `don't`) | Pitfall 5 | Cosmetic search nuance |
| A6 | Chrome 156 (Chrome for Testing) behaviour matches current Chrome stable for offscreen/Worker/getContexts | all | Low; the APIs used are stable since Chrome 109-116 |
| A7 | Page-side Dexie browse (not `engine.browse()` from the Worker) is acceptable to the user, since CONTEXT says "the search Worker returns ordered ids" for "newest-first list and search results" | Pattern 4/6, Open Q 3 | Planner may need to route browse through the Worker instead (costs: unavailable while the index builds, JSON transfer) |
| A8 | Web Store accepts the `offscreen` permission with the `WORKERS` reason and the justification string used (Phase 7 concern) | Pattern 2 | Resubmission risk later |
| A9 | The 50k figures extrapolate the 10k design well enough for Phase 3 planning (single-letter query 198 ms round trip at 50k; Dexie `primaryKeys()` browse 497 ms at 50k) | Pattern 4 | Phase 6 must revisit browse at 50k (engine-held sorted ids avoid the IDB cursor) |

## Open Questions (RESOLVED)

1. **Stemming / substring behaviour vs the sketch.** RESOLVED: light stemming in the shared tokenizer (01-CONTEXT.md, Post-research decisions).
   - What we know: decided tuning (prefix + fuzzy, no stemmer) does not match `agency` to `agencies` or `pricing` to `priced`; the sketch demo did. SRCH-01 only requires prefix and typo tolerance. Phase 3's semantic leg covers morphology.
   - What's unclear: whether the user expects sketch-level leniency in Phase 1.
   - Recommendation: ship as decided; if desired, a 5-line suffix-stripping `processTerm` in the shared tokenizer is the only place to change (it must apply to both index and highlight). Raise as a one-line question at plan review, default "no stemming".
2. **Amend UI-SPEC Enforcement for `components/ui/**`.** RESOLVED: scoped amendment recorded in 01-UI-SPEC.md Enforcement and 01-CONTEXT.md.
   - What we know: the ban on arbitrary values cannot apply to shadcn-generated files (Pitfall 2).
   - Recommendation: record the scoped override as a deliberate spec amendment in plan 1 (planner should not re-open it). The user said "a component styled outside shadcn/ui tokens fails the lint check"; app components do.
3. **Browse path (Dexie vs Worker).** RESOLVED: page-side Dexie browse; Worker `browse()` still built and tested (01-CONTEXT.md).
   - What we know: UI-SPEC says "Empty query: browse mode ... no engine call needed" and requires browse to stay usable while the index builds; CONTEXT says the Worker returns ordered ids. Dexie browse is 51 ms at 10k, 497 ms at 50k.
   - Recommendation: Phase 1 page uses Dexie `orderBy('sortDate').reverse().primaryKeys()` in `useLiveQuery`; implement and unit-test `SearchEngine.browse()` anyway for Phase 4 and 50k. Confirm at plan review.
4. **Where does `meta.seq` live relative to the UI-SPEC data model?** RESOLVED: keep a `meta` key/value store in the v1 schema (01-CONTEXT.md, Claude's Discretion). It is an extra `meta` table (key/value). Needed for index-lag detection; small, Phase 2 can swap it for a per-item change feed.
5. **10k generator vocabulary.** RESOLVED: generator uses a vocabulary of a few hundred words (Claude's Discretion). Not tested for realism; the spike vocabulary is about 90 words (so result sets were huge, a worst case). A richer vocabulary only makes searches faster. Use at least a few hundred words so rare-term and no-match queries are testable.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node.js | build/test | yes | 24.22.2 | - |
| pnpm | package manager | yes | 10.34.9 | - |
| Chrome for Testing via Playwright | E2E/screenshots/perf | yes (installed this session) | chromium_headless_shell-1248 / Chrome 156.0.8078.4 for Playwright 1.64.1 | `npx playwright install chromium` |
| System Chrome/Chromium on PATH | not needed | no | - | Playwright's bundled one |
| Network (npm, shadcn registry) | install, `shadcn add` | yes | - | - |
| macOS | screenshot baselines | yes (Darwin 25.6.0) | - | Linux baselines deferred by CONTEXT |

No missing blocking dependencies. pnpm 10 did not require `onlyBuiltDependencies` for this stack in the spike (installs and builds ran clean; not exhaustively checked, A-level).

## Validation Architecture

> `.planning/config.json` has `workflow.nyquist_validation: false`. This section is included anyway because the orchestrator's request item 9 explicitly asks for it.

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest 5.0.5 (+ `WxtVitest()`, fake-indexeddb 6.2.6) for unit; Playwright 1.64.1 (+ @axe-core/playwright 4.14.0) for E2E |
| Config files | `vitest.config.ts` (`plugins:[WxtVitest()]`, `test.setupFiles:['fake-indexeddb/auto']`, `include:['tests/**/*.test.ts']`), `playwright.config.ts` (`projects:[{name:'chromium'}]`, `workers:1`, `expect.toHaveScreenshot.animations:'disabled'`) |
| Quick run command | `pnpm check` = `pnpm lint && pnpm typecheck && pnpm test` (verified pieces: `eslint .`, `tsc --noEmit`, `vitest run`: 4 tests in about 2 s) |
| Full suite command | `pnpm check && pnpm build && node scripts/assert-no-kitchen-sink.mjs && pnpm e2e` where `e2e` = `wxt build --mode e2e && playwright test` |

Suggested scripts: `postinstall: wxt prepare`, `dev: wxt`, `build: wxt build`, `build:e2e: wxt build --mode e2e`, `lint: eslint .`, `typecheck: tsc --noEmit`, `test: vitest run`, `check: pnpm lint && pnpm typecheck && pnpm test`, `e2e: pnpm build:e2e && playwright test`, `e2e:update: pnpm build:e2e && playwright test --update-snapshots`.

### Phase Requirements -> Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| SRCH-01 | prefix, typo (4+ chars), AND, field boosts, diacritics, no fuzzy under 4 chars, matched terms incl. expanded prefix/fuzzy | unit | `vitest run tests/engine.test.ts` | Wave 0 |
| SRCH-01 | Worker + messaging end to end: typing returns ranked rows in the full page | e2e | `playwright test e2e/smoke.spec.ts -g "search"` | Wave 0 |
| SRCH-06 | snippet window rule (start unless first match beyond 64 chars; leading `…`; about 40 chars before the match), highlight splitting equals index tokenization (`don't`, `node.js`, `C++`, `$100`, `café`), `rel()` date labels (today / yesterday / N days ago / N weeks ago / `Mon YYYY`), Posted/Saved label | unit | `vitest run tests/snippet.test.ts tests/highlight.test.ts tests/dates.test.ts` | Wave 0 |
| SRCH-06 | row anatomy, `<mark>` rendering, click opens `/app.html#/sample/{id}` in a new tab | e2e | `playwright test e2e/smoke.spec.ts -g "result row"` | Wave 0 |
| VIEW-01 | browse newest first (ids ordered by `sortDate` desc), `engine.browse()` parity | unit | `vitest run tests/db.test.ts tests/engine.test.ts` | Wave 0 |
| VIEW-01 | 10k scroll: zero long tasks, DOM rows under 40, p95 frame under 20 ms | e2e perf | `playwright test e2e/perf.spec.ts` | Wave 0 |
| SET-03 | theme choice persists, `.dark` applied before first paint (reload with stored `dark`), `system` follows `prefers-color-scheme`, every screen (sample page, kitchen sink) follows | e2e | `playwright test e2e/smoke.spec.ts -g "theme"` | Wave 0 |
| SET-04 | off-system fixture fails lint, compliant passes; shadcn ui files pass the scoped rules; `pnpm lint` green on repo | unit (ESLint API) + gate | `vitest run tests/lint-rule.test.ts`; `pnpm lint` | Wave 0 |
| SET-04 | kitchen sink renders every inventory component in light/dark: screenshots + axe zero violations + computed font sizes in {12,14,16} and weights in {400,600} | e2e | `playwright test e2e/sink.spec.ts` | Wave 0 |
| LNCH-01 | generator determinism (same seed -> identical ids/text), 10k and 50k counts, platform/dateKind distribution, edge items present, standard 40 library counts (10 X, 11 Reddit, 10 YouTube, 9 LinkedIn; 38 saved, 2 posted), `isDemo` 0/1, id namespace | unit | `vitest run tests/generator.test.ts tests/standard-library.test.ts` | Wave 0 |
| LNCH-01 | first run -> `Load sample library` -> 40 items browse; Switch off removes only `isDemo` items, toast, first-run returns; seeding atomic | e2e | `playwright test e2e/smoke.spec.ts -g "demo"` | Wave 0 |
| infra | Dexie `versionchange` leaves default handler intact; schema upgrade from another connection does not block; `isDemo` index counts | unit (+ one e2e) | `vitest run tests/db.test.ts`; e2e `-g "versionchange"` | Wave 0 |
| infra | production build has no `kitchen-sink.html`, has `offscreen.html`, `app.html`, `theme-init.js`, the worker asset | build assertion | `pnpm build && node scripts/assert-build.mjs` | Wave 0 |
| infra | offscreen created exactly once under concurrent `offscreen.ensure`; reload page re-ensures | e2e | `playwright test e2e/smoke.spec.ts -g "offscreen"` | Wave 0 |

### Sampling Rate
- **Per task commit:** `pnpm check` (about 5-10 s once configured).
- **Per wave merge:** `pnpm check && pnpm e2e` (build about 1 s, E2E dominated by Chromium launch and 10k seeding).
- **Phase gate:** full suite green, screenshots re-run a second time without `--update-snapshots`, then `/gsd-verify-work` (human_needed items: the UI-SPEC backstops).

### Wave 0 Gaps
- [ ] Everything: the repo is greenfield. `package.json`, `vitest.config.ts`, `playwright.config.ts`, `eslint.config.js`, `tsconfig.json`, `.nvmrc`, `.gitignore`, `scripts/assert-build.mjs`, and every test file above.
- [ ] `npx playwright install chromium` (one-time per Playwright version).
- [ ] Framework install commands: see Installation.

## Security Domain

> `security_enforcement` is enabled (absent/true), ASVS level 1, block on high.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | No accounts, no network in Phase 1 |
| V3 Session Management | no | - |
| V4 Access Control | yes (extension messaging) | In the offscreen/SW handlers verify `sender.id === browser.runtime.id` (the `@webext-core/messaging` handler receives `sender`); no `externally_connectable`, no `onMessageExternal`; no content scripts exist, so only extension pages can reach the handlers |
| V5 Input Validation | yes | Treat `query` and `queryId` as untrusted strings/numbers at the offscreen boundary (type-check, length-cap the query, e.g. 500 chars); never `dangerouslySetInnerHTML`; build `<mark>` nodes from split text; validate any future item `url` is `https:` before rendering an anchor (demo URLs are same-extension paths) |
| V6 Cryptography | no | Nothing encrypted or hashed; do not add any |
| V10/V14 (CSP / config) | yes | Keep the default MV3 `extension_pages` CSP (no `unsafe-eval`, no remote scripts); no `host_permissions`, no content scripts, no `web_accessible_resources`; fonts and thumbnails bundled; `theme-init.js` is an external file (no inline script) |

### Known Threat Patterns for this stack
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| XSS via highlighted snippet from item text | Tampering/EoP | Render matches as React elements, never HTML strings (the sketch's `hl()` returned an HTML string; do not port that) |
| `javascript:`/foreign URL in `item.url` (future connectors; demo data is trusted) | Spoofing/EoP | `rel="noopener noreferrer"`, scheme allow-list helper `safeHref()` introduced now so Phase 2 inherits it; demo items use `/app.html#/sample/{encoded id}` |
| Message spoofing between extension contexts | Spoofing | Sender id check; disjoint message types; no external messaging |
| Overly broad permissions | EoP | Only `offscreen`, `storage`, `unlimitedStorage`; each justified (WORKERS reason; theme/settings; IndexedDB without eviction) |
| Remote code / CDN assets | Tampering | Local fonts, local worker bundle, no `wasmPaths` yet (Phase 3) |
| Demo data containing real people/PII | Information disclosure | All fictional by UI-SPEC contract |

## Project Constraints (from CLAUDE.md)

Extracted from `./.claude/CLAUDE.md` (treated as locked):
- Chrome desktop, Manifest V3; privacy: all data on-device, no Diggit servers/accounts/analytics/tracking; read-only against platforms.
- Performance: search feels instant with 10k+ items.
- UI consistency: shadcn/ui is the only component and token system; no off-system styling.
- Stack pins: WXT on Vite, React 19 + **TypeScript 6.0 pinned**, Tailwind 4 + shadcn/ui, MiniSearch, Dexie, pnpm on Node 24 LTS; Base UI base; `cmdk` not used in Phase 1.
- `prettier-plugin-tailwindcss` must NOT be added (ESLint owns class order); no remote fonts/CDN/analytics; no `<all_urls>` host permission; `unlimitedStorage` for storage; shadcn `add` re-runs overwrite local edits to `components/ui` (customize via tokens or wrappers).
- Kitchen-sink page (unlisted WXT HTML entrypoint excluded from production builds) with Playwright screenshot tests; baselines on one fixed OS.
- Testing layout: Vitest 5 + `WxtVitest()` + fake-indexeddb for plain-Node logic tests; Playwright `launchPersistentContext` with `channel:'chromium'`; avoid jsdom component tests for overlays.
- GSD workflow enforcement: file changes only through a GSD command (`/gsd-execute-phase` for this phase's work).
- Project skills: `sketch-findings-diggit` (design decisions; already folded into UI-SPEC) and `shadcn` (rules: `cn()`, `gap-*` not `space-*`, `size-*`, no sizing classes on icons inside components, `Empty`/`Skeleton`/`Alert`/`Badge` instead of custom markup, Base UI `render` not `asChild`, `toast` not Sonner, full `Card` composition). Note these shadcn rules overlap the lint: `space-x/y-*` is not currently linted; consider adding it to the restricted-classes list (`(^|:)space-[xy]-`).

## Suggested Plan Decomposition (coarse granularity, 4 plans)

1. **Foundation and enforcement:** repo scaffold (WXT config, tsconfig paths, scripts, `.nvmrc`), shadcn init workaround + 14 components + token block + Inter latin `@font-face` + radius edit, ESLint config + lint-rule Vitest test, Vitest/Playwright config, kitchen-sink skeleton with computed-style assertions, production-build assertion, consolidated dependency `checkpoint:human-verify`, Component Inventory provenance (UI-SPEC open item 15). Requirements: SET-04.
2. **Data and search service:** Dexie schema/db module/seed/`meta.seq`, generator + 40-item standard library + thumbs, `SearchEngine`/`KeywordEngine`, shared tokenizer, snippet/highlight/date helpers, Worker + offscreen bridge + background (ensure/openApp), messaging protocol, Vitest suites. Requirements: SRCH-01, LNCH-01 (data side).
3. **Screens:** theme control + init script, Header/DemoSwitch/SearchField/StatusLine/ResultList/ResultRow/StateMessage/SkeletonRow/PickaxeMark/SampleItemView/ErrorState, `useSearch` with queryId + seq handling, toast, keyboard model, icons. Requirements: SRCH-06, VIEW-01, SET-03, LNCH-01.
4. **E2E verification:** Playwright smoke, offscreen/versionchange checks, kitchen-sink screenshots (light/dark/narrow/reduced-motion) run twice, axe, 10k scroll trace. Closes all success criteria.

## Sources

### Primary (HIGH confidence)
- First-party spike, this session (scratch dir `/tmp/spike`, not committed): WXT 0.21.5 + Vite 8.3.5 + React 19.3.1 + Dexie 4.4.6 + MiniSearch 7.2.0 + Tailwind 4.3.3 + shadcn 4.22.1 + Playwright 1.64.1 on Node 24.22.2 / macOS. Covers: offscreen creation and single-flight, module Worker bundling, cross-context `liveQuery`, `versionchange`, cold-start and query timings (10k/50k), virtualized scroll trace, theme-init under MV3 CSP, kitchen-sink exclusion, shadcn init workaround, ESLint rule behaviour, computed styles, axe, Vitest suites.
- `npm view` (2026-10-31) for all versions; `gsd-tools query package-legitimacy check` for the audit table.
- Source reads: `node_modules/@webext-core/messaging/dist/{index.mjs,generic-*.mjs}`; `node_modules/dexie/dist/dexie.mjs` (versionchange handler lines 5942-5950, `reverseStoppableEventChain` line 547); `node_modules/wxt/dist/types.d.mts` (`filterEntrypoints`, `skipped`), `wxt/dist/internal/{find-entrypoints,manifest}.mjs` (include/exclude by browser only; icon discovery regexes); `@shadcn/registry@0.2.0` dist (framework detection globs); minisearch `dist/es/index.js` line 2002 (`SPACE_OR_PUNCTUATION = /[\n\r\p{Z}\p{P}]+/u`); `@base-ui/react/toast/provider/ToastProvider.d.ts` (`limit`, `timeout`).
- Project inputs: `.planning/phases/01-.../01-CONTEXT.md`, `01-UI-SPEC.md`, `.planning/{REQUIREMENTS,ROADMAP,STATE}.md`, `.claude/CLAUDE.md`, `.planning/research/{STACK,ARCHITECTURE,PITFALLS}.md`, `.claude/skills/sketch-findings-diggit/sources/002-result-row-density/data.js` (fields `p, author, ctx, title, text, date, kind, url`; `const PL = { x: 'X', reddit: 'Reddit', youtube: 'YouTube', linkedin: 'LinkedIn' };`; 40 item rows; `rel()` and `snippet()` helpers).

### Secondary (MEDIUM confidence)
- https://wxt.dev/guide/essentials/entrypoints.html (unlisted pages `entrypoints/{name}/index.html` -> `/{name}.html`; `manifest.include/exclude` meta tags are per browser)
- https://github.com/schoero/eslint-plugin-better-tailwindcss docs for `no-restricted-classes` (patterns match full class strings including variants; documented arbitrary-value regex)

### Tertiary (LOW confidence)
- None relied upon.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, built and ran on exact pins; newer patch versions untested (A1).
- Architecture: HIGH, offscreen + Worker + messaging + cross-context Dexie reactivity + versionchange all observed working.
- Pitfalls: HIGH, each was hit or measured in the spike; two (A2 `wxt dev`, A3 screenshot stability) are unverified and listed.
- Lint/SET-04: HIGH for the config; MEDIUM that the scoped `components/ui` override satisfies the user's reading of "off-system styling fails lint" (Open Question 2).

**Research date:** 2026-10-31
**Valid until:** 2026-11-30 for versions (fast-moving: shadcn, WXT, TanStack, Base UI release weekly); architecture findings are stable.
