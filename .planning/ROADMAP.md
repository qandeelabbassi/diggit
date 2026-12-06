# Roadmap: Diggit

## Overview

Diggit is built in seven vertical slices. Each one ends with a build the user can load unpacked in Chrome and try. The first slice makes a sample library searchable by keyword on the foundation every later phase uses. Real Reddit saves then flow in through the shared sync engine, giving the first end-to-end test on real data. The core value, finding a saved item from a vague half-memory, comes next, measured on a real test set. The remaining platforms are then added from least to most fragile: YouTube, X, and LinkedIn last. The full view becomes the user's control centre. The command palette follows as its own risk-bearing slice, and the last phase adds first-run onboarding and submits Diggit to the Chrome Web Store.

## Phases

**Phase Numbering:**
- Integer phases (1, 2, 3): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

Decimal phases appear between their surrounding integers in numeric order.

- [x] **Phase 1: Searchable Sample Library** - Load Diggit in Chrome and find sample items by keyword in a full-page search, on the MV3, data and shadcn-only foundation (completed 2026-11-01)
- [x] **Phase 2: Reddit Sync End to End** - Real Reddit saved posts and comments sync in through the shared, resumable, polite sync engine and become searchable (completed 2026-11-02)
- [ ] **Phase 3: Half-Memory Search** - On-device meaning-based search merged with keyword results, tuned and proven on a real half-memory test set
- [ ] **Phase 4: YouTube, X and LinkedIn** - The remaining platforms land as self-contained connectors, from least to most fragile (LinkedIn last, opt-in), with failures isolated per platform
- [ ] **Phase 5: Full View and Settings** - Filter, sort and browse everything, see platform health and coverage, choose an embedding provider, and delete data
- [x] **Phase 6: Quick Search Palette** - A global shortcut opens an isolated command palette on any page, with popup fallback where overlays can't run (completed 2026-12-06)
- [ ] **Phase 7: Onboarding and Web Store Launch** - First-run onboarding with up-front privacy disclosure, a compliant packaged build, and Chrome Web Store submission

## Phase Details

### Phase 1: Searchable Sample Library

**Goal**: User can load Diggit unpacked in Chrome, open its full page, and find items in a sample library by keyword. This is built on the foundation every later phase reuses: MV3 scaffold, local database, off-thread search, and shadcn-only UI.
**Mode:** mvp
**Depends on**: Nothing (first phase)
**Requirements**: SRCH-01, SRCH-06, VIEW-01, SET-03, SET-04, LNCH-01
**Success Criteria** (what must be TRUE):
  1. After loading the unpacked extension and opening Diggit's full page, user can turn on demo mode and browse a sample library of X, Reddit, YouTube and LinkedIn items, newest first, without logging into any platform
  2. User can type keywords, including a partial word or a small typo, and find sample items by post text, title, author/handle, subreddit/channel or video description, with results updating as they type
  3. Each result shows its platform, author/handle, a snippet with matched words highlighted, and a date labelled "posted" or "saved"; clicking a result opens the original item
  4. With a 10k-item sample library loaded, scrolling the newest-first list stays smooth
  5. User can switch between light, dark and system theme and every screen follows it; a component styled outside shadcn/ui tokens fails the lint check

**Plans**: 6/6 plans complete

Plans:
- [x] 01-01-PLAN.md — Toolchain: package gate, exact-pinned WXT/React/TS/Tailwind/shadcn scaffold, token system, SET-04 lint gate with proof test
- [x] 01-02-PLAN.md — Walking skeleton: toolbar → app.html → Load sample library → Dexie (one transaction) → newest-first list, Playwright harness
- [x] 01-03-PLAN.md — Off-thread keyword search: offscreen Worker + MiniSearch behind SearchEngine, shared stemming tokenizer, 10k seeded library, index-lag hold hook
- [x] 01-04-PLAN.md — Results: virtualized highlighted ResultRows, posted/saved dates, sample item page, keyboard-first search field
- [x] 01-05-PLAN.md — Header, light/dark/system theme without flash, Demo library switch, all UI-SPEC states with deterministic E2E hooks, pickaxe + icons
- [x] 01-06-PLAN.md — Proof: kitchen sink screenshots + axe, 10k scroll trace, offscreen/versionchange checks, production build assertions

