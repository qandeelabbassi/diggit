# Stack Research

**Domain:** Privacy-first Chrome MV3 extension: sync saved items from X / Reddit / YouTube / LinkedIn via logged-in sessions, store on-device, instant hybrid (keyword + semantic) search via page overlay, popup and full extension page
**Researched:** 2026-10-19
**Overall confidence:** HIGH for framework/UI/storage/tooling (versions from the npm registry on 2026-10-19, behavior verified by running spikes); MEDIUM for embedding-model quality ranking (vendor-reported numbers, no in-house eval set yet)

Evidence labels used below: **[TEST]** = I ran it on 2026-10-19 (hardware and method in "Measured Evidence"); **[REG]** = npm/GitHub/Hugging Face registry data fetched 2026-10-19; **[DOCS]** = official docs fetched 2026-10-19; **[WEB]** = web search only (treat as LOW until verified). Per the project's confidence seam, web-only claims are LOW and only reach MEDIUM when cross-checked.

## Verdict on the Proposed Stack (PROJECT.md -> Constraints)

| Proposed | Verdict | Detail |
|----------|---------|--------|
| WXT | **CONFIRMED** (pin `~0.21`) | Most actively maintained option; supports Vite 8; MV3-native; runtime-registered content scripts, iframe/shadow UI helpers, Vitest plugin, zip/publish. Pre-1.0, so pin and read changelogs on bumps. |
| React + TypeScript | **CONFIRMED, with a TypeScript pin** | React 19.3. **Pin TypeScript to 6.0.x, not 7.0.2**: typescript-eslint 8.72 peers `typescript <6.1.0`, so TS 7 breaks the lint gate this project depends on. |
| Tailwind v4 + shadcn/ui as sole system | **CONFIRMED** | Tailwind 4.3.3, shadcn CLI 4.22. Lint enforcement of "tokens only" verified working (config below). |
| Overlay in a **shadow root** | **REPLACE with an extension-origin iframe** | Measured on a hostile host page: the shadow-root overlay leaks every keystroke to the host's capture-phase listeners, leaks `@property` rules into the host `<head>`, and needs font/rem/portal workarounds. The iframe overlay leaked zero keystrokes, needed no workarounds, worked under a strict page CSP, and lets overlay/popup/full page share one React + shadcn codebase. Shadow-root recipe retained as a fallback variant. |
| Orama (hybrid search) | **REPLACE with MiniSearch + flat Float32 vector scan + own RRF** | At 50k items Orama hybrid measured ~280 ms p50 vs ~100 ms for the sum of the replacement's two legs; Orama inserts 2.3x slower, its vector index is a `Map` of per-vector arrays whose JSON persistence converts vectors to `number[]`, and its hybrid fusion is a fixed 0.5/0.5 min-max blend. Keep behind a `SearchEngine` interface so Orama can be swapped back in. |
| Transformers.js in an offscreen document | **CONFIRMED (v4.3.1), WebGPU-first** | Verified end to end in a real MV3 offscreen document. **WebGPU is essential for backfill (about 13x faster than WASM).** Needs explicit `wasm-unsafe-eval` CSP and local `wasmPaths` (default is a CDN, i.e. remote code). |
| IndexedDB via Dexie | **CONFIRMED** (4.4.6) + `unlimitedStorage` | 50k vectors read back in 0.9 s as per-item rows. |

Additional recommendations not in the proposal: Node >= 22.12 (24 LTS) toolchain, pnpm, zod 4 for connector payload validation, on-demand overlay injection via `activeTab` + `scripting` (no `<all_urls>` content script), optional host permission for the embedding API.

## Recommended Stack

### Core Technologies

| Technology | Version | Purpose | Why Recommended | Confidence |
|------------|---------|---------|-----------------|------------|
| Node.js | 24.22 (LTS "Krypton"); minimum 22.12 | Build toolchain | Vite 8 and rolldown require `^20.19 \|\| >=22.12`; Vitest 5 requires `^22.12 \|\| ^24`; `postcss-rem-to-responsive-pixel` (if used) does `require()` of ESM, which only works unflagged on >=22.12 (failed on 22.9 in my run). Pin via `.nvmrc` and `engines`. | HIGH [TEST][REG] |
| WXT | 0.21.4 (`~0.21.4`) | Extension framework (Vite-based) | Published 2026-08-11, repo pushed daily, 10.6k stars; Vite 6/7/8 peer range; `registration: 'runtime'` content scripts, `createIframeUi`/`createShadowRootUi`, `WxtVitest`, fake browser, zip + publish. Plasmo is stale (last npm publish 2025-05-17); CRXJS is a bundler plugin only. | HIGH [REG][TEST] |
| Vite | 8.3.4 | Bundler (Rolldown-based) | WXT officially supports Vite 8 since 0.20.19; built and ran my spike on Vite 8.3.4 + Node 24. Needs Node >=22.12. (First attempt failed only because npm 10 on Node 22.9 skipped the rolldown native binding; a clean install on Node 24/npm 11 fixed it. Use pnpm.) | HIGH [TEST] |
| TypeScript | **6.0.3** (`~6.0.3`) | Language | `typescript-eslint@8.72.0` peer range is `<6.1.0`; TS 7.0.2 (native compiler) is `latest` on npm but unsupported by typescript-eslint. Revisit when typescript-eslint adds TS 7 support. | HIGH [REG] |
| React / React DOM | 19.3.1 | UI | Current; `@wxt-dev/module-react` 1.2.2 (pulls `@vitejs/plugin-react` 6.1.2 on Vite 8). | HIGH [REG] |
| Tailwind CSS + `@tailwindcss/vite` | 4.3.3 | Styling engine | v4 CSS-first config; emits `:root, :host` theme variables; rem values are not an issue inside an extension-origin iframe. | HIGH [REG][TEST] |
| shadcn CLI + components | CLI 4.22.1 (`shadcn init -b base`) | Sole component/token system | Components are repo-owned. **Base UI base (decided 2026-10-29, switched from Radix before any code existed)**: shadcn's default since July 2026, more actively developed, more built-in components; both bases ship every component. `cmdk` (shadcn `Command`) still pulls in `@radix-ui/react-dialog`, which is accepted; revisit replacing `cmdk` with Base UI's combobox in the palette phase. | MEDIUM-HIGH [DOCS] |
| @base-ui/react | 1.9.0 | Primitives | shadcn's default base (July 2026). Use `render` (not `asChild`) for custom triggers. | HIGH [REG][DOCS] |
| cmdk | 1.1.1 (pin exact) | Command palette primitive (shadcn `Command`) | Use with `shouldFilter={false}` because ranking comes from our search engine; cmdk then only provides listbox keyboard navigation and ARIA. Stable but quiet: last push 2025-10-29, an open "Project dead?" issue (Jul 2026). Because the shadcn wrapper is repo-owned, replacing cmdk later is a contained change. | MEDIUM [REG] |

