# Phase 6: Quick Search Palette - Pattern Map

**Mapped:** 2026-12-06
**Files analyzed:** 22 new/modified
**Analogs found:** 20 / 22 (all cited paths verified git-tracked via `git ls-files`)

Note: RESEARCH.md was not re-read for this map beyond the orchestrator's summary; file list is derived from CONTEXT.md, UI-SPEC.md and the live code. Planner should reconcile with RESEARCH.md names (message names, frame host structure).

> **Superseded names (plan-check note, 2026-12-06):** the plans follow RESEARCH.md, not the names below where they differ. The injected script is `public/palette-host.js`, a classic script run via `scripting.executeScript` (RESEARCH Pattern 2: WXT `registration: 'runtime'` would add host permissions). The popup entrypoint is `src/entrypoints/palette-popup/` (a `popup` name would make WXT set `default_popup`). The shortcut parser is `src/lib/shortcut.ts`. The analogs cited for those rows still apply.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `src/entrypoints/background.ts` (modify: `commands.onCommand`, inject, popup fallback, new bg messages, test hook) | service worker | event-driven | itself (`openApp`, `action.onClicked`, `bgMsg.onMessage`, `diggitTestHooks`) | exact |
| `wxt.config.ts` (modify: `commands`, `activeTab`, `web_accessible_resources`) | config | n/a | itself (mode-function manifest, commented permissions) | exact |
| `scripts/assert-build.mjs` (modify) | config/test | batch | itself lines 83-120 | exact |
| `eslint.config.js` (modify: add `dialog.tsx` to exemption) | config | n/a | itself lines 142-153 | exact |
| `src/entrypoints/palette.content.ts` (injected, runtime-registered; creates iframe host) | content script | event-driven | none in repo | no analog |
| `src/entrypoints/palette/index.html` + `main.tsx` (overlay frame page) | entrypoint | request-response | `src/entrypoints/app/index.html`, `app/main.tsx` | role-match |
| `src/entrypoints/popup/index.html` + `main.tsx` | entrypoint | request-response | same as above | role-match |
| `public/theme-init-palette.js` | utility (classic script) | transform | `public/theme-init.js` | exact |
| `src/components/palette.tsx` (`Palette`, variant overlay/popup) | component | request-response | `src/entrypoints/app/App.tsx` (keyboard model, view state) | role-match |
| `src/components/palette-row.tsx` (+ skeleton) | component | transform | `src/components/result-row.tsx` | exact |
| `src/components/palette-footer.tsx`, `palette-open-all.tsx` | component | request-response | `result-row.tsx` (selected/hover classes), `search-field.tsx` (Kbd use) | partial |
| `src/components/shortcut-hint.tsx` + `src/hooks/use-shortcut.ts` | component + hook | event-driven | `src/components/status-line.tsx`; `src/hooks/use-theme.ts` / `use-route.ts` (external-store hook) | role-match |
| `src/components/status-line.tsx` (modify: `trailing` slot) | component | n/a | itself | exact |
| `src/components/search-field.tsx` (modify: `showSlashHint` prop) | component | n/a | itself lines 75-88 | exact |
| `src/hooks/use-route.ts` + `App.tsx` (modify: `#/?q=` seed) | hook | event-driven | itself | exact |
| `src/components/ui/dialog.tsx`, `popover.tsx` (generated via `shadcn add`) | ui primitive | n/a | `ui/sheet.tsx`, `ui/alert-dialog.tsx`, `ui/tooltip.tsx` | generated |
| `src/messaging/protocol.ts` (modify: new bg messages) | model/protocol | request-response | itself `BackgroundProtocol` | exact |
| `src/lib/test-hooks.ts` / SW `diggitTestHooks` (modify: `openPalette`) | test seam | event-driven | `background.ts` lines 74+ and 255+ | exact |
| `src/entrypoints/kitchen-sink/KitchenSink.tsx` (modify) | test page | n/a | itself | exact |
| `e2e/palette.spec.ts` + hostile fixtures | test | request-response | `e2e/fixtures.ts`, `e2e/isolation.spec.ts` | role-match |
| `src/lib/shortcut-keys.ts` (parse `commands.getAll` string) + unit test | utility | transform | `src/lib/dates.ts` / `snippet.ts` (pure helpers) | role-match |

## Pattern Assignments

### `src/entrypoints/background.ts` (service worker, event-driven)

