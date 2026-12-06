# Privacy Notes

Input for the Phase 7 privacy policy and the Web Store listing (LNCH-03). Source of truth for what Diggit reads from each platform and every page interaction it makes. Update this file whenever a connector changes how it touches a page.

## Principles

- All data stays on the device, in IndexedDB. There are no Diggit servers, no accounts, no analytics and no tracking.
- Diggit is read-only against every platform. It never saves, unsaves, likes, posts, follows or changes anything on a platform.
- Diggit reads with the accounts the user is already signed in to. It never asks for, stores or sends a platform password.
- LinkedIn access is an optional host permission, requested only after the user accepts the LinkedIn notice.

## Per platform

### Reddit

- What is read: the user's saved items, from Reddit's own JSON listing, using the existing Reddit login.
- When: on connect, on Sync now and on the automatic schedule.
- Page interactions: none. No page is opened and nothing is clicked or scrolled.

### YouTube

- What is read: the Watch Later and Liked lists. Diggit opens an inactive tab on youtube.com and reads the data the page itself already loaded.
- When: on connect, on Sync now and on the automatic schedule.
- Page interactions: one read-only browse continuation request per list page, sent from the extension with the signed-in session. No clicks, no scrolling, no writes.

### X

- What is read: the user's bookmarks, from the responses X's own page receives while it shows Bookmarks (also under History, then Bookmarks).
- Automatic runs: read the newest page in an inactive tab, without scrolling. No window opens.
- Sync now: opens a small window and scrolls the last loaded post into view, so X's own page loads the next page. Diggit only observes the responses.
- Page interactions: scrolling only. Diggit never sends its own request to X, never forges X headers and never calls X's Bookmarks endpoint directly.

### LinkedIn

- What is read: the user's saved posts (up to 5,000), from the post cards the page shows.
- Off by default. On only after the user reads and accepts the notice, and after Chrome's own permission prompt for linkedin.com.
- Runs only on Sync now (never on the automatic schedule, never on Sync all), in a small window.
- Page interactions: clicks only the "Show more results" button to load more, and reads the post cards. Nothing else on the page is clicked, typed into or scrolled for loading.
- No response hook on the shipped dom source, and LinkedIn messaging traffic is ignored: messages are never read or stored.
- The user can turn LinkedIn off at any time; turning it off revokes the host permission and the next turn-on shows the notice again.

## Quick search palette

The keyboard shortcut (Ctrl+Shift+K, Command+Shift+K on a Mac) opens Diggit search over the current page.

- Page interactions: the shortcut inserts one extension-origin iframe into the current page and removes it on close. Nothing else is added to the page.
- What the injected script reads: the document's content type and protocol (to know whether it can draw), the element that has focus (to give focus back on close) and whether a native modal dialog is open (to mount inside it). It reads no page text, no URL path, no cookies and no storage, and it sends nothing.
- Typed keys stay inside the extension frame. A page that listens for keys in the capture phase (global hotkeys, key loggers) hears nothing the user types in the palette.
- Nothing is written to the page: its classes, styles, scroll position and scroll lock are not changed, and the page's own dialogs and fullscreen state are left as they are. This is checked on hostile test pages before, during and after the palette is open.
- No permission beyond `activeTab`: the palette is injected only after the user presses the shortcut, on the tab they pressed it on. There is no host permission and no content script declared for it.
- "Open all N results in Diggit" passes the query to the full page in the extension's own URL hash (`app.html#/?q=...`). The full page clears the hash after reading it. The hash never leaves the device and is never sent to a page or a server (06-05 builds it).

### Expected behaviour on unusual pages

- D-10, fullscreen video: the palette draws above a fullscreen element. The browser handles the first Esc itself and exits fullscreen; the palette stays open until a second Esc, a click on the dimmed area or the shortcut. This is expected behaviour, not a defect.
- D-11, host dialogs and JS focus traps: when the page has a native modal dialog open, the frame is mounted inside it, so typing reaches the palette and the host dialog stays open after the palette closes. A page that uses a script-based focus trap (a focus listener that pulls focus back into its own dialog) may pull focus away from the palette field. This is a known limitation, not a blocker. Measured in the end-to-end test with a simple trap (a `focusin` listener that refocuses its own input): the palette field kept focus and held what was typed, the trap input stayed empty and the host recorded no key; the shortcut still closed the palette and left the host DOM unchanged. Libraries that also react to `focusout` or poll focus may behave differently, which is why this stays a documented limitation.

## What leaves the device

Nothing. Item text, titles, links, account names and search queries are never sent to Diggit or to any third party. The only network traffic is the reads above, made to the platform the user is already signed in to.

The one exception is opt-in and not part of this phase: a user-supplied embedding provider key (see the stack notes), which sends item text to the chosen provider only after prominent in-product consent.