### Search and ML

| Technology | Version | Purpose | Why Recommended | Confidence |
|------------|---------|---------|-----------------|------------|
| MiniSearch | 7.2.0 | Keyword leg (BM25+, prefix, fuzzy, field boost, filter) | 0 dependencies, 826 KB unpacked. 50k docs: 4.4 s build, 1.1 s `loadJSON`, p50 50-60 ms for queries matching ~31k docs (worst case), 2 ms for rare terms. Last release 2025-09 (stable, low churn; 6.2k stars). | HIGH [TEST][REG] |
| Own flat vector index | n/a (about 100 lines) | Semantic leg | One contiguous `Float32Array(N*dim)`, exact dot product on L2-normalized vectors: 50k x 384 = 77 MB, 40-46 ms scalar JS on a 2019 laptop (about 8 ms at 10k). Exact (no ANN recall loss), nothing to persist but the matrix. Run in the search worker. | HIGH [TEST] |
| Own RRF fusion | n/a (about 20 lines) | Combine keyword + semantic ranks | Rank-based (k=60) so BM25 and cosine scales never need normalizing; unit-testable; tunable weights per query shape. Orama's built-in hybrid is a fixed 0.5/0.5 min-max blend (read from source). | HIGH [REG] |
| @huggingface/transformers | **4.3.1 (pin exact)** | On-device embeddings | v4 (GA 2026-03-30) has the new WebGPU runtime, ~4x faster BERT embeddings, `ModelRegistry`. Depends on a **dev build** `onnxruntime-web@1.31.0-dev.20260914`: lock the lockfile and never float this package. | HIGH [REG][TEST] |
| Embedding model (default) | `onnx-community/mdbr-leaf-ir-ONNX` (MongoDB LEAF, 23M params, 384-d, 6-layer BERT) | Local embedder | Same architecture and speed as all-MiniLM-L6-v2 but vendor-reported BEIR nDCG@10 **53.55 vs 41.95 (MiniLM) and 51.65 (bge-small)**; Apache-2.0. Ships q8 (23 MB) + fp16 (46 MB). Query prefix `"Represent this sentence for searching relevant passages: "`, documents unprefixed. MEDIUM because the numbers are vendor-reported and the ONNX repo has ~170 downloads/month; decide with the in-house eval set in the embedding phase. | MEDIUM [DOCS][TEST] |
| Embedding model (fallback) | `Xenova/bge-small-en-v1.5` (33M, 384-d; q8 34 MB, fp16 67 MB) | Proven alternative | Widely deployed; no prefix needed for documents, query prefix required. About 1.5-2x slower on WASM than leaf-ir. Use if the eval set shows leaf-ir underperforming. | HIGH [REG][TEST] |
| onnxruntime-web assets | from transformers.js dependency | Inference runtime files | **Only `ort-wasm-simd-threaded.asyncify.mjs` + `.wasm` (about 27 MB) are needed for both WASM and WebGPU execution providers**; removing the plain files changed nothing, removing the asyncify files broke everything. Copy to `public/ort/`. | HIGH [TEST] |

### Storage and Data

| Technology | Version | Purpose | Why Recommended | Confidence |
|------------|---------|---------|-----------------|------------|
| Dexie | 4.4.6 | Source of truth: items, embeddings, sync state, settings | Active (published 2026-10-19), typed schema/migrations, `liveQuery` reacts to writes from other extension contexts. Measured: 50k x 384 vectors written in 2.4 s (per-item rows), read back in 0.9 s; chunked rows read in 0.29 s. | HIGH [TEST][REG] |
| dexie-react-hooks | 4.4.0 | `useLiveQuery` in popup/full page | Sync status and item lists update live without custom plumbing. | HIGH [REG] |
| `unlimitedStorage` permission | n/a | Remove quota and eviction risk | Official docs: removes both quota limit and eviction for extension storage including IndexedDB; no user-facing warning. `navigator.storage.persist()` only guards eviction. Also lifts `chrome.storage.local` from 10 MB. | HIGH [DOCS] |
| zod | 4.6.7 | Validate every connector payload at the boundary | Platform endpoints are undocumented and change without notice; a failed parse becomes the clear per-platform "X changed its response format" status instead of corrupt data. | HIGH [REG] |

### UI Supporting Libraries

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| lucide-react | 1.59.0 | Icons (shadcn default) | Always; import icons individually. |
| class-variance-authority | 0.7.1 | Variants in `components/ui` | Only inside shadcn-owned primitives. |
| tailwind-merge | 3.7.0 | `cn()` helper | Always (shadcn). |
| tw-animate-css | 1.4.0 | shadcn animation utilities | Always (shadcn v4 setup). |
| `@fontsource-variable/*` | latest at install | Bundled web font | Only if a custom font is wanted; never a CDN (remote resource, privacy). System font stack is the zero-cost default. |
| @webext-core/messaging | 4.0.0 | Typed runtime messaging | Typed request/response between SW, offscreen document and extension pages. Keep message types disjoint per receiving context (runtime messages broadcast to every extension context). Use `runtime.connect` ports for streaming progress/results. |
| @wxt-dev/storage (via `wxt/utils/storage`) | 1.3.0 | Small settings / sync-status values | Settings only. Bulk data goes to Dexie. |