**Analog:** itself.

**Open-or-focus** (lines 85-96) is reused for "Open all N results": extend with the hash.
```typescript
async function openApp(): Promise<void> {
  const url = browser.runtime.getURL('/app.html');
  const contexts = await browser.runtime.getContexts({ contextTypes: ['TAB'] });
  const hit = contexts.find((c) => c.documentUrl?.startsWith(url));
  if (hit) {
    await browser.tabs.update(hit.tabId, { active: true });
    await browser.windows.update(hit.windowId, { focused: true });
  } else {
    await browser.tabs.create({ url });
  }
}
```
For the query, create with `url + '#/?q=' + encodeURIComponent(q)`; for an existing tab, update `url` with the hash (same-document hash change fires `hashchange`, which `useRoute` already listens to).

**Listener registration** (lines ~98-106): listeners are registered synchronously at top of `defineBackground`; add `browser.commands.onCommand.addListener(...)` there, not after an await.
```typescript
browser.action.onClicked.addListener(() => void openApp());
bgMsg.onMessage('offscreen.ensure', async ({ sender }) => {
  if (sender.id !== browser.runtime.id) throw new Error('Rejected: sender is not this extension');
  return { created: await ensureOffscreen() };
});
```
Every new bg message (`palette.openApp`, `palette.openTab`, `palette.close`, `shortcuts.open`) copies this sender-id guard. The iframe is an extension-origin frame, so `sender.id` is the extension id; content-script senders also carry it, so check `sender.url` startsWith the palette page URL where it matters.

**Test hook** (lines ~74 `if (import.meta.env.MODE !== 'production')` and the `diggitTestHooks` object ~line 255): add `openPalette(tabId)` calling the same function the command handler calls. Playwright calls it via `sw.evaluate` (see `e2e/fixtures.ts` `openApp`).

### `wxt.config.ts` (config)

**Analog:** itself lines 16-68. Add `'activeTab'` to `permissions` with a justification comment in the existing style; add `commands: { 'open-palette': { suggested_key: { default: 'Ctrl+Shift+K', mac: 'Command+Shift+K' }, description: 'Search your saved items from any page' } }`; add `web_accessible_resources` for `palette.html` (frame only). The `action` line stays `{ default_title: 'Diggit' }` (no `default_popup`). The `scripting` permission already exists (line 27). E2E mode already adds `http://localhost/*` host permissions (line 44), which the hostile fixtures need.
Hook `entrypoints:resolved` (lines 69-78) shows how dev-only pages are skipped; the palette/popup pages are NOT skipped.

### `scripts/assert-build.mjs` (build gate)

**Analog:** itself lines 84-120. Must change three assertions together or the build fails:
```javascript
if (permissions !== 'alarms,offscreen,scripting,storage,unlimitedStorage') fail(...)   // line 85: add activeTab (sorted: activeTab,alarms,...)
for (const key of ['content_scripts', 'externally_connectable', 'web_accessible_resources']) {  // line 109: drop web_accessible_resources from the forbidden list, assert its exact value instead
  if (key in manifest) fail(`manifest has "${key}"`);
}
```
Keep `content_scripts` and `<all_urls>` forbidden. Add `commands` equality check and `!('default_popup' in manifest.action)`. Also extend the required-files list (line 51) with `palette.html`, `popup.html`, `theme-init-palette.js`. Line 93-94 already collects `web_accessible_resources[].matches` for the x.com domain check.

### `public/theme-init-palette.js` (classic script)

**Analog:** `public/theme-init.js` (exact, 14 lines). Copy it, delete the last line (`document.documentElement.style.colorScheme = ...`), keep the `diggit-theme` key and `.dark` toggle. Header comment must say "keep in step with use-theme.ts and theme-init.js" and why color-scheme is omitted (UI-SPEC change table).
```javascript
var dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
document.documentElement.classList.toggle('dark', dark);
```
Caveat: `localStorage` in the iframe is the extension origin's, same as the full page, so the mirror works.

### `src/entrypoints/palette/{index.html,main.tsx}` and `popup/{index.html,main.tsx}`