**UI hint**: yes

### Phase 2: Reddit Sync End to End

**Goal**: User's real Reddit saved posts and comments sync into Diggit and become searchable. They arrive through the shared sync engine that every later connector reuses, which provides resumable import, polite background sync and honest per-platform status.
**Mode:** mvp
**Depends on**: Phase 1
**Requirements**: CONN-01, CONN-03, CONN-06, SYNC-01, SYNC-02, SYNC-03, SYNC-05, SYNC-06, SYNC-07, SET-02
**Success Criteria** (what must be TRUE):
  1. User clicks Connect on Reddit, Chrome asks for Reddit site access only at that moment, and their saved posts and saved comments import and become searchable in the full page
  2. If Chrome closes or the extension restarts mid-import, the import resumes where it stopped. Resuming and later re-syncs never lose or duplicate items, and items that drop off Reddit's saved list (e.g. past its ~1,000 cap) stay searchable
  3. User sees Reddit's status (connected, syncing with item count, last synced time, or a plain-language error with the next step such as "Log in to Reddit") and can press "Sync now" for Reddit or for all platforms. New saves also arrive on their own in the background while Chrome is open, one request at a time with back-off
  4. When Reddit returns a response Diggit doesn't recognise, user sees "Diggit needs an update" for Reddit, and no items are deleted or reported as zero
  5. User can disconnect Reddit and is offered the option to delete its data. Diggit never changes anything on Reddit: the saved list and other account state are identical before and after any sync

**Plans**: 14/14 plans complete (02-14 gap closure pending)

Plans:
**Wave 1**
- [x] 02-01-PLAN.md — Data layer: Dexie v2 + shared connector types + atomic page store; zod legitimacy gate (wave 1)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 02-02-PLAN.md — Reddit connector: zod schemas, normaliser, error classification, contract tests (wave 2)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 02-03-PLAN.md — End-to-end tracer: fake-Reddit saves → GET-only transport → engine → Dexie → searchable; production manifest assertions (wave 3)
- [x] 02-04-PLAN.md — UI foundations: status derivation with u/{accountName}, syncedAgo, shadcn sheet/dialog/checkbox/item + lint override (wave 3)

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 02-05-PLAN.md — Live-transport spike tooling (probe, tab-fetch, sanitiser, spike build) + live spike in the user's Chrome (wave 4)

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 02-06-PLAN.md — Apply spike outcome: sanitised fixtures, schema/classify, 02-SPIKE.md decision, REDDIT_TRANSPORT (wave 5)

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 02-07-PLAN.md — Resume after Chrome close / extension restart (in-browser), lease, pacing, alarms, sync.run (wave 6)

**Wave 7** *(blocked on Wave 6 completion)*
- [x] 02-08-PLAN.md — Error taxonomy, persisted back-off, format-change safety (wave 7)

**Wave 8** *(blocked on Wave 7 completion)*
- [x] 02-09-PLAN.md — Incremental sync, accumulate-never-mirror, read-only lint (wave 8)
- [x] 02-10-PLAN.md — Platforms sheet: Connect at click, username, status/error rows, Sync now / Sync all, header indicator (wave 8)

**Wave 9** *(blocked on Wave 8 completion)*
- [x] 02-11-PLAN.md — Disconnect with optional delete, external revoke, mid-sync abort (wave 9)
- [x] 02-12-PLAN.md — Reddit result rows, first-run Connect a platform, importing states, demo independence (wave 9)

**Wave 10** *(blocked on Wave 9 completion)*
- [x] 02-13-PLAN.md — Kitchen sink + baselines, required 1,000-item perf, phase gate + live UAT (wave 10)

**Gap closure**
- [x] 02-14-PLAN.md — G-02-10: disconnect dialog max-w-lg + wrapping footer in the wrapper, geometry regression test, destructive-state baselines

**UI hint**: yes

### Phase 3: Half-Memory Search

