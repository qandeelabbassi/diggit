# Phase 6: Quick Search Palette - Research

**Researched:** 2026-12-06
**Domain:** MV3 command-driven overlay (extension-origin iframe injected with `activeTab`), popup fallback, hostile-page isolation, shortcut display, cross-surface reuse of the Phase 1-3 search UI
**Confidence:** HIGH on the browser-mechanics questions (each was spiked on Chrome 156 and/or read from Chromium source); MEDIUM on three things only a headed Chrome with a real key press can confirm (see Assumptions Log and Open Questions)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Palette look & results**
- **D-01:** Compact two-line result rows of about 56px. Line 1: platform badge (text only, as on the full page), title, right-aligned date. Line 2: a one-line snippet with matched words highlighted. They reuse the full page's data, highlight and snippet helpers (`src/lib/highlight.tsx`, `src/lib/snippet.ts`, `src/lib/dates.ts`) and the "Similar in meaning" Badge rule for meaning-only matches. No thumbnails, which stay hidden until Phase 5 decides `img-src`. These are a new palette row component; the full page's 128px `ResultRow` is not reused as-is.
- **D-02:** Before the user types, the palette lists the newest saved items (about 8), as in the full page's newest-first browse (VIEW-01). The arrow keys and Enter work on them straight away.
- **D-03:** With a query, about 8 rows are visible and the list scrolls through the top 50 results. The last row is "Open all N results in Diggit", which opens or focuses the full page with the same query. The full list is not virtualized inside the palette.
- **D-04:** 640px wide, positioned about 20% from the top of the viewport (Raycast/Spotlight style), over a light dimmed scrim. The scrim is the same one the Sheet and AlertDialog use (`bg-black/10`, already lint-exempt for those generated files). A click on the scrim closes the palette. The footer shows keyboard hints using the existing `Kbd` component: ↑↓ move · ↵ open · ⌘/Ctrl↵ background · esc close.

**Shortcut & where it shows**
- **D-05:** The suggested default shortcut is Ctrl+Shift+K, which Chrome shows as ⌘⇧K on Mac. It is declared as a `commands` entry (not `_execute_action`, which does not fire `onCommand`).
- **D-06:** The active shortcut is read live (`chrome.commands.getAll`) and shown in two places. (1) A `Kbd` hint at the right end of the full page's status line, directly under the search field ("⌘⇧K from any page"). Placement amended by the user on 2026-12-06 during UI-SPEC review: no field-width change and no layout shift when the shortcut loads; clicking it opens a small popover with a "Change shortcut" action that opens `chrome://extensions/shortcuts`. (2) The same "Change shortcut" link in the palette footer. Build it as one reusable component that Phase 5 Settings can drop in.
- **D-07:** If Chrome left the command unassigned (another extension holds the key), the hint becomes a quiet "No shortcut set · Set one" linking to `chrome://extensions/shortcuts`. There is no banner and no toast.
- **D-08:** Pressing the shortcut while the palette is open closes it (toggle) and returns focus to the page.

### Claude's Discretion
The user deferred these to Claude: "follow existing Diggit patterns". Research and planning should confirm each one rather than assume it.
- **Toolbar button & popup fallback:** keep the existing toolbar behaviour (`action.onClicked` opens or focuses the full page). For QS-04, the fallback path sets the popup only for that call (for example `action.setPopup` → `action.openPopup()` → clear), so a normal toolbar click still opens the full page. Research must verify that this sequence works from a `commands` handler on Chrome 127+, and that `executeScript` fails cleanly on chrome://, Web Store and PDF-viewer pages. The popup renders the same palette UI (same component, rows and keys) as an extension page.
- **Hostile-page behaviour:** the palette never modifies the host page beyond inserting and removing its own iframe host element. That means no scroll lock and no style changes on `html`/`body`. On close, focus returns to the element that had it before opening. Fullscreen video: draw over the fullscreen element if that's feasible, otherwise exit fullscreen before opening. Research decides and tests this as part of the hostile-page fixtures.
- **⌘/Ctrl+Enter:** opens the item in a background tab and leaves the palette open, so several items can be opened in a row. Enter opens the item in a new foreground tab and closes the palette.
- **Palette list primitive:** `cmdk` (shadcn `Command`, `shouldFilter={false}`) vs the Base UI combobox, per STACK.md's "revisit in the palette phase" note. Any new shadcn components needed (Command, Popover, Dialog) are added through the shadcn CLI and stay inside the token-only lint.
- Message names, iframe host element structure, z-index strategy, and how the palette and popup share code with `App.tsx`.

### Deferred Ideas (OUT OF SCOPE)
- Keyboard actions on a result (copy link, filter to author): already tracked as v2 **QS-06**.
- Filters and sort inside the palette: Phase 5 adds them to the full view; the palette stays query-only.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| QS-01 | A global keyboard shortcut opens a command-palette search over the current page with the search box focused | `commands` entry + `activeTab` + runtime injection of a plain classic script that adds the iframe (Pattern 1). Focus recipe: the frame focuses its own input (Pitfall 2). Spiked: opens, typeable, top-layer popover |
| QS-02 | Arrow keys, Enter (new tab), Cmd/Ctrl+Enter (background tab), Esc or click outside closes | Open links through the service worker with `tabs.create({ active })`, NOT synthetic modified clicks (spiked: a synthetic ctrl/meta click opened a foreground tab). Close routes through the SW to the injected script (Pattern 3) |
| QS-03 | Keys never reach the host page; same look everywhere | Extension-origin cross-origin iframe: zero host keydown events on a dark, 6px-root, global-hotkey fixture and under `frame-src 'none'` CSP (spiked). Plus three non-obvious hostile cases found: fullscreen (hidden unless top layer), a host modal `<dialog>` (inert unless the iframe is placed inside it), a focus bug (Pitfalls 1-3) |
| QS-04 | chrome:// pages, Web Store, PDFs open the popup with the same search | Per-tab `action.setPopup` then `action.openPopup()` verified (Pattern 2, Chromium source + spike). `executeScript` rejects on chrome:// and the Web Store; it does NOT reject on an http(s) PDF, so PDFs need an explicit `document.contentType` check (Pitfall 4, Open Question 1) |
| QS-05 | User can see the active shortcut in Diggit and follow a link to change it | `commands.getAll()` works from an extension frame and the SW; `commands.onChanged` does NOT exist in Chrome 156, so re-read on focus/visibility (Pattern 5). `tabs.create('chrome://extensions/shortcuts')` works from SW and from the iframe |
</phase_requirements>

## Summary