### Development Tools

| Tool | Version | Purpose | Notes |
|------|---------|---------|-------|
| pnpm | latest 10.x | Package manager | WXT's default; avoids the npm optional-dependency bug that broke my Vite 8 install on npm 10. |
| ESLint | 10.13.0 | Lint | typescript-eslint 8.72.0 and the Tailwind plugin both peer-support ESLint 10. |
| typescript-eslint | 8.72.0 | TS lint | Requires TypeScript `<6.1.0`. |
| eslint-plugin-better-tailwindcss | 4.9.1 | **Enforce "tokens only"** | `no-unknown-classes`, `no-conflicting-classes`, `no-restricted-classes` (regex). Understands `cn`, `cva`, `clsx`, `twMerge` callees by default. Verified config below. |
| eslint-plugin-react-hooks | 7.1.1 | Hooks rules | Standard. |
| Vitest | 5.0.5 | Unit/integration | `WxtVitest()` plugin gives a fake `browser` (via `@webext-core/fake-browser`), WXT aliases, auto-imports. |
| fake-indexeddb | 6.2.6 | Dexie in unit tests | Search/sync logic tests run in plain Node. |
| Playwright (`@playwright/test`) | 1.64.1 | Extension E2E + screenshot tests | `launchPersistentContext` with `channel: 'chromium'` loads the unpacked extension headless (verified). Branded Chrome 155 is not the target for `--load-extension`. |
| @axe-core/playwright | 4.14.0 | Accessibility checks | Run on the kitchen-sink page and the palette. |
| prettier | 3.9.10 | Formatting | **Do not add `prettier-plugin-tailwindcss`**: it fights the ESLint plugin's class-order rule. Let ESLint own class order. |

## Installation

```bash
# Toolchain: Node 24 LTS (>=22.12), pnpm 10.x
pnpm dlx wxt@0.21.4 init diggit --template react   # or hand-scaffold
pnpm add -E wxt@0.21.4 @wxt-dev/module-react@1.2.2 vite@8.3.4

# Core UI
pnpm add react@19.3.1 react-dom@19.3.1 tailwindcss@4.3.3 @tailwindcss/vite@4.3.3 \
  @base-ui/react@1.9.0 cmdk@1.1.1 lucide-react@1.59.0 class-variance-authority@0.7.1 \
  tailwind-merge@3.7.0 tw-animate-css@1.4.0
pnpm dlx shadcn@4.22.1 init -b base           # then: shadcn add command button input badge ...

# Data + search + ML
pnpm add dexie@4.4.6 dexie-react-hooks@4.4.0 minisearch@7.2.0 zod@4.6.7 @webext-core/messaging@4.0.0
pnpm add -E @huggingface/transformers@4.3.1     # exact pin: pulls a dev onnxruntime-web build

# Dev
pnpm add -D -E typescript@6.0.3
pnpm add -D eslint@10.13.0 typescript-eslint@8.72.0 eslint-plugin-better-tailwindcss@4.9.1 \
  eslint-plugin-react-hooks@7.1.1 prettier@3.9.10 vitest@5.0.5 fake-indexeddb@6.2.6 \
  @playwright/test@1.64.1 @axe-core/playwright@4.14.0
```

## Key Configuration (load-bearing, all verified unless marked)

### 1. Manifest: permissions and CSP

```ts
// wxt.config.ts (manifest portion)
manifest: {
  permissions: ['storage', 'unlimitedStorage', 'alarms', 'offscreen', 'activeTab', 'scripting'],
  host_permissions: [/* the four platforms only, e.g. https://x.com/*, https://*.reddit.com/*, ... */],
  optional_host_permissions: ['https://api.openai.com/*'],   // requested only on opt-in click
  content_security_policy: {
    // REQUIRED: without this the ORT WASM compile is blocked (verified: default CSP failed).
    extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
  },
  web_accessible_resources: [{ resources: ['palette.html'], matches: ['<all_urls>'], use_dynamic_url: true }],
  commands: { 'open-palette': { suggested_key: { default: 'Ctrl+Shift+K', mac: 'Command+Shift+K' }, description: 'Search Diggit' } },
}
```

