# Diggit

## What This Is

Diggit is a Chrome extension that lets people search everything they've saved across different platforms from one place. It pulls in saved items from X bookmarks, Reddit saves, YouTube Watch Later / Liked, and LinkedIn saved posts using the accounts the user is already logged into, indexes them on-device, and lets the user find any of it with exact keywords or a vague half-memory ("that thread about pricing for agencies"). It is built for a public Chrome Web Store launch.

## Core Value

A vague half-memory finds the right saved item in the top few results, instantly, no matter which platform it was saved on.

## Business Context

- **Customer**: Anyone who saves content across X, Reddit, YouTube and LinkedIn and can't find it again — public Chrome Web Store users
- **Revenue model**: Free in v1 (payments explicitly out of scope)
- **Success metric**: Half-memory queries surface the right item in the top few results; search feels instant at 10k+ items; one platform breaking never breaks the rest
- **Strategy notes**: —

## Requirements

### Validated

(None yet — ship to validate)

### Active

**Sync / connectors**
- [ ] Pull saved items using the user's existing logged-in browser sessions (no OAuth apps, no Diggit accounts)
- [ ] X / Twitter bookmarks
- [ ] Reddit saved posts and saved comments
- [ ] YouTube Watch Later and Liked videos
- [ ] LinkedIn saved posts
- [ ] Full backfill on first sync, then automatic periodic incremental sync in the background while Chrome is open, plus a manual "Sync now"
- [ ] Each platform is an isolated connector behind one shared interface — adding a platform is additive and cannot affect the others
- [ ] Per-platform sync status (connected / syncing / last synced / error with a clear human explanation); a failing platform never blocks sync or search of the others
- [ ] Strictly read-only — never writes, unsaves, likes or otherwise mutates anything on any platform

**Indexing & search**
- [ ] Index what the platform shows: post text, titles, author/handle, subreddit, video title and description, dates, URL
- [ ] Exact keyword search
- [ ] Meaning-based (semantic) search that handles vague half-memories
- [ ] Keyword and semantic combined into one ranked result list
- [ ] Embeddings computed on-device by default (nothing leaves the browser)
- [ ] Opt-in setting to use the user's own embedding API key (e.g. OpenAI) instead of on-device, clearly explained as sending item text off-device
- [ ] Search feels instant (results as you type) with 10k+ items indexed
- [ ] Each result shows its source platform and links back to the original

**Experience**
- [ ] Global keyboard shortcut opens a command-palette style search: an overlay on the current page where possible, falling back to the extension popup where overlays can't run (chrome:// pages, Web Store, etc.)
- [ ] Full view (extension page) with filters by platform and date, connected-platform status, and sync trigger
- [ ] First-run onboarding: explains what Diggit does and what stays private, shows which platforms are detected as logged in, starts the first sync
- [ ] Clean, minimal design in light and dark mode
- [ ] All data stored locally on the device; no accounts, no analytics/tracking

**Launch**
- [ ] Built to Chrome Web Store standards (Manifest V3, minimal justified permissions, privacy policy / data disclosure) and submitted at the end of v1

### Out of Scope

- Instagram, TikTok — deferred to later platforms; architecture must make them additive
- Mobile — Chrome desktop extension only
- Cloud sync / multi-device — conflicts with private-by-default; data stays on device
- User accounts — no Diggit accounts; uses existing platform sessions only
- Payments — v1 is free
- Diggit-hosted backend / embedding proxy — cloud embeddings only via the user's own key, so no server
- Indexing deep content (YouTube transcripts, Reddit comment threads, linked article text) — v1 indexes what the platform shows; deeper content is a later recall improvement
- Any write action on platforms (unsave, organize, like) — read-only principle

## Context

- **No official APIs fit.** None of the four platforms offers free, account-less API access to a user's saved items. Connectors read them through the user's logged-in session the way the site itself does (internal endpoints / page data). These change without notice, so connector fragility is the main ongoing risk and the reason for the isolation + clear-status requirements.
- **Rate limits & account safety.** Background sync must be polite (throttled, incremental, backoff) so users' accounts are never flagged.
- **Public launch.** Chrome Web Store review scrutinizes host permissions and data handling; permissions must be minimal and justified, with a clear privacy disclosure.
- **Overlay on arbitrary pages.** The command palette is injected into third-party pages as an extension-origin iframe (research showed a shadow root leaks keystrokes to the host page); host-page CSS, font sizes and z-index must not affect it, and it must not affect the page.
- **Scale.** Target 10k+ items; indexing, embedding and search must not block the UI (offscreen document / worker).
- **Working style.** The user wants an approach and stack proposed before building, then small, testable increments.

## Constraints

- **Platform**: Chrome desktop, Manifest V3 — required for the Web Store
- **Privacy**: All user data on-device; no Diggit servers, accounts, analytics or tracking — core product principle
- **Safety**: Read-only against all platforms — core product principle
- **Performance**: Search feels instant with 10k+ items — core success criterion
- **Resilience**: Connector failures are isolated and clearly reported — core success criterion
- **UI consistency**: shadcn/ui is the only component and token system; no off-system styling — avoid UI drift as the project grows
- **Stack** (confirmed by research, see `.planning/research/STACK.md`): WXT on Vite, React 19 + TypeScript 6.0 (pinned), Tailwind 4 + shadcn/ui, MiniSearch (keyword) + flat Float32Array vector scan + own RRF fusion (replaces Orama: ~100 ms vs ~280 ms hybrid at 50k), Transformers.js with a bundled embedding model in a Worker inside the offscreen document, IndexedDB via Dexie, pnpm on Node 24 LTS

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Public Chrome Web Store launch as v1 target | User wants a public product; drives MV3 compliance, permissions minimalism and polish | — Pending |
| Use existing logged-in sessions, not official APIs | No official API exposes saved items for a free, account-less extension | — Pending |
| Isolated connector per platform behind one interface | New platforms must be additive; one failing must not affect others | — Pending |
| On-device embeddings by default; opt-in user-supplied API key | Keeps "private by default" while allowing higher quality for users who choose it; no Diggit server | — Pending |
| Index what the platform shows (no transcripts/articles) in v1 | Fast and reliable; deeper content deferred | — Pending |
| Auto background sync + manual "Sync now" | Saved items stay fresh without user effort | — Pending |
| Quick search: page overlay with popup fallback | Command-palette feel where possible; works everywhere | — Pending |
| WXT + React + TypeScript | MV3-native, Vite-based; mature command-palette ecosystem | ✓ Confirmed by research |
| MiniSearch + own vector scan + RRF instead of Orama | ~3x faster hybrid at 50k, exact vector search, tunable fusion | — Pending |
| Search quality is measured: half-memory test set picks the model, tunes fusion, and decides whether a local re-ranker ships | Quality claims need numbers, not guesses | — Pending |
| shadcn/ui as the sole component + token system | Prevents UI drift; CSS-variable tokens give light/dark for free; components owned in repo | — Pending |
| Drift guardrails: lint bans non-token classes and arbitrary values; kitchen-sink page; UI-SPEC.md before first UI phase | shadcn alone doesn't stop ad-hoc `className` styling | — Pending |
| Overlay as an extension-origin iframe, not a shadow root | Shadow root leaked keystrokes to the host page in testing; iframe isolates input, CSS and fonts | — Pending |
| v1 success = half-memory recall, instant at 10k+, survives breakage; store submission is the final step | User's stated "done" signals | — Pending |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-10-20 after research and requirements*
