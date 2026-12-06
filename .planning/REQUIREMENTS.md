# Requirements: Diggit

**Defined:** 2026-10-20
**Core Value:** A vague half-memory finds the right saved item in the top few results, instantly, no matter which platform it was saved on.

## v1 Requirements

Requirements for the initial public release. Each maps to one roadmap phase.

### Connectors

- [x] **CONN-01**: User can connect and disconnect each platform individually; Diggit asks for a platform's site access only when the user connects that platform
- [x] **CONN-02**: User's X bookmarks are imported using their existing logged-in session
- [x] **CONN-03**: User's Reddit saved posts and saved comments are imported using their existing logged-in session
- [x] **CONN-04**: User's YouTube Watch Later and Liked videos are imported using their existing logged-in session
- [x] **CONN-05**: User's LinkedIn saved posts are imported; LinkedIn is off by default and is enabled only after the user accepts a plain-language account-risk notice
- [x] **CONN-06**: On first connect, Diggit imports the platform's full saved history, and the import resumes where it stopped after the browser closes or the extension restarts, without losing or duplicating items

### Sync

- [x] **SYNC-01**: Connected platforms sync new saves automatically in the background while Chrome is open, at a polite pace (one request at a time per platform, backing off when the platform asks it to)
- [x] **SYNC-02**: User can trigger "Sync now" for one platform or for all platforms
- [x] **SYNC-03**: User can see each platform's status: connected, syncing (with item count), last synced time, or an error with a plain-language explanation and what to do next
- [x] **SYNC-04**: A failing platform never stops sync or search for the other platforms; repeated failures pause only that platform
- [x] **SYNC-05**: When a platform's response format changes, user sees a "Diggit needs an update" error for that platform; Diggit never treats an unrecognised response as "0 items" or deletes anything because of it
- [x] **SYNC-06**: Items stay searchable after they drop off a platform's saved list (e.g. past Reddit's 1,000-item cap), and re-syncs never create duplicates
- [x] **SYNC-07**: Diggit never changes anything on any platform (no unsave, like, or other write action)
- [ ] **SYNC-08**: A new platform can be added as one self-contained connector without changing any existing connector

### Search

- [x] **SRCH-01**: User can find items by exact keywords across post text, titles, author/handle, subreddit/channel and video description, with prefix matching and typo tolerance
- [ ] **SRCH-02**: User can find an item by describing it in different words than it uses (meaning-based search)
- [ ] **SRCH-03**: Keyword and meaning-based matches appear together in one ranked list
- [ ] **SRCH-04**: Results update as the user types: keyword results within ~100 ms at 10k items, with meaning-based results merging in shortly after (benchmarked at 10k and 50k items)
- [ ] **SRCH-05**: Keyword search works immediately while meaning-based indexing is still running, and user can see its progress ("semantic index N / M") and model status
- [x] **SRCH-06**: Each result shows its platform, author/handle, a snippet with matched words highlighted, a date labelled as posted or saved, and opens the original item
- [ ] **SRCH-07**: Each result shows why it matched: highlighted keywords, or a "similar in meaning" badge for meaning-only matches
- [ ] **SRCH-08**: An empty or zero-result search explains why (nothing indexed yet, still importing, or filters excluding everything)

### Search Quality