**Goal**: A vague half-memory finds the right saved item in the top few results. Meaning-based search runs on-device and merges with keyword results, and its quality is measured on a real half-memory test set rather than assumed.
**Mode:** mvp
**Depends on**: Phase 2
**Requirements**: SRCH-02, SRCH-03, SRCH-04, SRCH-05, SRCH-07, EMB-01, QUAL-01, QUAL-02, QUAL-03, QUAL-04, QUAL-05
**Success Criteria** (what must be TRUE):
  1. User can describe a saved item in different words than it uses (e.g. "that agency subreddit thread about pricing") and the right item appears in the top few results, with keyword and meaning-based matches in one ranked list
  2. Each result shows why it matched: highlighted keywords, or a "similar in meaning" badge for meaning-only matches. Placeholder items like "[removed]" or "[Private video]" never surface as meaning matches
  3. Keyword results appear within ~100 ms as the user types at 10k items, and meaning-based results merge in shortly after (benchmarked at 10k and 50k). While the semantic index is still building, keyword search already works and the search page shows "semantic index N / M" and the model status
  4. Meaning-based search runs entirely on-device with the bundled model: the DevTools network tab shows no item text leaving the browser and no model download
  5. Running the half-memory test set (40-100 real queries, data never committed) reports top-3 hit rate, top-10 hit rate and MRR. Those numbers back each of these choices: the shipped embedding model (picked from 2-3 candidates), the merge weights, the similarity cut-off, and whether the on-device re-ranker ships

**Plans**: 10/10 plans executed

Plans:
**Wave 1**
- [x] 03-01-PLAN.md — Pure search core: embed text, vector index, RRF + meaning-only, re-rank slot, eval metrics/decision rules, 10k/50k bench
- [x] 03-02-PLAN.md — Approved install + hash-verified model fetch (copy-only shipping), Embedder with per-dtype embedder spaces, Node eval host

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 03-03-PLAN.md — Embed Worker in the offscreen document: CSP, env fetch guard, spikes S1/S2/S4, production build assertions
- [x] 03-04-PLAN.md — pnpm eval runner: candidates, tuning, OR-fallback, re-ranker trial, parity, numbers-only RESULTS, self-retrieval check

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 03-05-PLAN.md — Meaning search in the full page: Dexie v3 embeddings, resumable backfill per embedder space, two-stage search.semantic, badge
- [x] 03-06-PLAN.md — Dev-only eval helper (list/copy id/export) and personal-data guards

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 03-07-PLAN.md — Semantic status line: progress, ready tooltip, unavailable + Retry, milestones

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 03-08-PLAN.md — Swap rules, kitchen-sink/geometry/motion lock, offline EMB-01 proof at the embed Worker, 10k perf with S5 remedy

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 03-09-PLAN.md — User writes the real test set; measure candidates, parity, weights/floor, re-ranker; user decides with the numbers

**Wave 7** *(blocked on Wave 6 completion)*
- [x] 03-10-PLAN.md — Apply the approved model/tuning/re-ranker/embedder space, final RESULTS row, production UAT

**UI hint**: yes

### Phase 4: YouTube, X and LinkedIn

**Goal**: User's YouTube Watch Later and Liked videos, X bookmarks and (opt-in) LinkedIn saved posts sync and are searchable alongside Reddit. The connectors are added from least to most fragile: YouTube, then X, then LinkedIn last. Each is a self-contained connector, and one platform's failure never affects the others.
**Mode:** mvp
**Depends on**: Phase 2, Phase 3
**Requirements**: CONN-02, CONN-04, CONN-05, SYNC-04, SYNC-08
**Success Criteria** (what must be TRUE):
  1. User connects YouTube and their Watch Later and Liked videos import and are searchable; a video saved in both lists appears once
  2. User connects X and their bookmarks import through their existing logged-in session and are searchable alongside Reddit and YouTube items
  3. LinkedIn is off by default; turning it on shows a plain-language account-risk notice, and saved posts import only after the user accepts it
  4. When one platform fails (e.g. user is logged out of X), the other platforms keep syncing and every item stays searchable; repeated failures pause only the failing platform
  5. Each new platform is one self-contained connector: adding YouTube, X and LinkedIn changes no file in the Reddit connector, and its tests pass unchanged