**Analog:** `src/entrypoints/app/index.html` and `app/main.tsx`.
```html
<script src="/theme-init.js"></script>   <!-- popup keeps this; palette uses /theme-init-palette.js -->
<div id="root"></div>
<script type="module" src="./main.tsx"></script>
```
```tsx
import '@/assets/style.css';
import { TooltipProvider } from '@/components/ui/tooltip';
import '@/lib/test-hooks';
createRoot(document.getElementById('root')!).render(
  <StrictMode><TooltipProvider delay={400}><Palette variant="overlay" /></TooltipProvider></StrictMode>);
```
The palette needs no `Toaster` (UI-SPEC: no toasts). Keep `import '@/lib/test-hooks'` (the `useSearch` failure seam reads it).

### `src/components/palette-row.tsx` (component, transform)

**Analog:** `src/components/result-row.tsx` (exact for data/props; layout differs).

Reuse verbatim: `PLATFORM_LABEL` map (lines 12-17, export it or import from result-row after exporting), the `NO_TERMS` constant, the anchor attributes and the `onMouseDown` preventDefault (lines 154-170), the Badge contrast swap:
```tsx
<Badge variant="secondary"
  className={cn('shrink-0 font-semibold', selected ? 'bg-background' : 'group-hover/row:bg-background')}>
  Similar in meaning
</Badge>
```
Title/comment rule (lines 186-190): `item.kind === 'comment' && <span className="text-muted-foreground">Comment on </span>` then `highlight(item.title, highlightTerms)`. Snippet (line 193): `highlight(snippet(item.text, highlightTerms), highlightTerms)`; change `line-clamp-2` to `block truncate leading-5`. `meaningOnly` rows pass empty terms (line 140). Date: `dateLabel(item, now)` (no Tooltip in the palette, so no `TooltipTrigger` span; a plain `span`).
Skeleton: copy `SkeletonRow` (lines 82-100) shape at `h-14`.
Drop: `MediaSlot`, `youtubeContext`, `rowContext`, `redditName`, tooltip. Author fallback for a title-less row is new (A5): `item.title || item.author`.
`data-testid="item-row"` is used by e2e specs; use a distinct `palette-row` id to avoid ambiguity.

### `src/components/palette.tsx` (component, request-response)

**Analog:** `src/entrypoints/app/App.tsx` (keyboard model, `view` classification, id/selection logic). Do NOT copy its seeding/platform/toast logic.