- Do **not** set `cross_origin_embedder_policy` / `cross_origin_opener_policy` just to get threaded WASM: COEP `require-corp` applies to every extension page and would block cross-origin avatars/thumbnails in the full page. WebGPU does the heavy work; WASM stays single-threaded (see "Embedding runtime").
- The overlay content script is **not** declared in `content_scripts`. The `commands` shortcut grants `activeTab` [DOCS] and the service worker calls `scripting.executeScript` for the runtime-registered WXT content script. No `<all_urls>` host permission, which is the main Web Store review risk. E2E builds add `host_permissions: ['http://localhost/*']` because Playwright cannot simulate the command gesture.
- Shortcut rules [DOCS]: must include Ctrl or Alt, no Ctrl+Alt, max four suggested shortcuts, user can rebind at `chrome://extensions/shortcuts`. `_execute_action` does not fire `onCommand`.
- Restricted pages (chrome://, Web Store): `executeScript` throws, so catch and call `chrome.action.openPopup()` (Chrome 127+ [DOCS]).

### 2. Overlay: extension-origin iframe (replaces shadow root)

```ts
// entrypoints/overlay.content.ts  (registration: 'runtime', injected by the SW after the command)
export default defineContentScript({
  matches: ['<all_urls>'],
  registration: 'runtime',
  async main(ctx) {
    const ui = await createIframeUi(ctx, {
      page: '/palette.html', position: 'overlay', zIndex: 2147483647, anchor: 'body',
      onMount(_wrapper, iframe) { iframe.style.cssText = 'width:100vw;height:100vh;border:0;background:transparent'; },
    });
    ui.mount();
  },
});
```

`palette.html` is a normal WXT HTML entrypoint rendering the same `<Palette />` component and the same `style.css` used by the popup and the full page. Measured on a hostile fixture (`html{font-size:10px}`, `*{letter-spacing:3px}`, `input{border:5px solid green!important}`, serif body) with a strict page CSP (`default-src 'none'; frame-src 'none'`):

| | Shadow-root overlay | Iframe overlay |
|---|---|---|
| Palette width / font size / input font size | 640 / 16 / 18 px (needs rem->px plugin) | 640 / 16 / 18 px (nothing needed) |
| Host window-capture `keydown` listener saw typed `j k / ?` | **yes, all 4** (even with WXT `isolateEvents`) | **no (0)** |
| Host-page `<head>` polluted | **yes: `@property --tw-*` injected by WXT** (WXT issue #1955, open) | no |
| Input font | falls back to `Times` after WXT's `all: initial` (needs explicit `font-sans`) | correct |
| Works under page `frame-src 'none'` CSP | n/a | **yes** |
| Cold open (executeScript to focused input) | n/a | 78-193 ms (Intel i7-9750H) |
| Radix portals, `@font-face`, `@property`, rem, `.dark` | each needs a workaround | work as in any normal page |

Why keystroke leakage matters: a page script can log what the user types into a private search box. The typed text is the user's private memory of their own saved items. The shadow-root approach cannot fully close this (events are composed; page capture listeners run first).

Iframe costs and mitigations: (a) `web_accessible_resources` makes the extension detectable; `use_dynamic_url: true` makes the URL per-session unguessable. (b) Transparent iframe backgrounds can turn opaque when the host declares a different `color-scheme`; test on a `color-scheme: dark` host. (c) Keep the iframe alive after first open for instant re-open; remove it after idle/navigation. (d) Untested: pages that send `Cross-Origin-Embedder-Policy: require-corp` may refuse the frame; the popup fallback covers it. (e) Idempotent injection: toggle if already present.

**Fallback variant (only if the shadow-root decision is kept):** `createShadowRootUi` with `cssInjectionMode: 'ui'`; PostCSS that strips Tailwind's `@property` blocks into `:host` default declarations (Viget gist technique) to stop host pollution; `postcss-rem-to-responsive-pixel@7.0.8` with `{ rootValue: 16, propList: ['*'], transformUnit: 'px' }` (verified working: `--spacing:4px`, `--text-base:16px`, Node >=22.12 only); `font-sans` on the root wrapper; tokens declared on `:root, :host` (Tailwind 4.3.3 already emits this); `Command` rendered inline, no Dialog/Popover/Select in the overlay; a closed shadow root plus honest privacy disclosure of residual keystroke visibility.

### 3. Embedding runtime (verified inside a real MV3 offscreen document, Chrome 156 headless shell)

```ts
// embed.worker.ts (spawned by the offscreen document, reason: 'WORKERS')
import { pipeline, env } from '@huggingface/transformers';
env.allowRemoteModels = false;                       // nothing leaves the device, no remote weights
env.allowLocalModels = true;
env.localModelPath = chrome.runtime.getURL('models/');
env.useWasmCache = false;                            // avoid blob: script URLs under MV3 CSP
env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('ort/'); // DEFAULT IS cdn.jsdelivr.net = remote code (rejected by MV3)
const gpu = !!(await navigator.gpu?.requestAdapter());
const extractor = await pipeline('feature-extraction', 'onnx-community/mdbr-leaf-ir-ONNX',
  gpu ? { device: 'webgpu', dtype: 'fp16' } : { device: 'wasm', dtype: 'q8' });
```

- **Ship model and runtime inside the package** (no download step, works offline, matches "nothing leaves the browser", no `huggingface.co` host permission): ORT asyncify mjs+wasm 27 MB + leaf-ir q8 23 MB + fp16 46 MB = about 96 MB. (bge-small variant: about 128 MB.) The Chrome Web Store package-size limit is not stated in the docs I could fetch (LOW; the often-cited 2 GB figure is unverified); keep the package under about 150 MB for install UX regardless.
- Weights are data, not code, so bundling is policy-safe; the MV3 "no remotely hosted code" rule is what forces local `wasmPaths`.
- **Run inference in a dedicated Worker inside the offscreen document**, not on the offscreen main thread (ORT runs on the calling thread; a 32-doc batch would block search messages). Tested on the offscreen main thread only; the Worker placement is the first thing to confirm in the embedding phase.
- Feature-detect WebGPU, fall back to WASM q8. fp16 (GPU) and q8 (WASM) produce slightly different vectors; store `embedderId = modelId + dtypeFamily` with every vector, verify retrieval overlap in the eval set, and never mix embedder spaces in one index (re-embed on change).
- Backfill must be progressive and resumable: keyword search works from item 1; semantic coverage grows (show "semantic index N%"). Sort by length and bucket batches to cut padding. Query embedding gets priority over backfill batches (smaller batches while the user is typing).
- WASM fallback without COEP: if threads are wanted later, spawn N single-thread workers rather than enabling SharedArrayBuffer (untested; MEDIUM).

### 4. Search engine layout (inside the offscreen document's search worker)

```ts
// RRF over two ranked lists; k = 60. Keyword leg returns immediately, semantic leg merges when the query embedding returns.
function rrf(lists: string[][], weights = [1, 1], k = 60) {
  const s = new Map<string, number>();
  lists.forEach((ids, li) => ids.forEach((id, rank) => s.set(id, (s.get(id) ?? 0) + weights[li] / (k + rank + 1))));
  return [...s].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}
```

- Index persistence: Dexie holds items and embeddings (per-item rows, `Float32Array` binary, tagged with `embedderId`). Search structures are derived and rebuildable: on offscreen start, load the MiniSearch JSON snapshot (1.1 s for 50k) and the vector matrix (0.9 s), replay changes since the snapshot sequence; fall back to a full rebuild (4.4 s keyword) when the schema/embedder version changes. Do not make a single serialized blob the source of truth.
- Filters (platform, date) are applied as MiniSearch `filter` callbacks and as a bitmask over the vector scan; keep `platform` and `savedAt` as stored fields.
- Add a similarity floor on the semantic leg (calibrate with the eval set) so unrelated queries do not return "nearest garbage".
- Optional later optimizations if needed: int8-quantized matrix (4x less memory, faster scan), scan in a `SharedArrayBuffer`-free worker with top-K heap. Not needed at 50k.

### 5. Background scheduling and lifetimes [DOCS]

- Service worker: 30 s idle timeout; any event or extension API call resets it; a single request longer than 5 minutes, or a `fetch()` response taking over 30 s, kills it. Chrome 109+: messages from an offscreen document reset timers; Chrome 114+: long-lived ports keep it alive; Chrome 116+: open WebSockets do.
- `chrome.alarms`: minimum period 30 s (Chrome 120+); `persistAcrossSessions` (Chrome 150+, default true in Chrome, set it explicitly). On every SW start, verify the sync alarm exists and recreate if missing. Alarms do not wake a sleeping machine; missed alarms fire on wake.
- Pattern: alarm (e.g. every 30-60 min) -> SW picks the next due connector -> runs small resumable steps persisted to Dexie after each page of results (cursor/checkpoint), so SW termination mid-backfill loses at most one page. Throttle and back off per platform. Heavy work (embedding) lives in the offscreen document, which has no lifetime limit except `AUDIO_PLAYBACK` [DOCS]; only `chrome.runtime` is available there, so it cannot use alarms or storage APIs directly.
- Only one offscreen document per extension at a time; create on demand and check `runtime.getContexts` first. IndexedDB is shared across SW, extension pages and the offscreen document (same origin); content scripts cannot reach it (they see the host page's storage), which is another reason the overlay is an extension-origin iframe that messages the offscreen search worker.
- `chrome.storage.session` and in-memory state are lost on SW restart; keep no required state there.

### 6. Optional user-supplied embedding key (OpenAI etc.)

- Call only from the SW/offscreen worker (extension origin). Extension pages and service workers reach remote hosts granted by host permissions; content scripts stay under the page's same-origin policy and must never see the key or call the API [DOCS].
- Declare `optional_host_permissions: ['https://api.openai.com/*']` and call `chrome.permissions.request` from the click handler of the opt-in toggle (needs a user gesture [DOCS]). No install-time warning, and the permission can be revoked.
- Store the key in `chrome.storage.local` (via WXT `storage`) and call `chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })` at SW start: `storage.local` is **exposed to content scripts by default** [DOCS]. Never `storage.sync` (it would upload the key to the Google account). Do not log request headers; scrub `Authorization` from any diagnostics export.
- Use a 40-line `fetch` wrapper to `POST https://api.openai.com/v1/embeddings` with `model: 'text-embedding-3-small'` and `dimensions: 512` (v3 models support `dimensions` [DOCS]); batch about 100 inputs, retry 429/5xx with jittered backoff, support abort. Do **not** use the official `openai` SDK (7.39.0): it gates browser use behind `dangerouslyAllowBrowser` and adds weight for one endpoint.
- Index partition keyed by `embedderId = openai:text-embedding-3-small:512`. Switching provider re-embeds everything with a progress UI and a rough cost estimate (50k items at about 80 tokens is about 4M tokens, a few cents at current small-model pricing; confirm pricing at implementation time, the docs page I fetched did not list per-token rates). Queries must be embedded by the same provider.
- Web Store User Data policy expects prominent in-product disclosure and consent before item text leaves the device, plus a matching privacy-policy statement (from policy knowledge, MEDIUM; verify at submission). The settings UI copy and the privacy policy must say plainly that item text is sent to the chosen provider.

### 7. Tailwind + shadcn "no drift" enforcement (verified: 7 intended violations all flagged, compliant lines not)

```js
// eslint.config.mjs (excerpt). Strict everywhere except shadcn-owned primitives.
import tseslint from 'typescript-eslint';
import bt from 'eslint-plugin-better-tailwindcss';
export default tseslint.config(
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/components/ui/**'],            // shadcn primitives may use data-[state=...] / [&_svg] etc.
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { 'better-tailwindcss': bt },
    settings: { 'better-tailwindcss': { entryPoint: 'src/assets/style.css' } },  // Tailwind v4 CSS entry
    rules: {
      'better-tailwindcss/no-unknown-classes': 'error',
      'better-tailwindcss/no-conflicting-classes': 'error',
      'better-tailwindcss/no-restricted-classes': ['error', { restrict: [
        { pattern: '^.*-\\[.+\\]$', message: 'Arbitrary values are banned: use a token or scale utility.' },
        { pattern: '^!.+|.+!$', message: 'No !important utilities.' },
        { pattern: '^(?:[a-z-]+:)*(?:bg|text|border|ring|fill|stroke|from|via|to|outline|divide|decoration|accent|caret|shadow)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone|black|white)(?:-\\d+)?(?:/\\d+)?$',
          message: 'Raw palette colors are banned: use semantic tokens (bg-background, text-muted-foreground, ...).' },
      ] }],
      'no-restricted-syntax': ['error', { selector: "JSXAttribute[name.name='style']", message: 'Inline style is banned; use token classes.' }],
    },
  },
  { files: ['src/components/ui/**/*.tsx'], plugins: { 'better-tailwindcss': bt },
    settings: { 'better-tailwindcss': { entryPoint: 'src/assets/style.css' } },
    rules: { 'better-tailwindcss/no-unknown-classes': 'error' } },
);
```

- Important: in Tailwind v4 every arbitrary value is "known", so `no-unknown-classes` alone does **not** catch `w-[317px]`; the `no-restricted-classes` regex does. `cn('mt-[3px]')` calls are linted too (verified).
- `shadcn add` re-run overwrites local edits to `components/ui`; keep customizations in tokens (`style.css`) or wrapper components, and review diffs when re-adding.
- Add a kitchen-sink page (unlisted WXT HTML entrypoint, excluded from production builds via the `entrypoints:resolved` hook or `filterEntrypoints`) rendering every primitive in light and dark; Playwright screenshot tests run against it and against the palette inside a hostile-CSS fixture page.
- Fonts: bundle locally (`@fontsource-variable/*`) or use the system stack; no Google Fonts CDN.

### 8. Testing layout

- **Vitest 5 (+ `WxtVitest()`, fake-indexeddb)**: RRF fusion, tokenization/filters, connector parsers against recorded JSON fixtures validated by zod (contract tests), sync state machine and backoff, embedder-space migration logic. Prefer these plain-Node tests over jsdom component tests (Radix in jsdom is flaky).
- **Playwright 1.64 E2E**: `launchPersistentContext(dir, { channel: 'chromium', headless: true, args: ['--disable-extensions-except=…', '--load-extension=…'] })` against `.output/chrome-mv3` (verified: SW appears, offscreen document created, WebGPU adapter available in headless). Trigger the overlay by calling an exposed test hook in the SW (`serviceWorker.evaluate`) because keyboard `commands` cannot be simulated. Host fixtures: hostile-CSS page, strict-CSP page, `color-scheme: dark` page, page with global hotkeys.
- **Screenshot tests**: `toHaveScreenshot` on `chrome-extension://<id>/popup.html`, the full page, the kitchen sink, and the overlay frame; run baselines on one fixed OS/container (Linux CI image), animations disabled, bundled fonts only.
- **Connector E2E**: fixture HTTP server replaying recorded platform responses; never hit real platforms from CI. Live smoke tests are manual with a throwaway account.
- **Search quality eval**: a labelled set of half-memory queries (about 50-100) over a synthetic or public corpus, scored recall@5/10 and MRR; used to pick leaf-ir vs bge-small, tune RRF weights and the similarity floor.

## Measured Evidence

Hardware: 2019 MacBook Pro, Intel i7-9750H (6 cores), 16 GB, AMD RDNA1 dGPU (WebGPU adapter `amd/rdna-1`). Search benchmarks: Node 22.9. Browser tests: Playwright 1.64.1 with branded Chrome 155 in headless mode (page benchmarks) and Chromium headless-shell 156 (extension tests). Synthetic data: 50,000 documents of 30-70 words, 384-d random unit vectors. **Benchmark queries deliberately match ~31k documents (heavy worst case)**; rare-term queries are about 2 ms. A 2019 Intel laptop is a conservative baseline; real-user hardware spans slower integrated GPUs and faster Apple Silicon. Re-run on target hardware in the search phase.

| Measurement (50k items unless noted) | Result |
|---|---|
| MiniSearch `addAll` / `toJSON` (29.1 MB) / `loadJSON` | 4.4 s / 1.7 s / 1.06 s |
| MiniSearch query, prefix+fuzzy 0.2, ~31k hits / AND no-fuzzy / rare term | p50 50-60 ms / 51 ms / 2.3 ms |
| Flat Float32 dot-product scan, 384-d (77 MB matrix) | p50 40-46 ms (about 8 ms expected at 10k) |
| Orama 3.1.18: insert with vectors / full-text / vector / hybrid | 9.9 s / p50 160 ms / 86 ms / **281 ms** |
| Orama gotcha | rejected `Float32Array` subarray views ("384-dimensional ... but got 384-dimensional"); plain arrays needed; JSON persistence converts vectors to `number[]`; GitHub issues on slow/large persist/restore (#932, #851) |
| Embeddings, WASM q8, single thread (page, 32/batch) | MiniLM-L6 19/s; leaf-ir 20/s; bge-small 8/s (4 threads: 31/s and 34/s) |
| Embeddings, WebGPU fp16 (page) | MiniLM-L6 275/s; leaf-ir 279/s; bge-small 224/s |
| **Inside a real MV3 offscreen document** | WASM q8 30-37 docs/s; **WebGPU fp16 384-403 docs/s** |
| Single query embedding latency | 10-15 ms WASM (6-layer models), 15-20 ms WebGPU; bge-small 28-51 ms |
| Backfill estimate | 50k items: about 2-3 min WebGPU vs about 25-45 min WASM; 10k: about 30 s vs about 5-9 min |
| Model cold start (load + first inference) | about 0.6-1.9 s |
| Dexie: write 50k x 384 vectors / read all (per-item rows) / read all (1000-vector chunks) | 2.4 s / 0.9 s / 0.29 s; extension-origin quota reported 10.9 GB |
| Overlay shadow root vs iframe | see table in section 2 |

## Alternatives Considered

| Recommended | Alternative | When to Use Alternative |
|-------------|-------------|-------------------------|
| WXT | CRXJS 3.0.0 (published 2026-09-24, Vite plugin, "freshly revived") | If you want zero framework opinions and only a manifest-driven Vite plugin; you lose runtime content-script/UI helpers, storage, zip/publish, test plugin. |
| WXT | Plasmo 0.90.5 | Do not use: last npm publish 2025-05-17, Parcel-based, widely reported as unmaintained [WEB]. |
| WXT | Extension.js | Not evaluated beyond a search result [WEB, LOW]; smaller ecosystem. |
| MiniSearch + flat vectors + RRF | Orama 3.1.18 | If you prefer one dependency and accept ~3x slower hybrid at 50k and rebuild-on-boot; use at <=10k items only, and still bypass its built-in hybrid fusion. |
| MiniSearch + flat vectors | SQLite-wasm (`@sqlite.org/sqlite-wasm` 3.54.1) + FTS5 + sqlite-vec 0.1.9 | If items grow past about 200k or you want SQL filters; needs a custom WASM build with sqlite-vec, OPFS/SAH-pool worker, heavier toolchain. Not justified at 10k-50k. |
| MiniSearch | FlexSearch 0.8.212 | Faster raw queries but weaker relevance ranking/BM25 control; its docs benchmark is single-text, not our shape. Reconsider only if MiniSearch latency fails on target hardware. |
| Flat scan | HNSW (hnswlib-wasm 0.8.2, voy-search 0.6.3, usearch) | Both WASM libs last published 2023: do not use. ANN only matters beyond about 200k vectors. |
| Dexie | idb 8.0.4 | If you want a thinner wrapper and no `liveQuery`; Dexie's cross-context live queries are worth the 30 KB here. |
| leaf-ir (23M, English) | EmbeddingGemma-300m / -2 (q4 about 195 MB / larger, multilingual, 768-d, MRL to 256) | Optional "high quality / multilingual" download in a later version; too large to bundle, and a runtime download needs a host permission and breaks the zero-network story unless explicit opt-in. EmbeddingGemma 2 is about 740M params with image/audio towers: far too big. |
| leaf-ir | multilingual-e5-small (118 MB q8), granite-embedding-small-english-r2 (52 MB q8; BEIR 50.9, ties bge-small) | Multilingual-e5 if the saved-content corpus is substantially non-English (CJK also needs a different keyword tokenizer). Granite gives no quality edge at twice the size. |
| Transformers.js | Raw onnxruntime-web, or static embeddings (model2vec/potion) | Raw ORT saves little code; static embeddings are tiny and instant on CPU but noticeably weaker retrieval; revisit only as a WASM-only fast path. |
| @webext-core/messaging | trpc-chrome, webext-bridge 6.0.1 (last publish 2024-02) | trpc-chrome if the team already uses tRPC; webext-bridge is stale. |
| Base UI base | Radix (unified `radix-ui` 1.8.1) | Not being deprecated, and already in the bundle via `cmdk`; the original recommendation, reversed on 2026-10-29 in favour of the shadcn default. Choose once: switching after components exist means a migration. |
| TypeScript 6.0.3 | TypeScript 7.0.2 | Once typescript-eslint supports it, or if lint type-info is dropped; the native compiler is a large build-speed win. |

## What NOT to Use

| Avoid | Why | Use Instead |
|-------|-----|-------------|
| Plasmo | Unmaintained since mid-2025 | WXT |
| Shadow-root overlay as the default | Keystroke leakage to host capture listeners, `@property` leaking into host `<head>`, `all: initial` font reset, portals, rem workarounds, all measured | Extension-origin iframe via `createIframeUi` |
| `<all_urls>` declared content script for the overlay | Largest Web Store review risk and a permanent broad-host grant | `commands` + `activeTab` + `scripting` runtime injection |
| Transformers.js with default `wasmPaths` | Default fetches `ort-wasm*.mjs/.wasm` from cdn.jsdelivr.net: remote code, rejected by MV3 and violates "nothing leaves the browser" | Local `wasmPaths` + bundled model, `allowRemoteModels = false` |
| Default MV3 CSP with WASM | ORT compile is blocked ("neither 'wasm-eval' nor 'unsafe-eval' is an allowed source") [TEST] | Explicit `'wasm-unsafe-eval'` in `extension_pages` |
| Running ORT in the service worker | No WebGPU/WASM backend reliably in SW [WEB, issue #787 open]; 30 s idle kill; no persistent model | Offscreen document + Worker |
| `@xenova/transformers` 2.17.2 | Last published 2024-05; superseded by `@huggingface/transformers` | `@huggingface/transformers@4.3.1` |
| `prettier-plugin-tailwindcss` with the ESLint class-order rule | Two tools reordering the same strings | ESLint plugin only |
| COEP/COOP manifest keys for thread support | `require-corp` on all extension pages blocks cross-origin images | Single-thread WASM + WebGPU, or multiple workers |
| `chrome.storage.sync` for anything sensitive (API key) | Uploads to the user's Google account | `storage.local` with `TRUSTED_CONTEXTS` |
| Official `openai` SDK in the extension | Browser use gated behind `dangerouslyAllowBrowser`; unneeded weight | Small `fetch` wrapper |
| Serialized search-index blob as the source of truth | Slow cold start, bricked on schema change, huge when vectors are inside JSON | Dexie as source of truth; index is derived and rebuildable |
| Remote fonts / CDN assets / analytics SDKs | Remote resources and tracking violate product principles and MV3 rules | Bundled assets, no telemetry |
| jsdom component tests for Radix overlays | Flaky focus/portal behavior | Playwright against the kitchen sink |
| Playwright component testing (`@playwright/experimental-ct-react` 1.62.1) | Experimental and lags the main package | Kitchen-sink page + screenshot tests |

## Stack Patterns by Variant

**If WebGPU adapter is missing or blocklisted (many Linux/older machines):**
- Use `device: 'wasm', dtype: 'q8'`; backfill takes tens of minutes for 50k items.
- Because keyword search is instant and semantic coverage is progressive, the product still works; surface "semantic index N%".

**If the corpus turns out heavily non-English:**
- Swap the embedder for `multilingual-e5-small` (118 MB q8) or EmbeddingGemma-300m (optional download), and replace MiniSearch's default tokenizer for CJK. `embedderId` versioning makes this a re-embed, not a rewrite.

**If the user opts into their own API key:**
- Provider interface returns vectors of a different dimension in a separate partition; the flat index is allocated per `embedderId`; local model stays unloaded to save memory.

**If shadow root must stay (PROJECT.md decision is kept):**
- Use the fallback recipe in section 2 and add the hostile-page test as a CI gate; document keystroke visibility in the privacy policy.

**If items exceed about 200k:**
- Move the vector leg to int8 quantization first; consider SQLite-wasm + FTS5 + sqlite-vec only after measuring.

## Version Compatibility

| Package A | Compatible With | Notes |
|-----------|-----------------|-------|
| wxt@0.21.4 | vite `^6.3.4 \|\| ^7 \|\| ^8.0.0-0`, Node >=22, typescript >=5.4, eslint 8.57-10 | Built successfully with Vite 8.3.4 on Node 24.22 [TEST]. |
| @wxt-dev/module-react@1.2.2 | `@vitejs/plugin-react` 4.4 / 5 / 6 | plugin-react 6.1.2 requires Vite 8. |
| vite@8.3.4 | Node `^20.19 \|\| >=22.12` | Fails to load on Node 22.9 [TEST]; also keep rolldown's native binding (use pnpm or npm 11). |
| vitest@5.0.5 | Vite `^6.4 \|\| ^7 \|\| ^8`, Node `^22.12 \|\| ^24` | `@vitest/*` packages must match 5.0.5 exactly. |
| typescript-eslint@8.72.0 | typescript `>=4.8.4 <6.1.0`, eslint 8.57-10 | **Blocks TypeScript 7.** |
| eslint-plugin-better-tailwindcss@4.9.1 | tailwindcss `^3.3 \|\| ^4.1.17`, eslint 7-10 | Needs `settings['better-tailwindcss'].entryPoint` for v4. |
| @tailwindcss/vite@4.3.3 | Vite 5.2 / 6 / 7 / 8 | Same version as `tailwindcss`. |
| @huggingface/transformers@4.3.1 | onnxruntime-web `1.31.0-dev.20260914-8d85527a0` (dev build), onnxruntime-node 1.30.0 | Pin exactly; asyncify wasm/mjs from that onnxruntime-web build. |
| cmdk@1.1.1 | React 18/19, `@radix-ui/react-dialog` ^1.1.6 | Radix stays in the bundle even with Base UI components. |
| dexie@4.4.6 | dexie-react-hooks 4.4.0 | Versions are aligned. |
| postcss-rem-to-responsive-pixel@7.0.8 | Node >=22.12 effectively | `require()` of ESM `@csstools/*` fails on 22.9; only needed for the shadow-root fallback. |

## Open Items to Verify in Phase Spikes (carry into roadmap)

1. **Embedding Worker inside the offscreen document** (Worker placement, WebGPU inside a Worker, GPU device-loss recovery, throughput in a headed, backgrounded browser) - tested only on the offscreen main thread, headless.
2. **Model decision**: in-house half-memory eval set to choose leaf-ir vs bge-small; confirm fp16(GPU) vs q8(WASM) vector agreement; set RRF weights and similarity floor.
3. **Real `activeTab` flow**: command gesture to `executeScript` to iframe, on X, Reddit, YouTube, LinkedIn, plus a COEP page, a `color-scheme: dark` page, and chrome:// fallback to `openPopup`. (Automation used a host-permission test build.)
4. **Search on target hardware**: re-run the 10k/50k benchmarks on Apple Silicon and a low-end Windows laptop; decide whether the vector scan needs a worker/int8.
5. **Web Store package size and review**: confirm the package-size limit, the justification text for `unlimitedStorage`, `offscreen`, `scripting`, the four host patterns, and `wasm-unsafe-eval`; confirm the user-key disclosure wording.
6. **Radix vs Base UI**: decided 2026-10-29, Base UI. Confirm at `shadcn init` whether the Base UI `Command` still uses `cmdk`.
7. **iframe overlay idle policy** (keep warm vs recreate) and per-tab memory with the React app resident.

## Sources

- npm registry (`npm view`, 2026-10-19): wxt 0.21.4 (peer deps, publish times), @wxt-dev/module-react 1.2.2, vite 8.3.4 (engines), react 19.3.1, typescript 7.0.2 / 6.0.3, typescript-eslint 8.72.0 (peer `<6.1.0`), tailwindcss/@tailwindcss/vite 4.3.3, shadcn 4.22.1, radix-ui 1.8.1, cmdk 1.1.1, minisearch 7.2.0, @orama/orama 3.1.18, @huggingface/transformers 4.3.1 (dependencies), dexie 4.4.6, zod 4.6.7, vitest 5.0.5, @playwright/test 1.64.1, eslint-plugin-better-tailwindcss 4.9.1, plasmo 0.90.5 (2025-05-17), @crxjs/vite-plugin 3.0.0 (2026-09-24) - HIGH
- GitHub API: wxt-dev/wxt (pushed 2026-10-19, issue #1955 open: `@property` leakage; issue #2195 Vite 8 support closed, fixed in 0.20.19), huggingface/transformers.js 4.0.0 release notes (WebGPU runtime, ModelRegistry, `env.useWasmCache`), issue #1248 (extension loads WASM from CDN), oramasearch/orama source (`trees/vector.ts`, `methods/search-hybrid.ts`) and issues #932/#851, lucaong/minisearch (pushed 2025-09-16), pacocoursey/cmdk (pushed 2025-10-29, issue "Project dead?"), mui/base-ui shadow-DOM issues - HIGH
- Hugging Face model repos and cards (file sizes via tree API; model cards for mdbr-leaf-ir, granite-embedding-small-english-r2, EmbeddingGemma 2) - HIGH for sizes, MEDIUM for vendor-reported quality
- https://wxt.dev/guide/essentials/content-scripts.html, /guide/resources/faq.html (rem fix), /guide/essentials/unit-testing.html, /guide/essentials/e2e-testing.html, /guide/essentials/messaging.html - HIGH
- https://ui.shadcn.com/docs/changelog and /docs/changelog/2026-07-base-ui-default (Base UI default; "Radix is not being deprecated"; unified Radix package; CLI v4) - HIGH
- Chrome docs: extensions/reference/api/{offscreen, alarms, storage, action, commands, permissions}, develop/concepts/{service-workers/lifecycle, activeTab, network-requests, storage-and-cookies}, reference/manifest/content-security-policy - HIGH
- https://developers.openai.com/api/docs/guides/embeddings (models, `dimensions`) - HIGH; per-token pricing not on that page
- https://github.com/schoero/eslint-plugin-better-tailwindcss README and `no-restricted-classes` docs (regex patterns) plus my own run - HIGH
- https://viget.com/articles/embeddable-widgets-with-vite-react-tailwind-4-web-components (`@property` -> `:host` PostCSS technique), Tailwind PR #15975 (`:host` in `@theme`) - MEDIUM [WEB]
- Chrome Web Store package size limit, EmbeddingGemma/Extension.js/Plasmo community-health claims - LOW [WEB]; flagged as unverified above
- First-party spikes (2026-10-19, in a scratch directory outside the repo): 50k-item MiniSearch/Orama/flat-scan benchmark; Playwright + Chrome 155 embedding throughput; MV3 offscreen-document embedding test (CSP failure and fix, minimal ORT file set); Dexie 50k-vector persistence; WXT 0.21.4 + Vite 8.3.4 + Tailwind 4.3.3 shadow-root vs iframe overlay on a hostile page; ESLint token-enforcement run - HIGH (reproducible; scripts not kept in the repo)

---
*Stack research for: privacy-first Chrome MV3 saved-items search extension*
*Researched: 2026-10-19*
