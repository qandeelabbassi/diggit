---
phase: "6"
slug: "quick-search-palette"
status: verified
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
created: "2026-12-06"
---

# Phase 6 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| Host web page ↔ injected `palette-host.js` | Runtime-injected classic script (activeTab + `scripting.executeScript`) inserts the frame host element | Reads only `contentType`, `protocol`, the focused element and the top-most `dialog:modal`; nothing leaves the page |
| Host web page ↔ `palette.html` iframe | Extension-origin, cross-origin frame in the top layer; no window message channel | Keystrokes stay inside the frame; the page sees only the iframe element |
| Palette frame / popup ↔ service worker | `chrome.runtime` messages `palette.open`, `palette.close`, `palette.openApp`, `shortcuts.open` | Item URL (allow-listed), query string; sender checked (`sender.id`, `sender.tab`) |
| Service worker ↔ toolbar action | Tab-scoped `setPopup` → `openPopup` → clear for the no-overlay fallback | Popup path only, per tab and per press |
| Full page ↔ `app.html#/?q=` | Query handed to the full page in its own extension tab | Query text, cleared with `replaceState` after reading |

---

## Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation | Status |
|-----------|----------|-----------|----------|-------------|------------|--------|
| T-06-01 | Information disclosure | palette frame keys | high | mitigate | Extension-origin iframe, no postMessage/page listener (`public/palette-host.js:30-36`); assert-build bans window messaging (`scripts/assert-build.mjs:254-256`); e2e host capture listener records `[]` | closed |
| T-06-02 | Spoofing | palette.html framed by a hostile page | medium | mitigate | Single WAR entry `palette.html`, http/https, `use_dynamic_url: true` (`wxt.config.ts:42-44`), pinned by assert-build (`:126-128`) | closed |
| T-06-03 | Spoofing | `palette.open` / `palette.close` | medium | mitigate | `sender.id` check, `sender.tab` required for close (`src/palette/messages.ts:29,38-40`); unit-tested; no `externally_connectable` | closed |
| T-06-04 | Tampering | URL in `palette.open` | high | mitigate | `resolveOpenUrl` allow-list (`src/lib/safe-href.ts:22-30`), null rejected (`messages.ts:30-31`); javascript:/data:/http:/file:/chrome: rejected in tests | closed |
| T-06-05 | Elevation of privilege | manifest permissions | high | mitigate | `activeTab` + runtime `executeScript` only; no host_permissions/content_scripts/default_popup/`<all_urls>` in production; pinned by assert-build (`:96-141`) and confirmed on the built manifest | closed |
| T-06-06 | Information disclosure | `palette-host.js` reading the page | medium | mitigate | Reads only contentType, protocol, activeElement, `dialog:modal`; assert-build scans it for network calls (`:245-252`) | closed |
| T-06-07 | Elevation of privilege | `diggitTestHooks.paletteCommand` | medium | mitigate | Inside `MODE !== 'production'` block (`background.ts:129-321`); absent from the production build | closed |
| T-06-08 | Denial of service | iframe element styling | medium | mitigate | `all:initial` + `!important` on every declaration, top layer via manual popover (`palette-host.js:25-52`); hostile reset fixture in e2e | closed |
| T-06-09 | Information disclosure | host modal / focus trap stealing keys | medium | mitigate | Mount inside top-most `dialog:modal` (`palette-host.js:40-46`); JS focus traps documented as D-11 limitation (`.planning/PRIVACY-NOTES.md:56`) | closed |
| T-06-10 | Tampering | host page state | low | mitigate | Appends only its own element; e2e asserts html/body class, style, overflow and scroll unchanged before/during/after | closed |
| T-06-11 | Information disclosure | query in `app.html#/?q=` | low | accept | See Accepted Risks Log | closed |
| T-06-12 | Spoofing | `palette.openApp` | medium | mitigate | Sender check, payload coerced to string (`messages.ts:46-47`); unit-tested | closed |
| T-06-13 | Tampering | hash parsing in `parseRoute` | low | mitigate | `encodeURIComponent` on write (`src/lib/app-url.ts:9`), decode in try/catch (`src/hooks/use-route.ts:24-36`); value only reaches React state | closed |
| T-06-14 | Tampering | background-open URL | medium | mitigate | Cmd/Ctrl+Enter, Cmd/Ctrl-click, middle-click all route through `palette.open` (`palette.tsx:525-579`) and the allow-list | closed |
| T-06-15 | Tampering | toolbar popup state | medium | mitigate | Tab-scoped `setPopup`, cleared in `finally`, one in-flight attempt (`src/palette/command.ts:87-133`); assert-build forbids `default_popup` | closed |
| T-06-16 | Spoofing | `{ diggitPopup: 'close' }` | low | accept | See Accepted Risks Log | closed |
| T-06-17 | Information disclosure | PDF and chrome:// tabs | low | accept | See Accepted Risks Log | closed |
| T-06-18 | Spoofing | `shortcuts.open` | low | mitigate | Sender check, fixed `SHORTCUTS_URL`, no input (`messages.ts:51-53`) | closed |
| T-06-19 | Elevation of privilege | `setShortcut` seam | medium | mitigate | Inside `enabled = MODE !== 'production'` (`src/lib/test-hooks.ts:9,81,100`); absent from the production build | closed |
| T-06-20 | Elevation of privilege | Phase 6 sink in the package | medium | mitigate | Kitchen-sink skipped in production (`wxt.config.ts:90-95`), assert-build fails if shipped (`:41-43`); absent from the build | closed |
| T-06-21 | Information disclosure | kitchen-sink baselines | low | mitigate | Fixture items only, no database (`Phase6Sink.tsx`); temporary profile | closed |
| T-06-22 | Information disclosure | recent saves shown over the host page | low | accept | See Accepted Risks Log (with caveat) | closed |
| T-06-23 | Information disclosure | overlay/popup baselines, perf attachments | low | mitigate | Synthetic sample libraries only; mkdtemp profiles; perf attachment holds timings only | closed |
| T-06-SC | Tampering | dependency installs | high | mitigate | `package.json` and `pnpm-lock.yaml` unchanged across the phase (`git diff --quiet 4f70498 HEAD` exits 0) | closed |