**Plans**: 14/16 plans executed

Plans:
**Wave 1**
- [x] 04-01-PLAN.md — Shared seams: platform descriptor registry, per-platform dispatch, parallel resume, 3-strike pause (reset by a committed page), engine options (exhausted/drained), lists merge + syncState.lists, per-platform status copy, env-gated SC5 check

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 04-02-PLAN.md — Platforms UI generalisation: per-row state, paused + Try again, generic disconnect/attention, no remote thumbnails
- [x] 04-03-PLAN.md — YouTube connector (pure): both lists per page, lockup + legacy shapes, placeholders, relative dates
- [x] 04-04-PLAN.md — Capture session: MAIN-world hook via registerContentScripts, tiered modes, drained/stalled never an end, reaper (spike S4)
- [x] 04-05-PLAN.md — X connector (pure): Bookmarks parse, variants, error mapping, authoritative end vs drained/stalled

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 04-06-PLAN.md — YouTube end to end: in-page tab transport, single allow-listed browse POST, live row with lists
- [x] 04-08-PLAN.md — LinkedIn connector (pure): JSON-or-cards sources, card extractor, hook, URN dates, mixed types

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 04-07-PLAN.md — X end to end: runtime tier choice (visible deep walk, first-response auto), manifest/build gates, live row

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 04-09-PLAN.md — LinkedIn opt-in: risk-notice consent, manual-only visible sync (LINKEDIN_SOURCE dom), no-trace gates, live row

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 04-10-PLAN.md — Live spike prep: sanitiser, spike probes, runbook, user-run S1/S2/S3 (checkpoint)

**Wave 7** *(blocked on Wave 6 completion)*
- [x] 04-11a-PLAN.md — X paging past the first batch (scroll the last post into view, observe-only, /i/history), stall = partial import note

**Wave 8** *(blocked on Wave 7 completion)*
- [x] 04-11b-PLAN.md — Walk order: automatic newest-page reads, Sync now full walk with fast skip until firstImportDone, stop-at-known after, window-closed note, overflow, X_PAGING and window-note switches

**Wave 9** *(blocked on Wave 8 completion)*
- [x] 04-11c-PLAN.md — LinkedIn "Show more results" click loop (end, two idle clicks, 5,000 cap), stall note, messaging ignored

**Wave 10** *(blocked on Wave 9 completion)*
- [x] 04-11d-PLAN.md — Account names: X profile-link fallback in a 600px window, LinkedIn and YouTube extra sources, fixed fallbacks

**Wave 11** *(blocked on Wave 10 completion)*
- [ ] 04-11e-PLAN.md — Consent + privacy notes for the one click, UI-SPEC addendum with supersessions, 04-SPIKE.md, user live check (checkpoint)

**Wave 12** *(blocked on Wave 11 completion)*
- [ ] 04-12-PLAN.md — Isolation e2e (X logged out, others sync, pause X only), platform invariant, phase gate + live UAT

### Phase 5: Full View and Settings

**Goal**: The full view becomes the user's control centre. User can filter, sort and browse everything, see each platform's health and coverage, choose an embedding provider, and wipe their data.
**Mode:** mvp
**Depends on**: Phase 4
**Requirements**: VIEW-02, VIEW-03, VIEW-04, VIEW-05, SRCH-08, SET-01, EMB-02, EMB-03
**Success Criteria** (what must be TRUE):
  1. In the full view, user can filter by one or more platforms (with item counts per platform) and by date range (labelled honestly as posted or saved), and sort by relevance, newest or oldest
  2. The full view shows every connected platform with its status and "Sync now", total coverage counts, and a "still importing, results may be incomplete" banner while imports run
  3. An empty or zero-result search explains why: nothing indexed yet, still importing, or filters excluding everything
  4. User can opt in to their own OpenAI-compatible API key after a consent screen stating that item text will be sent to that provider, and can test the key. Switching provider re-embeds every item in the background while keyword search keeps working, and vectors from different models are never mixed
  5. User can delete all local Diggit data with one confirmation, after which the library is empty

**Plans**: TBD
**UI hint**: yes

