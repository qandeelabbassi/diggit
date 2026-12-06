# Phase 6: Quick Search Palette - Context

**Gathered:** 2026-12-06
**Status:** Ready for planning

<domain>
## Phase Boundary

A global keyboard shortcut opens Diggit's search as a command palette over the current web page. The palette is an extension-origin iframe, so the page's keys, CSS, fonts and CSP cannot reach or affect it, and it returns the same results as the full page. On pages where an overlay cannot run (chrome:// pages, the Chrome Web Store, PDFs), the same shortcut opens the extension popup with the same search. The user can see the active shortcut inside Diggit and follow a link to change it. Requirements: QS-01 to QS-05.

Built ahead of Phase 5 (Full View and Settings), by user choice. Anything that would naturally live in Settings gets a small reusable home now (see D-06) that Phase 5 can adopt. The palette has no filters, sort or settings of its own.

</domain>

<decisions>
## Implementation Decisions

### Palette look & results
- **D-01:** Compact two-line result rows of about 56px. Line 1: platform badge (text only, as on the full page), title, right-aligned date. Line 2: a one-line snippet with matched words highlighted. They reuse the full page's data, highlight and snippet helpers (`src/lib/highlight.tsx`, `src/lib/snippet.ts`, `src/lib/dates.ts`) and the "Similar in meaning" Badge rule for meaning-only matches. No thumbnails, which stay hidden until Phase 5 decides `img-src`. These are a new palette row component; the full page's 128px `ResultRow` is not reused as-is.
- **D-02:** Before the user types, the palette lists the newest saved items (about 8), as in the full page's newest-first browse (VIEW-01). The arrow keys and Enter work on them straight away.
- **D-03:** With a query, about 8 rows are visible and the list scrolls through the top 50 results. The last row is "Open all N results in Diggit", which opens or focuses the full page with the same query. The full list is not virtualized inside the palette.
- **D-04:** 640px wide, positioned about 20% from the top of the viewport (Raycast/Spotlight style), over a light dimmed scrim. The scrim is the same one the Sheet and AlertDialog use (`bg-black/10`, already lint-exempt for those generated files). A click on the scrim closes the palette. The footer shows keyboard hints using the existing `Kbd` component: ↑↓ move · ↵ open · ⌘/Ctrl↵ background · esc close.

### Shortcut & where it shows
- **D-05:** The suggested default shortcut is Ctrl+Shift+K, which Chrome shows as ⌘⇧K on Mac. It is declared as a `commands` entry (not `_execute_action`, which does not fire `onCommand`).
- **D-06:** The active shortcut is read live (`chrome.commands.getAll`) and shown in two places. (1) A `Kbd` hint at the right end of the full page's status line, directly under the search field ("⌘⇧K from any page"). Placement amended by the user on 2026-12-06 during UI-SPEC review: no field-width change and no layout shift when the shortcut loads; clicking it opens a small popover with a "Change shortcut" action that opens `chrome://extensions/shortcuts`. (2) The same "Change shortcut" link in the palette footer. Build it as one reusable component that Phase 5 Settings can drop in.
- **D-07:** If Chrome left the command unassigned (another extension holds the key), the hint becomes a quiet "No shortcut set · Set one" linking to `chrome://extensions/shortcuts`. There is no banner and no toast.
- **D-08:** Pressing the shortcut while the palette is open closes it (toggle) and returns focus to the page.

### Post-Research Decisions (user, 2026-12-06)
- **D-09:** PDFs get the popup, not the overlay (QS-04 taken literally). The injected palette host script returns `'unsupported'` when `document.contentType !== 'text/html'`, and the service worker then takes the popup fallback path. Research showed `executeScript` does not reject on an http(s) PDF tab, so this check is what routes PDFs to the popup.
- **D-10:** Esc during fullscreen video: accept Chrome's behaviour. The first Esc exits fullscreen at browser level; the palette stays open (drawn in the top layer) and closes on a second Esc, a scrim click or the shortcut. Document this as expected behaviour; it is not a defect.
- **D-11:** Host pages with JS focus traps (Radix/MUI-style modals): add a hostile-page fixture with a JS focus trap, mount the overlay inside the top-most native `dialog:modal` (fix found in research), and document any remaining JS focus-trap conflict as a known limitation. Not a phase blocker.

### Claude's Discretion
The user deferred these to Claude: "follow existing Diggit patterns". Research and planning should confirm each one rather than assume it.
- **Toolbar button & popup fallback:** keep the existing toolbar behaviour (`action.onClicked` opens or focuses the full page). For QS-04, the fallback path sets the popup only for that call (for example `action.setPopup` → `action.openPopup()` → clear), so a normal toolbar click still opens the full page. Research must verify that this sequence works from a `commands` handler on Chrome 127+, and that `executeScript` fails cleanly on chrome://, Web Store and PDF-viewer pages. The popup renders the same palette UI (same component, rows and keys) as an extension page.
- **Hostile-page behaviour:** the palette never modifies the host page beyond inserting and removing its own iframe host element. That means no scroll lock and no style changes on `html`/`body`. On close, focus returns to the element that had it before opening. Fullscreen video: draw over the fullscreen element if that's feasible, otherwise exit fullscreen before opening. Research decides and tests this as part of the hostile-page fixtures.
- **⌘/Ctrl+Enter:** opens the item in a background tab and leaves the palette open, so several items can be opened in a row. Enter opens the item in a new foreground tab and closes the palette.
- **Palette list primitive:** `cmdk` (shadcn `Command`, `shouldFilter={false}`) vs the Base UI combobox, per STACK.md's "revisit in the palette phase" note. Any new shadcn components needed (Command, Popover, Dialog) are added through the shadcn CLI and stay inside the token-only lint.
- Message names, iframe host element structure, z-index strategy, and how the palette and popup share code with `App.tsx`.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Stack and overlay architecture
- `.planning/research/STACK.md` §"Key Configuration" 1 and 2: manifest/commands/activeTab rules, the extension-origin iframe overlay (measured against a shadow root), the `openPopup()` fallback on restricted pages, E2E trigger via an SW test hook because `commands` cannot be simulated
- `.planning/research/STACK.md` §"Testing layout": hostile-CSS, strict-CSP, dark `color-scheme` and global-hotkey fixture pages; screenshot tests on the overlay frame

### Requirements and roadmap
- `.planning/ROADMAP.md` §"Phase 6: Quick Search Palette": goal and 5 success criteria
- `.planning/REQUIREMENTS.md` §"Quick Search": QS-01 to QS-05

### Design direction
- `.claude/skills/sketch-findings-diggit/SKILL.md` and `references/*.md`: tokens, indigo accent, Raycast-style keyboard hints, text-only platform badges, motion only in loading/empty/no-match
- `.planning/phases/03-half-memory-search/03-UI-SPEC.md`: the "Similar in meaning" Badge and its selected-row contrast rule (`bg-background` on a selected row)
- `.planning/phases/02-reddit-sync-end-to-end/02-UI-SPEC.md` §Enforcement: scrim (`bg-black/10`) lint exemption for generated overlay files

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/hooks/use-search.ts` (`useSearch`, `ensureOffscreen`): keyword-first reply, then the meaning merge, with stale-reply dropping. Works from any extension-origin page, so the iframe palette and the popup can both use it unchanged.
- `src/hooks/use-browse-ids.ts` + `src/hooks/use-rows.ts`: newest-first ids and block `bulkGet` of row data (D-02 recent saves).
- `src/lib/highlight.tsx`, `src/lib/snippet.ts`, `src/lib/dates.ts`, `src/lib/safe-href.ts`: snippet, highlight, posted/saved date label and safe link for the compact row.
- `src/components/ui/kbd.tsx`, `badge.tsx`, `tooltip.tsx`, `input-group.tsx`: footer hints, platform badge, search field.
- `src/components/result-row.tsx`: reference for the meta fields and the Badge contrast rule. Its 128px layout is not reused (D-01).

### Established Patterns
- The full page's keyboard model in `src/entrypoints/app/App.tsx` (`selectedIndex`, `aria-activedescendant` via `optionId`, document `keydown`): mirror it for the palette listbox.
- Test seams live in `src/lib/test-hooks.ts`, guarded by `MODE !== 'production'`. The E2E palette trigger should be an SW test hook in the same style.
- The manifest is built in `wxt.config.ts` as a function of mode. Minimal permissions with written justifications. `scripts/assert-build.mjs` pins the production manifest and CSP, so the new `commands`/`activeTab` entries must be added there too.
- shadcn/Base UI tokens only. `eslint.config.js` bans arbitrary values and palette colours in app code.

### Integration Points
- `src/entrypoints/background.ts`: add `commands.onCommand` → inject the palette (`scripting.executeScript` with `activeTab`), toggle on a second press, and fall back to the popup. `openApp()` already exists for "Open all N results in Diggit".
- New entrypoints: the palette iframe page (extension origin, listed in `web_accessible_resources` for the injected frame only), the injected content script (runtime-registered, not declared in `content_scripts`), and a popup page.
- `src/components/search-field.tsx` / `App.tsx`: the shortcut hint (D-06) sits beside the full page's search field.
- `e2e/`: new hostile-page fixtures and overlay screenshot baselines (Linux baselines exist in CI since quick task 261206-1go).

</code_context>

<specifics>
## Specific Ideas

- Raycast/Spotlight feel: top-third placement, instant focus, visible keyboard hints in the footer.
- "Open all N results in Diggit" as the bridge from the palette to the full page, carrying the query.
- The shortcut hint component is built once and reused by Phase 5 Settings.

</specifics>

<deferred>
## Deferred Ideas

- Keyboard actions on a result (copy link, filter to author): already tracked as v2 **QS-06**.
- Filters and sort inside the palette: Phase 5 adds them to the full view; the palette stays query-only.

</deferred>

---

*Phase: 06-quick-search-palette*
*Context gathered: 2026-12-06*