- [ ] **QUAL-01**: A test set of 40-100 real half-memory queries with their expected items scores search by top-3 hit rate, top-10 hit rate and average rank (MRR), and is re-run on every search change (the queries' data is never committed)
- [ ] **QUAL-02**: The default on-device embedding model is chosen by comparing 2-3 candidates (including mdbr-leaf-ir, bge-small and one larger model) on the test set, weighing quality against size and speed
- [ ] **QUAL-03**: The keyword/meaning merge weights and the minimum-similarity cut-off are tuned on the test set
- [ ] **QUAL-04**: An on-device re-ranker is trialled on the test set and ships only if it clearly improves results within the speed budget; the search pipeline has a re-rank slot either way
- [ ] **QUAL-05**: The text embedded for each item includes its context (platform, subreddit/channel, author) and skips placeholders like "[removed]" or "[Private video]"

### Embeddings

- [ ] **EMB-01**: By default, embeddings are computed on the user's device with a model bundled in the extension; no item text leaves the browser and nothing is downloaded at runtime
- [ ] **EMB-02**: User can opt in to their own OpenAI-compatible API key for embeddings, after a consent screen that states item text will be sent to that provider, and can test the key
- [ ] **EMB-03**: Switching embedding provider or model re-embeds all items in the background while keyword search keeps working, and vectors from different models are never mixed

### Quick Search

- [x] **QS-01**: A global keyboard shortcut opens a command-palette search over the current page with the search box focused
- [x] **QS-02**: User can move through results with arrow keys, open one with Enter (new tab) or Cmd/Ctrl+Enter (background tab), and close with Esc or a click outside
- [x] **QS-03**: Keys typed into the palette never reach the host page, and the palette looks and behaves the same on every site
- [x] **QS-04**: On pages where the palette can't open (chrome:// pages, the Web Store, PDFs), the shortcut opens the extension popup with the same search
- [x] **QS-05**: User can see the active shortcut in Diggit and follow a link to change it

### Full View

- [x] **VIEW-01**: User can browse all saved items newest first without a query, scrolling smoothly at 10k+ items
- [ ] **VIEW-02**: User can filter by one or more platforms, with item counts per platform
- [ ] **VIEW-03**: User can filter by date range, with dates labelled honestly as posted or saved
- [ ] **VIEW-04**: User can sort by relevance (with a query), newest or oldest
- [ ] **VIEW-05**: User can see connected platforms, their status, "Sync now", total coverage counts, and a "still importing, results may be incomplete" banner during imports

### Onboarding

- [ ] **ONB-01**: On first run, user sees what Diggit does and what stays private, and must click to accept before any data is read
- [ ] **ONB-02**: Onboarding shows which platforms the user appears to be logged into, and says "couldn't tell, try anyway" instead of erroring when detection fails
- [ ] **ONB-03**: User picks which platforms to connect, the first sync starts with visible progress, and user lands in a working search with partial results
- [ ] **ONB-04**: Onboarding teaches the shortcut, can be skipped, and can be reopened later

### Settings & Data

- [ ] **SET-01**: User can delete all local Diggit data with one confirmation
- [x] **SET-02**: User can delete one platform's data, and is offered this when disconnecting it
- [x] **SET-03**: User can choose light, dark or system theme
- [x] **SET-04**: All UI uses the shadcn/ui components and tokens only; off-system styling fails the lint check

### Launch

- [x] **LNCH-01**: User (and Web Store reviewers) can try search on sample data in a demo mode, without logging into any platform
- [ ] **LNCH-02**: The extension requests only the permissions each feature needs, each with a written justification, loads no remote code, and works from the packaged build with the network disabled (except platform sync and the opt-in API)
- [ ] **LNCH-03**: A privacy policy, store listing and in-product disclosure all match actual behaviour, and the listing states Diggit is not affiliated with X, Reddit, YouTube or LinkedIn
- [ ] **LNCH-04**: The source code is public and linked from the store listing
- [ ] **LNCH-05**: Diggit is submitted to the Chrome Web Store

## v2 Requirements

Deferred. Tracked but not in the current roadmap.

### Data

- **DATA-01**: User can export all items to JSON/CSV and import them back (backup for items past platform caps)
- **DATA-02**: User can copy diagnostics (platform and error codes only, never item text) for bug reports
- **DATA-03**: User can import platform data exports (Reddit export, LinkedIn Saved CSV) for history beyond the live session
- **DATA-04**: User can set sync frequency per platform (hourly, daily, manual only)

### Search

- **SRCH-09**: Recent saves get a small tie-break boost
- **SRCH-10**: User can narrow with inline filters (`r/webdev`, `from:@handle`, `youtube:`) shown as removable chips
- **SRCH-11**: Opt-in cloud re-ranker (e.g. Cohere) with the user's own key, behind the re-rank slot
- **QS-06**: Keyboard actions on a result: copy link, open in background, filter to this author

### Later

- **LATER-01**: Instagram and TikTok connectors
- **LATER-02**: Deep content indexing (YouTube transcripts, Reddit comment threads, linked articles)
- **LATER-03**: Opt-in "ask your saves" with the user's own key
- **LATER-04**: Other browsers (Firefox, Edge)

## Out of Scope

| Feature | Reason |
|---------|--------|
| Mobile | Chrome desktop extension only |
| Cloud sync, multi-device, any Diggit server or embedding proxy | Breaks "data stays on device"; creates liability |
| User accounts | Uses existing platform sessions only |
| Payments, Pro tier, item caps | v1 is free; caps undercut "instant at 10k+" |
| Any write action on platforms (unsave, like, organize) | Read-only principle; account-flag risk |
| Tags, folders, notes, AI auto-tagging | Bet is that search replaces organizing; auto-tag pulls toward cloud LLMs |
| General web-page bookmarking | Scope creep into a crowded space |
| Notion / Sheets / Obsidian integrations | Moves data off-device; maintenance burden |
| Telemetry, analytics, crash reporting | Contradicts the privacy promise |
| Archiving media / offline snapshots | Storage, copyright and ToS risk |
| Hooking platforms' save buttons | Touches platform pages; blurs read-only line; more permissions |
| Aggressive polling | Flags accounts; violates polite sync |
| Sharing / public collections | Needs a server and accounts |

## Traceability

Which phases cover which requirements. Updated during roadmap creation.

| Requirement | Phase | Status |
|-------------|-------|--------|
| CONN-01 | Phase 2 | Complete |
| CONN-02 | Phase 4 | Complete |
| CONN-03 | Phase 2 | Complete |
| CONN-04 | Phase 4 | Complete |
| CONN-05 | Phase 4 | Complete |
| CONN-06 | Phase 2 | Complete |
| SYNC-01 | Phase 2 | Complete |
| SYNC-02 | Phase 2 | Complete |
| SYNC-03 | Phase 2 | Complete |
| SYNC-04 | Phase 4 | Complete |
| SYNC-05 | Phase 2 | Complete |
| SYNC-06 | Phase 2 | Complete |
| SYNC-07 | Phase 2 | Complete |
| SYNC-08 | Phase 4 | Pending |
| SRCH-01 | Phase 1 | Complete |
| SRCH-02 | Phase 3 | Pending |
| SRCH-03 | Phase 3 | Pending |
| SRCH-04 | Phase 3 | Pending |
| SRCH-05 | Phase 3 | Pending |
| SRCH-06 | Phase 1 | Complete |
| SRCH-07 | Phase 3 | Pending |
| SRCH-08 | Phase 5 | Pending |
| QUAL-01 | Phase 3 | Pending |
| QUAL-02 | Phase 3 | Pending |
| QUAL-03 | Phase 3 | Pending |
| QUAL-04 | Phase 3 | Pending |
| QUAL-05 | Phase 3 | Pending |
| EMB-01 | Phase 3 | Pending |
| EMB-02 | Phase 5 | Pending |
| EMB-03 | Phase 5 | Pending |
| QS-01 | Phase 6 | Complete |
| QS-02 | Phase 6 | Complete |
| QS-03 | Phase 6 | Complete |
| QS-04 | Phase 6 | Complete |
| QS-05 | Phase 6 | Complete |
| VIEW-01 | Phase 1 | Complete |
| VIEW-02 | Phase 5 | Pending |
| VIEW-03 | Phase 5 | Pending |
| VIEW-04 | Phase 5 | Pending |
| VIEW-05 | Phase 5 | Pending |
| ONB-01 | Phase 7 | Pending |
| ONB-02 | Phase 7 | Pending |
| ONB-03 | Phase 7 | Pending |
| ONB-04 | Phase 7 | Pending |
| SET-01 | Phase 5 | Pending |
| SET-02 | Phase 2 | Complete |
| SET-03 | Phase 1 | Complete |
| SET-04 | Phase 1 | Complete |
| LNCH-01 | Phase 1 | Complete |
| LNCH-02 | Phase 7 | Pending |
| LNCH-03 | Phase 7 | Pending |
| LNCH-04 | Phase 7 | Pending |
| LNCH-05 | Phase 7 | Pending |

**Coverage:**
- v1 requirements: 53 total
- Mapped to phases: 53
- Unmapped: 0 ✓

---
*Requirements defined: 2026-10-20*
*Last updated: 2026-10-20 after roadmap creation (traceability mapped)*