### Phase 6: Quick Search Palette

**Goal**: From any web page, a keyboard shortcut opens Diggit's search as a command palette that is fully isolated from the page. Where an overlay can't run, the shortcut falls back to the extension popup.
**Mode:** mvp
**Depends on**: Phase 3, Phase 5
**Requirements**: QS-01, QS-02, QS-03, QS-04, QS-05
**Success Criteria** (what must be TRUE):
  1. Pressing the global shortcut on any normal web page, including X, Reddit, YouTube and LinkedIn, opens a palette over the page with the search box focused and the same results as the full page
  2. User can move through results with arrow keys, open one with Enter (new tab) or Cmd/Ctrl+Enter (background tab), and close the palette with Esc or a click outside it
  3. Typing in the palette never triggers the host page's own shortcuts (e.g. YouTube's playback keys). The palette looks and behaves the same on hostile pages: odd root font sizes, dark color schemes, strict CSP and fullscreen video
  4. On chrome:// pages, the Chrome Web Store and PDFs, the same shortcut opens the extension popup with the same search
  5. User can see the active shortcut inside Diggit and follow a link to change it

**Plans**: 13/13 plans complete (06-12, 06-13: UAT gap closure)

Plans:
**Wave 1**
- [x] 06-01-PLAN.md — Overlay shell tracer: open-palette command, injected iframe (palette-host.js), palette.html frame with a focused field, toggle (D-08), no-overlay path (D-09), manifest pinned in assert-build

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 06-02-PLAN.md — Search in the frame: same results as the full page capped at 50 (D-03), 56px PaletteRow (D-01), arrows/Enter/Esc, palette.open/close with sender and URL guards
- [x] 06-03-PLAN.md — Hostile pages: top layer over fullscreen, inside host modals, dark-host transparency, 6px/40px roots, strict CSP, global hotkeys, host untouched, JS focus trap (D-11), PRIVACY-NOTES (D-10, D-11)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 06-04-PLAN.md — Popup fallback (QS-04): chrome://, Web Store and PDFs open palette-popup.html for one press, toggle closes it, one in-flight attempt, toolbar unchanged
- [x] 06-05-PLAN.md — Open all N results (D-03): carries the query to the full page, reuses an open Diggit tab without a reload, hash reset, openApp guards

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 06-06-PLAN.md — Palette shell: modal Dialog over the scrim (D-04), recent saves (D-02), throttled label row, no slash hint, footer key hints
- [x] 06-07-PLAN.md — Shortcut hint on the full page (D-06): live commands.getAll, status-row hint with popover and Change shortcut, parser unit tests

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 06-08-PLAN.md — Background opens (Cmd/Ctrl+Enter, Check mark) and list states: first run, importing, error, loading, no match; PaletteView; shared importing helper

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 06-09-PLAN.md — Shortcut in the palette footer (D-06), unassigned state (D-07), live re-read, narrow-width rules

**Wave 7** *(blocked on Wave 6 completion)*
- [x] 06-10-PLAN.md — Kitchen-sink Phase 6 view: every palette and hint state, screenshots and axe in both schemes
- [x] 06-11-PLAN.md — Real-frame proof: geometry and overlay/popup baselines, reduced motion, 10k perf budgets, headed UAT list (D-10)

**Gap closure (UAT)**
- [x] 06-12-PLAN.md — G-6-7: overlay follows System dark (owner and frame root `color-scheme: light dark`), live theme/OS following in both palette surfaces, non-emulated e2e regression, UI-SPEC host frame contract
- [x] 06-13-PLAN.md — G-6-9 *(after 06-12: shared UI-SPEC and e2e build)*: no inline shortcut hint while the meaning-search-unavailable sentence shows, the sentence truncates to one line at every width (count gives way first, full text in a shadcn Tooltip while truncated) so no reason ever overlaps Retry at 1280/640/600/560, sink baselines, UI-SPEC rules, deferred item 1 closed

**UI hint**: yes

### Phase 7: Onboarding and Web Store Launch