Every mechanism in the CONTEXT/UI-SPEC plan is feasible, and the plan's central bet (an extension-origin iframe over the page, `activeTab` + runtime injection, no declared content script, no `<all_urls>` host permission) holds up in a real Chrome 156 with Playwright. I built a probe extension in `spikes/p6/` (gitignored) and ran 17 scripts against it. Confirmed: the iframe receives all typed keys and the host page's capture-phase listener sees none; it works under a page CSP with `frame-src 'none'`; the iframe canvas stays transparent over a `color-scheme: dark` host when the iframe element carries an inline `color-scheme: light` (scrim pixel 32 became 29, i.e. exactly a 10% dim, no slab); the frame reads the same unpartitioned IndexedDB and receives the same `BroadcastChannel` messages as the service worker, so Dexie and `liveQuery` work unchanged inside it; `chrome.tabs.create` to `chrome://extensions/shortcuts` works from both the service worker and the frame without the `tabs` permission.

Three findings change the plan and need explicit tasks. (1) **Fullscreen:** an iframe appended to `<html>` is invisible under a fullscreen element but still takes the keystrokes, which is the worst outcome. Making the iframe a `popover="manual"` element and calling `showPopover()` puts it in the top layer and it draws over both a fullscreen `<div>` and a fullscreen `<video>`; appending it inside the fullscreen element only works for `<div>`s. So "draw over" is feasible and is the recommendation; the one residual is that the browser's Esc key exits fullscreen before the page sees it, so Esc closes fullscreen rather than the palette there (click on the scrim still closes). (2) **A host-page modal `<dialog>`** makes the rest of the document inert, including a top-layer popover iframe: the host received the keystrokes. Appending the iframe inside the top-most `:modal` dialog fixes it. (3) **PDFs:** `executeScript` succeeds on an http(s) PDF tab and the overlay renders and is typeable in the PDF viewer, so QS-04's "PDFs open the popup" will not happen by itself. A one-line `document.contentType !== 'text/html'` check in the injected script (returning `'unsupported'`) makes the SW fall back to the popup and satisfies the literal requirement; this is flagged as an Open Question because the overlay would actually work.

The popup fallback is sound: `chrome.action.openPopup()` has no user-gesture check in the current Chromium source, requires an active focused browser window and a popup set on the active tab, and resolves once the popup host exists, so clearing the popup right afterwards is safe (verified: the POPUP context stays alive). Use the tab-scoped form `setPopup({ tabId, popup })`, never the global one: the tab-scoped value resets on navigation (verified), so a service worker killed between set and clear cannot leave the toolbar button permanently opening a popup.

**Primary recommendation:** Inject a plain classic script (`public/palette-host.js`, same family as `theme-init.js` and the capture hooks) from the SW on every shortcut press; it toggles a `popover="manual"` iframe (placed inside the top `dialog:modal` when one is open), returns `'opened' | 'closed' | 'unsupported'`; any rejection or `'unsupported'` goes to the per-tab popup fallback; the frame itself focuses its input and talks to the SW for open/close/shortcut-page actions.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Shortcut handling, tab choice, inject-or-fallback decision | Service worker (`commands.onCommand`) | — | The only context that receives the command and holds `activeTab` for the press; must register its listener synchronously at SW start |
| Mounting/removing the iframe, focus restore, modal-dialog placement | Injected classic script (isolated world, page DOM) | SW (triggers it, asks it to close) | It is the only code that touches the host DOM; stateless toggle keyed off the DOM element, not SW memory |
| Palette UI, input, listbox, keyboard model | Extension-origin iframe page (`palette.html`) | Popup page (same component) | Isolated document: own fonts/CSS/CSP; shares React + shadcn code with the full page |
| Search | Offscreen document (existing `search.query` / `search.semantic`) | Frame calls it through existing `useSearch` | No second search path; identical results by construction |
| Recent saves (D-02) | Frame, Dexie read (`orderBy('sortDate').reverse().limit(8)`) | — | IndexedDB is the extension origin's and is readable from the frame (spiked); cheaper than `useBrowseIds`, which reads every id |
| Opening result links (fg/bg tab), Open-all, shortcuts page | Service worker (`tabs.create/update`) | Frame (native anchor for plain mouse click) | A synthetic ctrl/meta click does not give a background tab (spiked); the SW is the reliable owner |
| Popup fallback | Service worker (`action.setPopup/openPopup`) | Popup page | Only the SW can call it from the command handler |
| Shortcut display (QS-05) | Page/frame reading `commands.getAll()` | SW only for `tabs.create` if wanted | `commands.getAll` works in extension frames and pages (spiked) |
| Query seeding of the full page (Open all) | Full page (`useRoute` + `App.tsx`) | SW (`tabs.update` with a hash URL) | Hash-only `tabs.update` fires `hashchange` without reloading (spiked) |

## Standard Stack

### Core

No new npm packages. Everything below already exists in `package.json` or is generated into the repo.

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `@base-ui/react` | 1.9.0 (already installed) | Dialog and Popover primitives behind the shadcn `dialog` / `popover` files | The project's decided base [VERIFIED: package.json, `"@base-ui/react": "1.9.0"`] |
| shadcn `dialog`, `popover` | CLI 4.22.1 (already installed), generated with `npx shadcn@4.22.1 add dialog popover` | Overlay shell and the shortcut-hint popover | UI-SPEC decisions A2 and the Popover row [CITED: 06-UI-SPEC.md Component Inventory] |
| `@webext-core/messaging` | 4.0.0 (installed) | Typed messages frame/popup ↔ SW | Existing `bgMsg`/`searchMsg` pattern in `src/messaging/protocol.ts` |
| `dexie` + `dexie-react-hooks` | 4.4.6 / 4.4.0 (installed) | Recent-saves read and live updates inside the frame | Spiked: IDB and BroadcastChannel reach the frame |
| WXT | 0.21.5 (installed) | Unlisted pages `palette.html`, `palette-popup.html`; manifest keys | Existing |

### Supporting / platform APIs (no install)