**Selection model** (lines 111-113, 170-173):
```typescript
const [selectedIndex, setSelectedIndex] = useState(0);
const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
const followed = selectedId === undefined ? -1 : ids.indexOf(selectedId);
const selected = followed >= 0 ? followed : Math.min(selectedIndex, Math.max(0, ids.length - 1));
```
**Data**: `const search = useSearch(query)` (`src/hooks/use-search.ts` line 110); `ids = (searching ? search.response?.ids : browseIds) ?? NO_IDS` (line ~160) then `.slice(0, 8)` browse / `.slice(0, 50)` query; `matched`, `meaningOnly` memo sets (lines 161-165); `useBrowseIds()` returns ALL ids (live query over the whole library, `primaryKeys()`), so slice, and consider a limited `orderBy('sortDate').reverse().limit(8)` variant in a new hook for the 10k perf requirement (UI-SPEC "first read returns newest 8 without scanning"). `useRows(ids)` for row data (`ensure(0, n)` once, BLOCK=32).
**View enum** (lines 146-152) reduces to `error | pending | importing | first-run | no-match | list`.
**Key handler** (lines 216-236): copy the `isComposing` guard, ArrowUp/Down clamping, `event.preventDefault()`. Changes: Enter calls the background message instead of `getElementById(...).click()` (the click would open via the frame's `target=_blank`, acceptable for foreground but `tabs.create` is needed for background `active:false`); Cmd/Ctrl+Enter = background; Esc closes always.
```typescript
if (event.nativeEvent.isComposing) return;
if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
  event.preventDefault();
  if (ids.length === 0) return;
  const next = Math.min(ids.length - 1, Math.max(0, selected + (event.key === 'ArrowDown' ? 1 : -1)));
  setSelectedIndex(next); setSelectedId(ids[next]);
}
```
**Option ids**: `optionId(listId, index)` exported from `src/components/result-list.tsx` line 29; reuse it, with `aria-posinset`/`aria-setsize`. Scroll into view: `document.getElementById(optionId(...))?.scrollIntoView({ block: 'nearest' })` (no virtualizer here).
**New-query reset** (lines 205-212 `changeQuery`): copy, minus `window.scrollTo`; reset the list element's `scrollTop`.
**Live region**: copy the 500 ms throttle from `StatusLine` lines 40-52 (extract a `useThrottledText` or duplicate).
**Search field**: `SearchField` with `listId`, `activeDescendant`, `expanded`, `ref`.
**State messages**: `src/components/state-message.tsx` (reuse for no-match/first-run/error; check its props).

### `src/components/search-field.tsx` (modify)

Add `showSlashHint?: boolean` (default true) at the trailing addon, lines 75-78:
```tsx
{value === '' ? (!disabled && <Kbd>/</Kbd>) : ( <Tooltip>…clear button… </Tooltip> )}
```
becomes `value === '' ? (showSlashHint && !disabled && <Kbd>/</Kbd>) : …`. Note line 26 `INPUT_ID = 'search-input'` and `autoFocus={!disabled}` (line 65): autoFocus works inside the iframe; inside `Dialog` the Dialog's initial-focus logic may steal it, so pass `initialFocus` ref to the Dialog.

### `src/components/status-line.tsx` (modify)

Add `trailing?: ReactNode` to `StatusLineProps` (line 23-32) and render after the `sr-only` span (line 67-69) as a sibling of the live region: `{trailing && <div className="ml-auto shrink-0 …">{trailing}</div>}`. Row container is line 58: `flex min-h-9 items-center gap-2 pt-2 pb-3 text-xs text-muted-foreground`. `-my-1` on the xs button keeps min-h-9 (36px => sticky block 116px). Use the existing `@max-narrow:` container variants as in line 60.

### `src/components/shortcut-hint.tsx` + `use-shortcut.ts`

**Analog for hook shape:** `src/hooks/use-route.ts` (`useSyncExternalStore` with subscribe/getSnapshot) or `src/hooks/use-theme.ts` (not read; check before copying). Pattern:
```typescript
function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}
```
For the shortcut, subscribe to `window` `focus` and, if present, `browser.commands.onChanged`; snapshot is async so use `useState` + `useEffect` calling `browser.commands.getAll()` instead (store the parsed result). Parsing in `src/lib/shortcut-keys.ts`, pure and Vitest-tested (Mac symbols, `Ctrl+Shift+K`, empty string = unassigned).
**Buttons**: `PopoverTrigger render={<Button variant="ghost" size="xs" className="-my-1" />}` follows the Base UI `render` convention used by `TooltipTrigger render={...}` in `search-field.tsx` lines 80-82.
**Open shortcuts page**: `browser.tabs.create({ url: 'chrome://extensions/shortcuts' })`; from an extension page the `tabs` API is available without a permission for `create`, but confirm from the iframe (Open Item 13); fallback is a bg message.

### `src/hooks/use-route.ts` + `App.tsx` (modify)

**Analog:** itself. `parseRoute` (lines 17-27) returns `{ name: 'library' }` for any non-sample hash. Extend `Route` to `{ name: 'library'; q?: string }` and parse `#/?q=` via `new URLSearchParams(hash.slice(3))`. `App.tsx` seeds `query` (line 110 `useState('')`) from the route and re-seeds on `hashchange`, then calls `changeQuery`; add a unit test beside the existing `parseRoute` tests (find with `git ls-files | grep route`).

### `src/components/ui/dialog.tsx`, `popover.tsx` (generated)

Generate with `pnpm dlx shadcn@4.22.1 add dialog popover`; never hand-edit. Overrides go in wrapper className (see `ui/sheet.tsx`, `ui/alert-dialog.tsx` for the existing generated-overlay pattern and `disconnect-dialog.tsx` for how app code composes `AlertDialog`).
**ESLint** (`eslint.config.js` lines 142-153): add `'src/components/ui/dialog.tsx'` to `files` and update the comment ("these three").
```javascript
files: ['src/components/ui/sheet.tsx', 'src/components/ui/alert-dialog.tsx'],
rules: { 'better-tailwindcss/no-restricted-classes': ['error', { restrict: colorRules.filter((rule) => rule !== blackWhiteRule) }] },
```
Per CONTEXT D-11 the dialog must mount inside the top-most native `dialog:modal` on the host page: that is the content script's concern (host element), not this component.

### `src/messaging/protocol.ts` (modify)

**Analog:** `BackgroundProtocol` lines 7-19. Add entries with the same JSDoc style, keep names disjoint from `SearchProtocol` (STACK.md: runtime messages broadcast to every context):
```typescript
export interface BackgroundProtocol {
  'offscreen.ensure'(): { created: boolean };
  /* add: 'palette.open'(data:{url:string; foreground:boolean}): void; 'palette.openApp'(data:{query:string}): void; 'palette.close'(): void; 'shortcuts.open'(): void */
}
```
Content script to iframe close: the iframe cannot remove its own host element across origins, so `palette.close` goes SW -> `tabs.sendMessage`/`scripting.executeScript` to the content script, or the content script uses `window.postMessage`. This is a design decision for RESEARCH to settle.

### `src/lib/test-hooks.ts` and SW hooks

SW-side hooks live in `background.ts` (comment at ~line 128 says `src/lib/test-hooks.ts` is page-side and imports React). Add `openPalette` to the `diggitTestHooks` object (not `test-hooks.ts`). Guard: `import.meta.env.MODE !== 'production'`.

### `e2e/palette.spec.ts` and fixtures

**Analog:** `e2e/fixtures.ts` (`test`, `launchExtension`, `openApp`) and `e2e/isolation.spec.ts` (`call(sw, hookName, ...)` helper pattern and `expect.poll`). Fixture hostile pages: serve via a small `http.createServer` as `e2e/fake-*-server.ts` do (localhost is already a host permission in e2e mode). Pattern for a hook call:
```typescript
await sw.evaluate(async (off) => {
  const hooks = (globalThis as unknown as { diggitTestHooks: {...} }).diggitTestHooks;
  await hooks.openApp();
}, ...);
```
Screenshot baselines: follow `e2e/sink.spec.ts` snapshot naming (`-light|dark-chromium-linux.png`); Linux baselines are produced by `.github/workflows/update-snapshots.yml`.

## Shared Patterns

### Sender guard on every bg message
**Source:** `src/entrypoints/background.ts` lines 100-103. **Apply to:** every new `bgMsg.onMessage`.

### Token-only styling and lint
**Source:** `eslint.config.js` (arbitrary-value and colour bans, lines ~100-141). **Apply to:** all new `.tsx`. Use scale utilities from UI-SPEC (`h-14`, `w-160`, `max-h-114`). If `w-160` or `scheme-*` is rejected, use a `@utility` in `src/assets/style.css`.

### Row interaction classes
**Source:** `result-row.tsx` lines 163-169: `group/row ... rounded-lg transition-colors hover:bg-muted`, `selected && 'bg-muted'`.

### Page-side data hooks (no new search path)
**Source:** `use-search.ts` (`useSearch`, `ensureOffscreen`), `use-browse-ids.ts`, `use-rows.ts`. Palette and popup call them unchanged; `ensureOffscreen` messages the SW, so the iframe works without extra wiring.

### Dark/theme
`src/hooks/use-theme.ts` is the logic twin of both classic scripts; keep the `diggit-theme` key.

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| `src/entrypoints/palette.content.ts` (injected script: create host element/iframe, `dialog:modal` mounting, focus restore, toggle, `document.contentType` check for D-09, fullscreen) | content script | event-driven | The repo has no content script; capture hooks `public/capture/x-hook.js` / `linkedin-hook.js` are page-world injected scripts (see how `src/sync/capture-session.ts` injects them with `scripting.executeScript`) and are the closest for the injection call only. Use WXT docs (`registration: 'runtime'`, `defineContentScript`) and RESEARCH.md. |
| Popup fallback sequence (`action.setPopup` -> `openPopup` -> clear) | SW logic | event-driven | No existing popup use; follow RESEARCH.md. |

## Metadata

**Analog search scope:** `src/`, `public/`, `scripts/`, `e2e/`, `wxt.config.ts`, `eslint.config.js`
**Files read:** background.ts (partial), wxt.config.ts, status-line.tsx, search-field.tsx, result-row.tsx, App.tsx (105-260), use-route.ts, theme-init.js, app/index.html, app/main.tsx, protocol.ts (head), use-search.ts (head), use-browse-ids.ts, use-rows.ts (head), e2e/fixtures.ts, assert-build.mjs (grep), eslint.config.js (grep)
**Not read (check at plan time):** `use-theme.ts`, `state-message.tsx`, `result-list.tsx` beyond `optionId`, `capture-session.ts` injection code, RESEARCH.md
**Pattern extraction date:** 2026-12-06