**Goal**: A new user can install Diggit from the Chrome Web Store and get started safely. First-run onboarding discloses what stays private before reading anything, and the packaged build's permissions, disclosures and listing match what it actually does.
**Mode:** mvp
**Depends on**: Phase 6
**Requirements**: ONB-01, ONB-02, ONB-03, ONB-04, LNCH-02, LNCH-03, LNCH-04, LNCH-05
**Success Criteria** (what must be TRUE):
  1. On first run, user sees what Diggit does and what stays private, and nothing is read from any platform until they click to accept
  2. Onboarding shows which platforms the user appears logged into (saying "couldn't tell, try anyway" when unsure). The user then picks platforms, watches the first sync start with visible progress, and lands in a working search with partial results
  3. Onboarding teaches the shortcut, can be skipped, and can be reopened later from inside Diggit
  4. The packaged build requests only the permissions each feature needs, each with a written justification. It loads no remote code and works with the network disabled, except for platform sync and the opt-in API
  5. The privacy policy, store listing and in-product disclosure match actual behaviour and state that Diggit is not affiliated with X, Reddit, YouTube or LinkedIn. The source code is public and linked from the listing, and Diggit is submitted to the Chrome Web Store

**Plans**: TBD
**UI hint**: yes

## Planning Notes

Research flags per phase (from `.planning/research/SUMMARY.md`), for `/gsd-plan-phase`:

- **Phase 1**: LOW. Standard patterns. Covers research phase 1 plus the keyword half of research phase 2. Write UI-SPEC.md before planning (`/gsd-ui-phase 1`), since this is the first UI phase. Demo mode (LNCH-01) also serves as the test path for every later phase, and the synthetic 10k/50k fixture generator comes in here too. Verify Dexie `versionchange` behaviour with the offscreen document open.
- **Phase 2**: MEDIUM. Covers research phases 3 and 4. Spike Reddit auth first (cookie `.json` vs `oauth.reddit.com` + `token_v2`), along with the actual cap and the cursor-end behaviour. Needs an automated kill-the-service-worker-mid-backfill test. The persisted circuit breaker is built here and proven across platforms in Phase 4 (SYNC-04).
- **Phase 3**: HIGH. Covers the semantic half of research phase 2 plus research phase 5. Open questions: Worker inside the offscreen document, WebGPU device-loss recovery, fp16/q8 vector agreement, English-only vs multilingual, and how to build the golden set. Tag every vector with `embedderId` from day one; the user-facing provider switch (EMB-03) ships in Phase 5. Keep a re-rank slot after fusion whatever the trial decides.
- **Phase 4**: HIGH. Covers research phases 7, 8 and 9. Spike each platform before building its connector: YouTube browseIds, renderer shapes and SAPISIDHASH; X `x-client-transaction-id` (never forge it); the LinkedIn saved-posts endpoint (no public write-up). This is the heaviest phase. If it runs long, LinkedIn is last within it and can split cleanly into its own phase.
- **Phase 5**: MEDIUM. Covers part of research phase 10. Decide per-connector date semantics (posted vs saved) before building the date filter, and confirm OpenAI pricing at implementation time.
- **Phase 6**: MEDIUM. Research phase 6. Run the hostile-page spike first, then real-site `activeTab` tests, then `openPopup()` from a command handler (fall back to `windows.create`). Decide the idle policy.
- **Phase 7**: LOW-MEDIUM. Covers research phase 11 plus onboarding from research phase 10. Day-of-submission checks: package size limit, justification text for `unlimitedStorage` and `wasm-unsafe-eval`, and branding rules.

## Progress

**Execution Order:**
Phases execute in numeric order: 1 → 2 → 3 → 4 → 5 → 6 → 7

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Searchable Sample Library | 6/6 | Complete    | 2026-11-01 |
| 2. Reddit Sync End to End | 14/14 | Complete    | 2026-11-02 |
| 3. Half-Memory Search | 10/10 | In Progress | - |
| 4. YouTube, X and LinkedIn | 14/16 | In Progress | - |
| 5. Full View and Settings | 0/TBD | Not started | - |
| 6. Quick Search Palette | 13/13 | Complete    | 2026-12-06 |
| 7. Onboarding and Web Store Launch | 0/TBD | Not started | - |