| API | Purpose | Notes |
|-----|---------|-------|
| `chrome.commands` (`onCommand`, `getAll`) | Shortcut + display | `commands.onChanged` is absent in Chrome 156 [VERIFIED: spike, `typeof chrome.commands.onChanged` was `"undefined"`, keys `["onCommand","getAll"]`] |
| `chrome.scripting.executeScript({ files })` | Inject the host script | With `activeTab` from the command press [CITED: developer.chrome.com/docs/extensions/develop/concepts/activeTab] |
| `chrome.action.setPopup({tabId})` / `openPopup()` | QS-04 fallback | Chrome 127+ [CITED: developer.chrome.com/docs/extensions/reference/api/action] |
| Popover API (`popover="manual"`, `showPopover()`) | Top-layer placement over fullscreen | Works on an `<iframe>` element [VERIFIED: spike, Chrome 156] |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Plain `public/palette-host.js` | WXT `defineContentScript({ registration: 'runtime' })` | **Rejected.** WXT adds the script's `matches` to `host_permissions` for runtime registration [VERIFIED: node_modules/wxt/dist/internal/manifest.mjs lines 197-201, `contentScripts.filter((cs) => cs.options.registration === "runtime").forEach(... addHostPermission(manifest, matchPattern)`], so `matches: ['<all_urls>']` would ship the broad grant this phase exists to avoid |
| Plain `public/palette-host.js` | WXT unlisted script | Bundled IIFE: the `files` injection returns `undefined`, so the SW cannot learn `'unsupported'`/`'closed'` without an extra message. Plain file follows the precedent of `public/theme-init.js` and `public/capture/*.js` and is unit-testable against a fake document like `tests/capture-hook.test.ts` |
| `popover="manual"` iframe | Plain `position:fixed` iframe on `<html>` | Invisible under fullscreen (spiked) |
| `cmdk` / Base UI combobox | Existing SearchField + listbox + virtual selection | UI-SPEC A1 already decided no `cmdk`; nothing found here contradicts it |

**Installation:**
```bash
npx shadcn@4.22.1 add dialog popover
```
Then extend the `bg-black/10` lint exemption in `eslint.config.js` to `src/components/ui/dialog.tsx` (UI-SPEC Enforcement).

**Version verification:** no package is added or bumped, so there is nothing to `npm view`; versions above were read from `package.json` this session.

## Package Legitimacy Audit

No external packages are installed by this phase (`dialog` and `popover` are generated source files from the already-vetted shadcn official registry, importing only `@base-ui/react` and `lucide-react`, both already dependencies). The `gsd-tools package-legitimacy check` run is therefore not applicable.

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| (none added) | — | — | — | — | — | — |

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram

```
 user presses shortcut (browser-level, beats page handlers; also fires while the iframe has focus)
        │
        ▼
 SW: commands.onCommand('open-palette', tab)  ── registered synchronously at SW start
        │   tabId = tab?.id ?? active tab of focused window
        ├── (parallel) ensureOffscreen()   pre-warm so search is ready when the frame asks
        ▼
 executeScript({ target:{tabId}, files:['palette-host.js'] })      needs activeTab (from this press)
        │
        ├── rejects (chrome://, Web Store, about:blank, no access…) ──┐
        ├── resolves 'unsupported' (contentType != text/html, e.g. PDF)┤
        │                                                              ▼
        │                                         action.setPopup({tabId, popup:'palette-popup.html'})
        │                                         action.openPopup()   → resolves when popup host exists
        │                                         action.setPopup({tabId, popup:''})   (clear immediately)
        │                                         openPopup rejects too → openApp() (never a silent no-op)
        ▼
 'opened' | 'closed'   (script is a toggle: D-08)
        │ opened
        ▼
 page DOM:  <iframe popover=manual style="all:initial!important;position:fixed;inset:0;…color-scheme:light!important">
            parent = top :modal <dialog> if any, else <html>;  showPopover()  → top layer (over fullscreen)
        │ src = runtime.getURL('palette.html')  (dynamic URL: random per session)
        ▼
 palette.html (extension origin, own React root)  ── focuses its own <input>
   useSearch ── runtime msgs ──► offscreen search worker (existing)      Dexie read: newest 8 ids / rows
   Enter / Ctrl+Enter / Open-all / Change shortcut / close ─ runtime msgs ─► SW
                                                                              │ tabs.create({url, active})
                                                                              │ tabs.update(app tab, {url:'#/?q='})
                                                                              │ tabs.create('chrome://extensions/shortcuts')
                                                                              └ close → tabs.sendMessage(tabId,'palette.close')
                                                                                      → injected script removes iframe,
                                                                                        restores prior focus
```

### Recommended Project Structure
```
public/
├── palette-host.js          # classic script, injected by files:[...]; returns 'opened'|'closed'|'unsupported'
└── theme-init-palette.js    # classic script: .dark only, NO colorScheme on <html> (UI-SPEC row 33)
src/entrypoints/
├── palette/                 # index.html + main.tsx -> /palette.html   (overlay frame; unlisted)
├── palette-popup/           # index.html + main.tsx -> /palette-popup.html (popup fallback; unlisted)
└── background.ts            # + commands.onCommand, openPopup fallback, palette.* messages, openApp(query)
src/components/palette/      # Palette (variant overlay|popup), PaletteRow, PaletteOpenAll, PaletteFooter
src/components/shortcut-hint.tsx + src/hooks/use-shortcut.ts + src/lib/shortcut.ts (parser)
src/hooks/use-recent-ids.ts  # orderBy('sortDate').reverse().limit(8).primaryKeys()
tests/palette-host.test.ts, shortcut.test.ts, route.test.ts, popup-fallback.test.ts
e2e/palette.spec.ts + e2e/fixtures/hostile-*.html (served by a tiny local server)
```
Name the popup page anything but `popup`: WXT turns an entrypoint named `popup` into `action.default_popup` [CITED: wxt.dev/guide/essentials/entrypoints.html: "Popup: `entrypoints/popup.html` or `entrypoints/popup/index.html`. Both output to `/popup.html`"], which would break the toolbar-opens-full-page rule.