*Status: open · closed · open — below high threshold (non-blocking)*
*Severity: critical > high > medium > low — only open threats at or above workflow.security_block_on count toward threats_open*
*Disposition: mitigate (implementation required) · accept (documented risk) · transfer (third-party)*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-06-01 | T-06-11 | The `#/?q=` URL belongs to Diggit's own extension tab, stays on device, and is cleared with `replaceState` after reading (`App.tsx:232,237`); documented in PRIVACY-NOTES. | Plan-time threat model (06-05) | 2026-12-06 |
| AR-06-02 | T-06-16 | Only extension contexts can send runtime messages (no `externally_connectable`); the worst effect is closing Diggit's own popup. | Plan-time threat model (06-04) | 2026-12-06 |
| AR-06-03 | T-06-17 | The fallback reads nothing from the page; on non-HTML documents the injected script only checks `contentType` and returns `'unsupported'`. | Plan-time threat model (06-04) | 2026-12-06 |
| AR-06-04 | T-06-22 | The frame is cross-origin to the host with no message channel, so the page cannot read recent saves. **Caveat (audit 2026-12-06):** the iframe `src` sits in the host DOM, so after one open the page learns the session's dynamic URL and could re-frame `palette.html` until the browser restarts or the extension reloads; it still cannot read the frame, but could display it unprompted or overlay it for clickjacking (worst case: the user opens one of their own saved https items). Optional hardening (RESEARCH.md:442): the frame renders only when the service worker armed that tab. | Plan-time threat model (06-06); caveat pending user review | 2026-12-06 |

---

## Audit Notes (informational, not open threats at ASVS L1)

- **The build gate does not run in CI.** `scripts/assert-build.mjs` runs only via `pnpm verify:build`; `.github/workflows/ci.yml` builds but never asserts. T-06-02, 05, 06, 07, 15, 19 and 20 rely on that gate. It passes on the current build. Suggested: run `node scripts/assert-build.mjs` after `pnpm build` in CI.

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-06 | 24 | 24 | 0 | gsd-security-auditor (ASVS L1, block_on high) |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-06