### Pattern 1: Command → inject → toggle, with popup fallback
**What:** One SW function owns the decision; the injected script is idempotent and stateless.
**When to use:** every shortcut press, and the e2e test hook calls the same function.
```typescript
// Source: spikes/p6 (Chrome 156) + Chromium extension_action_api.cc (see Sources)
// Register synchronously inside defineBackground, next to action.onClicked.
browser.commands.onCommand.addListener((command, tab) => {
  if (command === PALETTE_COMMAND) void handlePaletteCommand(tab);   // no await before this call
});

export async function handlePaletteCommand(tab?: Browser.tabs.Tab): Promise<void> {
  const tabId = tab?.id ?? (await browser.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id;
  if (tabId === undefined) return void (await openApp());
  void ensureOffscreen().catch(() => undefined);             // warm the search while the frame loads
  try {
    const [result] = await browser.scripting.executeScript({ target: { tabId }, files: ['palette-host.js'] });
    if (result?.result !== 'unsupported') return;             // 'opened' | 'closed'
  } catch {
    // chrome://, Web Store, about:blank, discarded tab ... : ANY rejection means "no overlay here"
  }
  await openPopupFallback(tabId);
}

async function openPopupFallback(tabId: number): Promise<void> {
  try {
    await browser.action.setPopup({ tabId, popup: 'palette-popup.html' });  // tab-scoped, resets on navigation
    await browser.action.openPopup();                                      // no user-gesture check; needs active window
  } catch {
    await openApp();                                                       // e.g. "Browser window has no toolbar."
  } finally {
    await browser.action.setPopup({ tabId, popup: '' }).catch(() => undefined);  // popup survives the clear (spiked)
  }
}
```
`executeScript` error strings observed (do NOT match on them, fall back on any rejection): `Cannot access a chrome:// URL`; `The extensions gallery cannot be scripted.`; `Cannot access contents of url "about:blank". Extension manifest must request permission to access this host.`; `Cannot access a chrome-extension:// URL of different extension` [VERIFIED: spike run1, with `<all_urls>` host access in the probe; under production `activeTab` the wording may differ, the behaviour (reject) is what matters].

### Pattern 2: The injected script (`public/palette-host.js`)
Hardened from the spike. Values in the `cssText` are the ones that were verified.
```javascript
// Source: spikes/p6/ext/inject.js (+ fixes found in run5/run14); classic script, last expression is the result.
(() => {
  var G = globalThis;
  if (G.__diggitPalette && G.__diggitPalette.host.isConnected) { G.__diggitPalette.close(); return 'closed'; }
  if (document.contentType !== 'text/html') return 'unsupported';      // PDFs, SVG/XML, plain text, images
  var prev = document.activeElement;
  var frame = document.createElementNS('http://www.w3.org/1999/xhtml', 'iframe');
  frame.src = chrome.runtime.getURL('palette.html');                   // dynamic URL when use_dynamic_url is set
  frame.title = 'Diggit search';
  frame.setAttribute('popover', 'manual');
  frame.style.cssText = 'all:initial !important;position:fixed !important;inset:0 !important;width:100vw !important;' +
    'height:100vh !important;border:0 !important;margin:0 !important;padding:0 !important;color-scheme:light !important;' +
    'background:transparent !important;z-index:2147483647 !important;';
  // A host modal <dialog> makes everything outside it inert, top layer or not (spike run5): go inside it.
  var modals = Array.prototype.filter.call(document.querySelectorAll('dialog'), function (d) { return d.matches(':modal'); });
  (modals.length ? modals[modals.length - 1] : document.documentElement).appendChild(frame);
  try { frame.showPopover(); } catch (e) { /* stays a normal fixed iframe */ }
  // Do NOT call frame.focus() here: it wiped the input focus the frame had set (run3/run14). The frame focuses itself.
  G.__diggitPalette = { host: frame, close: function () { frame.remove(); try { if (prev && prev.focus) prev.focus({ preventScroll: true }); } catch (e) {} } };
  return 'opened';
})();
```
The script also registers (once, guarded) `chrome.runtime.onMessage` for `palette.close` so the SW can close it on the frame's behalf. `inset`, `100vw` etc. were exactly what was run; `all:initial` is kept deliberately: it cancels a host `body { pointer-events: none }` (Radix modals) that would otherwise be inherited by the iframe [ASSUMED: inheritance reasoning, not spiked].

### Pattern 3: Frame ↔ SW messages (add to `src/messaging/protocol.ts`, `BackgroundProtocol`)
Disjoint names, all handlers check `sender.id === browser.runtime.id` as the existing ones do, and for `palette.*` also that `sender.tab` is present (verified present for the frame: `tabId` and `frameId` came through [VERIFIED: spike run2 `seen`]).
- `palette.open { url, background }` → SW re-validates with the same rule as `safeHref` (https URL or the app's own sample URL), then `tabs.create({ url, active: !background, openerTabId: sender.tab.id })`.
- `palette.openApp { query }` → `openApp(query)`.
- `palette.close` → `tabs.sendMessage(sender.tab.id, 'palette.close', { frameId: 0 })`.
- `shortcuts.open` → `tabs.create({ url: 'chrome://extensions/shortcuts' })`. The frame and page may also call `browser.tabs.create` directly (both verified), but one SW path keeps the "palette closes afterwards" rule in one place.

### Pattern 4: `openApp(query?)`
Extend the existing `openApp()` (background.ts): when an app tab exists, `tabs.update(hit.tabId, { active: true, url: `${appUrl}#/?q=${encodeURIComponent(q)}` })`; otherwise `tabs.create({ url: `${appUrl}#/?q=…` })`. A hash-only update fires `hashchange` with no reload (`hc` went 1 then 2 and a page marker survived) [VERIFIED: spike run16]. In `use-route.ts` extend `Route` to `{ name: 'library'; q?: string }`, parse `#/?q=`, and in `Library` seed with `changeQuery(q)`; then `history.replaceState(null, '', '#/')` so a reload does not re-seed and the same query can be sent twice (replaceState fires no event) [ASSUMED: standard behaviour, covered by the e2e mapping in UI-SPEC].

### Pattern 5: Shortcut hook
`commands.getAll()` returns `[{name:'_execute_action', description:'', shortcut:''}, {name:'open-palette', description:'Search', shortcut:'⇧⌘K'}]` on macOS [VERIFIED: spike run1; note the Mac string orders Shift before Command]. Select by command name (ignore `_execute_action`), blank string = unassigned. Parse into key caps in one pure helper with unit tests: Mac string = run of modifier symbols `⌃ ⌥ ⇧ ⌘` then the key; non-Mac = `+`-separated words [ASSUMED: format from the manifest docs, `Ctrl+Shift+K`; confirm on a Windows/Linux sample]. Since `commands.onChanged` does not exist in Chrome 156, UI-SPEC's "where available" clause means: re-read on `visibilitychange` and `window` `focus` (the user returns from `chrome://extensions/shortcuts` to the Diggit tab), and feature-detect `onChanged` anyway.

### Anti-Patterns to Avoid
- **Appending the iframe to `<html>` without the top layer:** invisible under fullscreen while still stealing keys (run4: `plain`).
- **`defineContentScript({ registration: 'runtime' })`:** adds `matches` to `host_permissions` (see Alternatives).
- **Synthetic `MouseEvent('click', { ctrlKey, metaKey })` for Cmd/Ctrl+Enter:** opened the tab as active (run15). Use `tabs.create({ active: false })`.
- **Global `action.setPopup({ popup })`:** a SW killed before the clear leaves every toolbar click opening the popup. Tab-scoped is safe (resets on navigation, verified).
- **Matching `executeScript` error text to decide the fallback:** production wording under `activeTab` differs from the probe; fall back on any rejection.
- **Reusing `useBrowseIds` for D-02:** it reads every id (`orderBy('sortDate').reverse().primaryKeys()`); the palette needs `limit(8)`.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Modal shell, focus trap, Esc, outside-click | Custom overlay | shadcn `dialog` (Base UI) per UI-SPEC A2 | Already decided; wrapper `className` overrides stay in app code |
| Drawing over fullscreen / host top layer | z-index wars, `exitFullscreen()` | Popover API top layer (`popover="manual"` + `showPopover()`) | Verified over fullscreen `<div>` and `<video>`; z-index cannot beat the top layer |
| Typed runtime messaging | Ad hoc `postMessage` between host and frame | `@webext-core/messaging` via the SW | A host page can spoof/receive `window.postMessage`; runtime messages reach only extension contexts |
| Key-cap parsing of the shortcut string | Per-component string splitting | One tested helper (`src/lib/shortcut.ts`) | UI-SPEC item 12 and Phase 5 reuse |
| Opening background tabs | Modified synthetic clicks | `tabs.create({ active: false })` | Spiked: synthetic modifiers ignored |
| Search, ranking, snippets, highlight, dates | A palette-specific engine | `useSearch`, `highlight`, `snippet`, `dates`, `safeHref` | Same ids as the full page by construction (QS success criterion 1) |

**Key insight:** every "hostile page" problem here is solved by letting the browser do it (cross-origin frame for key isolation, top layer for stacking, `activeTab` for permission), and every attempt to be clever from the page side (focus calls, synthetic clicks, z-index) failed in the spikes.

## Runtime State Inventory

Not a rename/refactor/migration phase. Omitted. (One piece of runtime state is *introduced*: the tab-scoped popup value, which is self-clearing on navigation; and the injected script's isolated-world global, which dies with the document.)

## Common Pitfalls

### Pitfall 1: Fullscreen hides the palette but not its focus
**What goes wrong:** Iframe on `<html>` while a page element is fullscreen: panel pixel equals the fullscreen background (hidden), yet typed text still went into the invisible frame [VERIFIED: spike run4, `plain` mode, both `<div>` and `<video>`].
**Why:** Fullscreen elements live in the top layer above normal content.
**How to avoid:** `popover="manual"` + `showPopover()` draws over both (panel `[255,255,255]` over fullscreen div and video, scrim darkened by 10%). Appending into `document.fullscreenElement` works for a `<div>` but not for `<video>` (keys then reached the host: `["a","b","c"]`).
**Warning signs:** E2E fixture with a fullscreened div and video, asserting panel visible and host keys empty.
**Residual:** the browser's own Esc exits fullscreen first [CITED: developer.mozilla.org/en-US/docs/Web/API/Fullscreen_API/Guide, "browsers typically use the Esc key to exit fullscreen mode"]; CDP cannot reproduce it, so this is a headed check. The scrim click still closes.

### Pitfall 2: `iframe.focus()` after load wipes the frame's input focus
**What goes wrong:** Host script calls `iframe.focus()` on load; the frame's input had focus already; afterwards `document.activeElement` in the frame was `<body>` and typed text vanished (input value empty) [VERIFIED: spike run3 default variants].
**How to avoid:** do not call `iframe.focus()` from the host script. The frame calls `input.focus()` itself on mount; with that alone typing worked, even when a host `<input>` had focus before (run14: frame `abc`, host input empty, host keys `[]`). Also re-focus on the frame window's `focus` event (the combination `iframe.focus()` + `window` focus handler also worked). Base UI's Dialog focus management runs inside the frame; re-test it, since the spike used a bare input.

### Pitfall 3: A host modal `<dialog>` makes the overlay inert
**What goes wrong:** With `dialog.showModal()` open on the host, the plain and the popover iframe both ignored clicks/typing and the host got `["x","y","z"]` [VERIFIED: spike run5].
**How to avoid:** append the iframe inside the top-most `dialog:modal` (typed text reached the frame, host keys `[]`). Non-native focus-trap libraries (Radix, MUI) that pull focus back on `focusin` are untested and may still win [ASSUMED]; keep it as a known limitation and add a fixture if cheap.

### Pitfall 4: PDFs are not rejected
**What goes wrong:** On an http(s) PDF tab `executeScript` resolved and the overlay rendered and accepted typing (screenshot checked) [VERIFIED: spike run1 and run9, headless; `document.contentType` was `application/pdf`]. QS-04 expects the popup.
**How to avoid:** `document.contentType !== 'text/html'` check first in the script (returns `'unsupported'`). `file://` PDFs fail without "Allow access to file URLs" and fall to the popup automatically.
**Open:** real-Chrome PDF viewer focus behaviour not tested (headed). See Open Question 1.

### Pitfall 5: `commands.onChanged` does not exist
**What goes wrong:** Code that subscribes unconditionally throws in the service worker or page at load.
**How to avoid:** feature-detect, re-read on focus/visibility [VERIFIED: spike; also not in `@types/chrome` 0.3.7 `commands` namespace; W3C webextensions issue 308 shows only Firefox implements it].

### Pitfall 6: Per-tab popup and "existing popup"
**What goes wrong:** `openPopup()` rejects with `Extension does not have a popup on the active tab.` if the tab-scoped popup is not set when called (or already cleared by an earlier concurrent run), and Chromium's other failure text is `Failed to open popup.` / `Cannot show popup for an inactive window...` / `Browser window has no toolbar.` [CITED: Chromium extension_action_api.cc constants]. The second press while a popup is open therefore ends in the fallback's `catch`.
**How to avoid:** serialize the fallback (single in-flight promise); on a failure call `openApp()`; before opening, check `runtime.getContexts({ contextTypes: ['POPUP'] })` and, if one exists, message it to `window.close()` (toggle, D-08 for the popup). The toggle-close of a live popup is untested headed.

### Pitfall 7: Relative links in the frame
Spiked: inside the dynamic-URL frame `location.href` and relative anchors resolve to the **real** extension URL (`chrome-extension://<id>/popup.html`), and a `target="_blank"` anchor opens it in a new foreground tab [VERIFIED: run15]. So `safeHref`'s `/app.html#/sample/…` demo links work. Plain mouse click on a row anchor can stay native; keyboard Enter and all Cmd/Ctrl paths go through `palette.open`.

### Pitfall 8: Cold-open budget includes the React bundle
UI-SPEC wants a typeable field within 200 ms of the open call; STACK measured 78-193 ms for a minimal frame. A React + Dexie + Base UI entry is heavier [ASSUMED]. Keep the palette entry free of `src/embed/*`, the search engine and kitchen-sink code, pre-warm the offscreen document from the SW (Pattern 1), and measure in the perf spec.

### Pitfall 9: Site shortcut collisions
Pages bind Cmd/Ctrl+Shift+K themselves (e.g. chat apps) [ASSUMED]. A registered command wins over the page, so the site loses that key; D-05 already chose the key, so only mention it in the settings copy if the user cares. If another extension holds the key Chrome leaves it unassigned, which D-07 covers.

## Code Examples

### Frame-side focus and close (palette entry)
```typescript
// Source: spikes/p6/ext/palette.js (run3/run14) + UI-SPEC Interaction Contract
useEffect(() => {
  const focus = () => inputRef.current?.focus();
  focus();
  window.addEventListener('focus', focus);           // the frame window gets focus when the iframe is focused
  return () => window.removeEventListener('focus', focus);
}, []);
// Esc / scrim / Enter-open -> bgMsg.sendMessage('palette.close')   (the SW tells the injected script to remove the frame)
```

### Sender check for palette messages (existing style)
```typescript
// Source: src/entrypoints/background.ts lines 99-102 (pattern), extended
bgMsg.onMessage('palette.open', async ({ data, sender }) => {
  if (sender.id !== browser.runtime.id || sender.tab?.id === undefined) throw new Error('Rejected: not the palette frame');
  if (!isOpenableUrl(data.url)) throw new Error('Rejected: url');          // https, or the app's own /app.html#/sample/
  await browser.tabs.create({ url: data.url, active: !data.background, openerTabId: sender.tab.id });
});
```

### Manifest additions (wxt.config.ts + scripts/assert-build.mjs)
```typescript
// minimum_chrome_version: openPopup needs 127 [CITED: action reference]. Values below were spiked in a probe manifest.
commands: {
  'open-palette': {
    suggested_key: { default: 'Ctrl+Shift+K', mac: 'Command+Shift+K' },
    description: 'Search your saved items from any page',
  },
},
web_accessible_resources: [{ resources: ['palette.html'], matches: ['http://*/*', 'https://*/*'], use_dynamic_url: true }],
permissions: [/* existing */ 'activeTab'],
minimum_chrome_version: '127',
```
`use_dynamic_url: true` worked: the host page saw `chrome-extension://d52948b7-…/palette.html` while the frame ran at the real origin with the real IndexedDB [VERIFIED: spike run8, run12]. A page embedding `chrome-extension://<real id>/palette.html` directly did NOT load the frame while `use_dynamic_url` was on (first run11 attempt: no palette frame appeared), and did load it when it was off, so dynamic URL is what stops a hostile page framing the palette by the known extension id [VERIFIED: spike run11]; it also hides the id from the page [CITED: developer.chrome.com web-accessible-resources: dynamic ID "generated per session"].
`assert-build.mjs` changes (current values quoted from lines 84-86 and the later `for (const key of ['content_scripts', 'externally_connectable', 'web_accessible_resources'])` loop): `permissions` becomes `activeTab,alarms,offscreen,scripting,storage,unlimitedStorage`; the `web_accessible_resources` key must be removed from the forbidden-key list and replaced by an exact check of the one entry; assert `commands` equals the entry above, `minimum_chrome_version`, still no `content_scripts`, no `host_permissions`, no `<all_urls>` string, no `default_popup`, plus the presence of `palette.html`, `palette-popup.html`, `palette-host.js`, `theme-init-palette.js`, and add `palette-host.js` to the network-call scan (it must contain no `fetch`/`XMLHttpRequest`).

### Reading the shortcut
```typescript
// Source: spikes/p6 run1 (Mac output "⇧⌘K"), run6 (callable from the frame)
const all = await browser.commands.getAll();
const cmd = all.find((c) => c.name === 'open-palette');
const shortcut = cmd?.shortcut ?? '';               // '' = unassigned (D-07)
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `openPopup()` policy-only | Any extension, no gesture check in source | Chrome 127 | The QS-04 fallback is possible from `onCommand` |
| Z-index for overlays | Top layer via Popover API | Chrome 114+ [ASSUMED] | Draws over fullscreen |
| Shadow-root content-script UI | Extension-origin iframe | STACK.md decision | Keys isolated (re-confirmed here) |
| `commands.onChanged` (Firefox 115) | Not in Chrome 156 | — | Poll on focus |

**Deprecated/outdated:** none relevant.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | A real Esc key press exits fullscreen before the palette sees it (CDP cannot dispatch the browser-level key) | Pitfall 1 | Low: scrim click still closes; Esc may work better than feared |
| A2 | A real shortcut press grants `activeTab` so `executeScript` works with no host permissions (docs say so; headless cannot press commands; the e2e build uses localhost host permissions instead) | Pattern 1 | HIGH: the whole overlay path would fail in production; needs one headed UAT with a real key press |
| A3 | `openPopup()` works for an unpinned extension and while a real PDF/chrome:// tab is active in a real window; popup toggle-close via message | Pitfall 6 | Medium: fallback might silently fail; the `openApp()` catch covers a rejection, not a no-show |
| A4 | The Chrome PDF viewer in headed Chrome lets the overlay keep keyboard focus | Pitfall 4 | Low if the `contentType` check ships (PDF goes to the popup anyway) |
| A5 | Non-Mac `getAll()` shortcut strings look like `Ctrl+Shift+K` | Pattern 5 | Low: parser unit tests with real samples from Windows/Linux |
| A6 | Chrome Web Store review accepts `web_accessible_resources` with http/https matches and `use_dynamic_url` for one palette page | Manifest | Medium: could need a justification at submission |
| A7 | Focus-trapping host libraries (Radix/MUI modals) may steal focus back from the iframe | Pitfall 3 | Low-medium: palette flickers/closes on such pages |
| A8 | `all: initial !important` cancels an inherited `pointer-events:none` from a host body | Pattern 2 | Low |
| A9 | Popover API shipped in Chrome 114, so `minimum_chrome_version: 127` covers it | State of the Art | None (127 > 114) |
| A10 | React/Dexie/Base UI frame meets the 200 ms typeable target | Pitfall 8 | Medium: measure; budget may need a lighter entry |
| A11 | `history.replaceState` to `#/` after seeding the query fires no event and avoids re-seeding on reload | Pattern 4 | Low |

## Open Questions (RESOLVED)

Resolved 2026-12-06: Q1 → CONTEXT D-09 (popup on PDFs via the contentType check), Q2 → D-10 (accept; second Esc closes), Q3 → D-11 (fixture + known limitation), Q4 → plan 06-04 Task 2 (second press closes the popup; headed check in 06-11).

1. **PDFs: overlay or popup?**
   - What we know: on an http(s) PDF the overlay opens and works in headless Chrome 156; QS-04 and ROADMAP SC4 say PDFs open the popup.
   - What's unclear: whether real headed Chrome keeps focus in the PDF viewer (A4).
   - Recommendation: ship the `document.contentType !== 'text/html'` check so PDFs (and SVG/XML/plain-text/image documents) use the popup, matching the requirement text. If the user prefers the overlay on PDFs, drop the check for `application/pdf` only after a headed focus test.

2. **Esc during fullscreen.** The palette draws over fullscreen (decided), but Esc exits fullscreen first. Accept (scrim click still closes, footer hint still says esc) or exit fullscreen up front? Recommendation: accept; no extra code.

3. **Hostile focus-trap host pages** (Radix, MUI, native `inert`-based): add one fixture and decide whether to document as known limitation. Recommendation: fixture + known limitation.

4. **Popup toggle (D-08 for the popup path).** Pressing the shortcut with the popup open: recommended behaviour is close it. Needs a headed check.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | build, tests | ✓ | v24.22.2 | — |
| pnpm | build | ✓ | 10.34.9 | — |
| Playwright Chromium (headless, extension-capable) | E2E, hostile fixtures | ✓ | Chrome 156 headless shell (`HeadlessChrome/156.0.0.0`), `chromium-1248` in the Playwright cache | — |
| Headed Chrome + real key press | A2, A3, A4, Esc-in-fullscreen, popup toggle, X/Reddit/YouTube/LinkedIn manual UAT | not exercised | — | Human-verify checkpoint at end of phase (`human_verify_mode: end-of-phase`). No headed browser was launched in this research |
| Network (Web Store reachability) | Web Store injection error probe | ✓ (probe reached chromewebstore.google.com) | — | CI may block it: assert only `executeScript` rejection via the fallback test hook on a `chrome://` page |

**Missing dependencies with no fallback:** none for automated work. **Human-needed:** one headed Chrome session with a real shortcut press on a normal page, a chrome:// page, the Web Store, a PDF, a fullscreen YouTube video, and the four real sites.

## Security Domain

`security_enforcement` is enabled (absent = enabled; config shows `true`, ASVS level 1).

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication / V3 Session | no | none involved |
| V4 Access Control | yes | Message handlers accept only `sender.id === runtime.id` plus `sender.tab` for `palette.*`; WAR limited to one page, dynamic URL |
| V5 Input Validation | yes | SW re-validates any URL passed in `palette.open` (https or the app's sample URL, same rule as `safeHref`); query for `#/?q=` passed through `encodeURIComponent` and parsed with `decodeURIComponent` in a try/catch like `parseRoute` |
| V6 Cryptography | no | — |
| V14 Configuration | yes | No `host_permissions`, no declared `content_scripts`, `activeTab` only; `assert-build.mjs` pins it |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Host page reads what the user types | Information disclosure | Cross-origin extension iframe; host capture listener saw `[]` (spiked); no `postMessage` channel to the host |
| Host page embeds `palette.html` itself (clickjack, fingerprint) | Spoofing / Info disclosure | `use_dynamic_url: true`; WAR `matches` http/https only. The frame shows library data only to its own origin; consider having the frame refuse to render unless the SW has armed that tab (optional hardening, not required) |
| Spoofed close/open messages | Tampering | `palette.close` travels SW → content script via `tabs.sendMessage`, never `window.postMessage` |
| Link opened with attacker-controlled scheme | Tampering | URL allow-list in the SW handler; `rel="noopener noreferrer"` on anchors; `javascript:`/`data:` fall back as in `safeHref` |
| Host CSS hides or covers the iframe | Denial of service | Inline `!important` styles + `all: initial` + top layer. An author `!important` rule cannot beat an inline `!important` declaration in the cascade [ASSUMED: cascade rules, not spiked against an adversarial stylesheet]; an optional closed shadow-root wrapper would also hide the iframe from host selectors (untested) |
| Over-broad permission (Web Store rejection, privacy) | Elevation | `activeTab` + runtime injection, no `<all_urls>`; the e2e-only localhost host permissions stay mode-gated |
| Query text in `app.html#/?q=` URL | Information disclosure | Stays on-device (history of the extension tab only); mention in `.planning/PRIVACY-NOTES.md` if the project tracks such notes |

## Project Constraints (from CLAUDE.md)

- Chrome desktop, Manifest V3; **no Diggit servers/accounts/analytics**; **read-only** against platforms (this phase adds no network at all).
- **shadcn/ui is the only component and token system**; no off-system styling: lint bans arbitrary values, raw palette colours, `style` props in `.tsx`. The host-frame inline styles live in a plain `.js` file (outside the `src/**/*.tsx` rules), kept in one constant with a comment (UI-SPEC Enforcement).
- Stack pins: WXT 0.21, React 19, TypeScript 6.0.x pinned, Tailwind 4.3.3, Base UI base (`render`, not `asChild`), pnpm on Node 24.
- Extension-origin iframe overlay, **no `<all_urls>` content script**, `commands` + `activeTab` + `scripting` runtime injection (STACK.md §1, §2).
- Keep message types disjoint per receiving context; heavy work stays in the offscreen document.
- E2E: Playwright `launchPersistentContext`, SW test hook because `commands` cannot be simulated; never hit real platforms in CI.
- GSD workflow: file changes go through a GSD command; session constraints here: stay on branch `phase-6-palette`, do not touch `.planning/HANDOFF.json` or `.continue-here.md`, no memory files.

## Sources

### Primary (HIGH confidence)
- Chromium source `chrome/browser/extensions/api/extension_action/extension_action_api.cc` (fetched via chromium.googlesource.com, main): `ActionOpenPopupFunction::Run` has no user-gesture check; error constants `kNoActiveWindowFound`, `kNoActivePopup` ("Extension does not have a popup on the active tab."), `kOpenPopupInactiveWindow`, `kFailedToOpenPopupGenericError`; responds in `OnShowPopupComplete` once the popup host exists
- First-party spikes, 2026-12-06, Playwright `chromium-1248` (Chrome 156 headless, macOS), scripts in `/Users/qandeelabbassi/Programming/Projects/Claude/diggit/.claude/worktrees/demo/spikes/p6/` (gitignored): run1 (restricted pages, `commands` surface, `getAll` format), run2/3/14 (keys, focus, transparency, sender.tab), run4 (fullscreen), run5 (modal dialog), run6/7/10 (popup fallback, `tabs.create`, POPUP context), run8/12/13 (dynamic URL, IDB/BroadcastChannel from frame, strict CSP), run9 (PDF), run11 (IDB with/without host permissions), run15 (link behaviour, synthetic ctrl click), run16 (hash-only `tabs.update`), run17 (no `tabs` permission needed)
- `node_modules/wxt/dist/internal/manifest.mjs` (runtime registration adds host permissions); `node_modules/@types/chrome/index.d.ts` (`commands` namespace has only `onCommand`/`getAll`; `openPopup` `@since Chrome 127`)
- Repo files read this session: `wxt.config.ts` (lines 14-79), `scripts/assert-build.mjs` (lines 62-103), `src/entrypoints/background.ts`, `src/hooks/use-search.ts`, `use-browse-ids.ts`, `use-rows.ts`, `use-route.ts`, `src/components/search-field.tsx`, `status-line.tsx`, `src/lib/test-hooks.ts`, `e2e/fixtures.ts`, `eslint.config.js`
- Lint probe: a scratch `.tsx` containing every class named in UI-SPEC Enforcement (`w-160 max-w-160 sm:max-w-160 h-14 max-h-114 h-114 min-h-48 top-1/5 translate-y-0 max-h-3/4 scheme-light dark:scheme-dark overscroll-contain overscroll-none group/row -my-1 data-open:animate-none data-closed:animate-none duration-0 wrap-anywhere w-7/10 w-19/20 leading-5 @max-narrow:hidden group-hover/button:bg-background group-aria-expanded/button:bg-background`) produced only `no-conflicting-classes` errors (my deliberate mashup), no unknown-class and no restricted-class errors, so these utilities pass the token lint (file deleted afterwards)

### Secondary (MEDIUM confidence)
- https://developer.chrome.com/docs/extensions/reference/api/action (openPopup Chrome 127+, `setPopup` tab scoping, "no popup" for `''`)
- https://developer.chrome.com/docs/extensions/develop/concepts/activeTab (command grants activeTab; revoked on navigation away; not granted on restricted pages)
- https://developer.chrome.com/docs/extensions/reference/api/commands (`getAll` shape, `suggested_key` rules, conflicts leave a command unassigned)
- https://developer.chrome.com/docs/extensions/reference/manifest/web-accessible-resources (`use_dynamic_url`)
- https://wxt.dev/guide/essentials/entrypoints.html (popup naming, unlisted pages)
- https://developer.mozilla.org/en-US/docs/Web/API/Fullscreen_API/Guide (Esc exits fullscreen; fullscreen elements in the top layer), https://developer.mozilla.org/en-US/docs/Web/API/Popover_API/Using (`manual` popovers, top layer)

### Tertiary (LOW confidence)
- https://github.com/w3c/webextensions/issues/308 (only Firefox implements `commands.onChanged`; consistent with the spike)

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, no new packages; WXT runtime-registration trap read from source
- Architecture: HIGH for the mechanics (spiked end to end except the real key press), MEDIUM for the production `activeTab` grant (A2)
- Pitfalls: HIGH for the five spiked ones; MEDIUM for the host-library focus-trap and PDF-in-headed-Chrome items

**Research date:** 2026-12-06
**Valid until:** 2027-01-05 for Chrome-behaviour claims (Chrome ships every 4 weeks; re-run `spikes/p6/run1.mjs` and `run4.mjs` after a major Chrome bump)

## UI-SPEC "Open Items for the Planner": research resolutions

| # | Item | Resolution |
|---|------|-----------|
| 2 | A2 Dialog class overrides win | Not verifiable without generating the file; kitchen-sink task. Fallback (repo wrapper around Base UI Dialog) stands |
| 11 | `theme-init-palette.js` | Correct approach: a classic script in `public/`. The iframe element's `color-scheme: light` plus no root scheme gave a transparent canvas on a `color-scheme: dark` host (spike run3: scrim pixel 32 to 29, no slab) |
| 12 | Shortcut parsing | Mac sample `⇧⌘K` captured; no `onChanged` in Chrome 156 (re-read on focus/visibility) |
| 13 | `tabs.create` for `chrome://extensions/shortcuts` | Works directly from the frame and from the SW, no `tabs` permission needed (run6, run17); route through the SW anyway so the close-after rule lives in one place |
| 14 | Popup 592px | Not testable headless (Playwright does not expose the popup as a Page; `getContexts` shows `POPUP`). Test the popup page as a tab at 640x592 for geometry; confirm real clipping in headed Chrome |
| 15 | Transparency | Confirmed (above); element-level `color-scheme: light !important` is the mechanism |
| 16 | `backdrop-blur` in a cross-process frame | Not measured; keep baselines independent of it (UI-SPEC already says so) |
| 17 | Fullscreen | Decided: popover top layer (Pitfall 1); Esc caveat recorded |
| 18 | Manifest strings | See Manifest additions; spiked with these exact values (probe used `description: "Search"`; use the UI-SPEC copy in the real manifest) |
| 19, 20 | Kbd-in-Button trap, Phase 5 adoption | Out of research scope; unchanged |

**E2E mapping (answers "how do we test without a real key press"):** the e2e manifest already holds `http://localhost/*` and `http://127.0.0.1/*` (wxt.config.ts line 44), so `executeScript` works on fixture pages without `activeTab`. Add an SW hook `diggitTestHooks.paletteCommand(tabId)` that calls the same `handlePaletteCommand` the real listener calls (the only untested piece is the gesture grant, A2). Fixtures to serve locally (one tiny server like `e2e/fake-*-server.ts`): hostile CSS + `html{font-size:6px}` and `40px`, `color-scheme: dark`, strict CSP (`frame-src 'none'`), capture-phase `window` keydown logger for `j k / ? space f`, fullscreen `<div>` and `<video>` with a click-to-fullscreen button, a host `showModal()` dialog, an http `.pdf`. Assert: host keys `[]`; panel visible (pixel) over fullscreen; typing works inside a host modal; scrim pixel dim is ~10%, not slab; popup path via `runtime.getContexts({ contextTypes: ['POPUP'] })` from the SW hook (for `chrome://version`, `page.bringToFront()` first: `openPopup` requires the active, focused window) and the popup page opened as a tab for rendering/baselines. Probe scripts to crib from live in `spikes/p6/` (local only).
