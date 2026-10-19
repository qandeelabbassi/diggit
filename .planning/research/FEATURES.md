# Feature Research

**Domain:** Privacy-first, local-only, read-only Chrome extension that unifies and searches a user's saved items across X, Reddit, YouTube and LinkedIn
**Researched:** 2026-10-19
**Confidence:** MEDIUM. Competitor feature claims come mostly from vendor pages and store listings (not independently verified). UX-pattern and Web Store policy findings are HIGH. Per-platform data-access specifics (LinkedIn, YouTube internals) are LOW to MEDIUM and need phase-level research.

## Framing: Where Diggit Sits in the Landscape

The competitors fall into four groups. Diggit overlaps with only the first, and only partly.

| Group | Examples | What they are | Overlap with Diggit |
|-------|----------|---------------|---------------------|
| Social-saves managers | Dewey, TweetSmash, ContextBolt, Reddit Saved Downloader, Readdit Later | Pull X/Reddit/LinkedIn saves into a library. Mostly cloud, account-based, paid (Dewey about $5/mo). Strong on tags/folders and export (CSV/Notion/Sheets). Search is a secondary feature. | Direct. ContextBolt is the closest rival: local search, X + Reddit + LinkedIn, no command palette, semantic search is Pro and server-side. |
| General bookmark and read-later tools | Raindrop, Readwise Reader | Save any URL, archive page content, highlight, organize. Full-text and semantic search are paid tiers. | Low. They are organizers first, and they need an account. |
| AI "second brain" tools | Mymind, Fabric, Heyday, Glasp | Capture anything, auto-organize, semantic search, AI chat. Cloud-hosted. | Low. Their value is capture and curation, not recovering what you already saved elsewhere. |
| Ambient memory | Rewind/Limitless | Record everything, search it. Rewind was wound down after Meta acquired Limitless (Dec 2025). | Cautionary only. Cloud and company-dependent products can disappear. Local data and export are a trust argument. |

**Gap Diggit fills (HIGH relevance):** no product offers all of these at once.
- Cross-platform coverage including YouTube Watch Later and Liked.
- On-device semantic and keyword search with no account.
- A global command-palette UX.
- Free.

The closest rival gates semantic search behind a paid, server-side tier. Dewey needs an account and a subscription.

**Core-value filter applied throughout:** every feature is judged by one question. Does it help a vague half-memory land the right item in the top few results, instantly? Features that only help organizing, archiving or sharing are anti-features for v1.

---

## Feature Landscape

### Table Stakes (Users Expect These)

Missing these makes the product feel broken or untrustworthy.

#### Connectors and sync

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Per-platform connect, enable and disable | Every competitor has per-source toggles. Users must control which accounts are read. | LOW | In PROJECT.md. Disabling should offer "also delete this platform's data". |
| Full historical backfill on first sync | "Where are my old saves?" is the first question. Dewey and ContextBolt both struggle with history, which is why Reddit-export workarounds exist. | HIGH | In PROJECT.md. Needs resumable, paginated, throttled crawling with a checkpoint cursor per platform. Must survive service-worker death and browser close. |
| Incremental periodic sync plus manual "Sync now" | Saved lists change daily. Stale indexes erode trust. | MEDIUM | In PROJECT.md. Stop paging when the crawl hits an already-known item (with an overlap window). Use `chrome.alarms`, not timers. |
| Per-platform status: connected, syncing, last synced, error with human explanation | The main complaint about Dewey-class tools is silent "fails to fetch bookmarks". Silent failure is the top trust killer. | MEDIUM | In PROJECT.md. Needs an error taxonomy: logged out, rate-limited, endpoint changed (schema drift), network. Each maps to an action ("Log in to Reddit", "Wait, retrying at 14:05", "Diggit needs an update"). |
| Backfill progress visibility with count, and searchable while in progress | A backfill of thousands of items takes minutes. Users need to know it is working and that results are partial. | LOW | Shows "1,240 items imported". Search shows a banner "Still importing X, results may be incomplete". |
| Failure isolation between platforms | An explicit success criterion. | MEDIUM | Architectural. One connector interface, per-connector try/catch, per-connector schedule and backoff. |
| Polite throttling, backoff and jitter | Account-safety. Never trigger platform anti-abuse. | MEDIUM | Not user-visible but a hard requirement. Cap concurrency at 1 request per platform. Honor 429 and Retry-After. |
| Strictly read-only | The product's trust principle. | LOW | Enforce at the connector interface level (GET and idempotent reads only). Never inject click handlers on the platforms' save buttons. |
| Stable item identity and de-duplication | Re-syncs must not duplicate. Saved comments and posts need distinct IDs. | LOW | Key by `platform + native id`. Upsert. |
| Handling items that vanish from a platform's list | Reddit exposes only the most recent 1,000 saves. YouTube Watch Later is capped at 5,000. Items fall off or get unsaved. | MEDIUM | Decision needed. Recommend never auto-deleting locally on absence, because absence is ambiguous (cap vs unsave). Retain the item, and optionally flag it. Retaining items past Reddit's 1,000 cap is a real, unclaimed value. |

#### Search

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Instant search-as-you-type (target under 50 ms perceived at 10k+ items) | Table stakes for this category. ContextBolt and Raindrop both market "instant". It is the stated core criterion. | HIGH | Keyword in a worker. Debounce only the semantic leg. Show keyword results immediately, then re-rank when the vector results arrive (progressive ranking). |
| Exact keyword matching with typo tolerance, prefix matching and stemming | Users half-remember spellings. Raindrop and ContextBolt both offer typo and plural tolerance. | MEDIUM | Orama supports this. Prefix matching is essential for as-you-type. |
| Searches all indexed fields (text, title, author/handle, subreddit, channel, description) | Users remember "that guy's tweet" as often as the content. | LOW | In PROJECT.md. Field boosts: title above text above author and subreddit. |
| Ranked results, not filtered (best match first) | ContextBolt explicitly "ranks, not filters". Raindrop groups by type. | MEDIUM | Needed for the "top few results" success metric. |
| Result row shows platform, author/handle, snippet, date, link-out | Every product does this. A user must recognize the item without opening it. | LOW | In PROJECT.md (platform and link). Add a 2-line snippet and a platform icon. For Reddit show the subreddit. For YouTube show the channel and a duration if available. |
| Matched-term highlighting in snippets | Standard in Raindrop, Readwise and Dewey. | LOW to MEDIUM | Snippet should be a window centered on the first match, not always the post's start. Semantic-only hits have no highlight, so fall back to the leading text. |
| Open original in a new tab | The whole point is getting back to the item. | LOW | Enter opens it. Cmd/Ctrl+Enter opens it in a background tab. Mouse middle-click and Cmd-click work the same. |
| Empty and zero-result states | Zero results with no explanation reads as a bug. | LOW | Say whether any items are indexed. Show "X is still importing" or "No platforms connected". Offer to clear filters. |

#### Quick-search command palette

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Global keyboard shortcut opens the palette | Raycast, Spotlight, Arc and the Cmd+K convention set the expectation. | MEDIUM | In PROJECT.md. Use the `commands` API. Pick a default that does not collide with site shortcuts: `Cmd/Ctrl+K` is widely taken by X, LinkedIn and Slack-style apps. Link to `chrome://extensions/shortcuts` for rebinding. Show the active shortcut in the UI. |
| Input focused immediately, type to search | Palette standard. | LOW | Focus on open. Restore focus to the page on close. |
| Full keyboard navigation: Up/Down, Enter, Esc, with the selected row scrolled into view | Standard. | LOW | Keys must not leak to the host page (shadow DOM plus `stopPropagation`). Handle IME composition (don't treat Enter during composition as submit). |
| Works on arbitrary pages, with popup fallback on chrome://, the Web Store, new-tab and PDF viewer | A shortcut that silently does nothing on some pages is a bug report. | MEDIUM | In PROJECT.md. Same React component in both surfaces. Detect failure and open the popup or a small window. |
| Overlay isolation from host page CSS, fonts and z-index, and no page side effects | Required to not break pages, and to avoid review complaints. | MEDIUM | In PROJECT.md. Shadow DOM, tokens on `:host`, rem to px. Highest z-index. Pause host page key handlers while open. |
| Dismiss with Esc or outside click | Standard. | LOW | |

#### Full view

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Browse everything without a query, newest first | Users sometimes want to browse. Every competitor has a library view. | MEDIUM | Needs list virtualization for 10k+ rows. |
| Filter by platform (multi-select) | In PROJECT.md. Dewey and ContextBolt filter by source. | LOW | Show per-platform counts. |
| Filter by date range | In PROJECT.md. | LOW to MEDIUM | See the date-semantics warning below. Many platforms do not expose when an item was saved, only when it was posted. Label honestly ("posted" vs "saved") and don't promise "saved date" if you can't get it. Saved order may be derivable from list position at first sync and from first-seen time thereafter. |
| Sort: relevance when there is a query, otherwise newest or oldest | Standard. | LOW | |
| Platform status panel with "Sync now" | In PROJECT.md. | LOW | Reuses the connector status model. |
| Light and dark mode following system | Expected in 2026, and in PROJECT.md. | LOW | Comes free from shadcn tokens. |

#### Onboarding

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Plain-language privacy explanation up front ("everything stays on this device") | Required for trust and Web Store review. Users are wary of extensions that read logged-in sessions. | LOW | In PROJECT.md. |
| Detect which platforms the user is logged into | In PROJECT.md. Avoids dead-end "connect" buttons. | MEDIUM | Lightweight probe per platform. A failed probe must degrade to "Couldn't tell, try anyway", not an error. |
| Per-platform opt-in, so the user picks what to connect | Lets host permissions be requested only for what the user connects, which is a Web Store minimal-permission win. | MEDIUM | Use `optional_host_permissions` per platform if the architecture allows. This is an open tradeoff against the "one click, everything syncs" first-run. |
| Start first sync from onboarding with visible progress | In PROJECT.md. | LOW | Land the user in a working search as fast as possible, with partial results. |
| Teach the shortcut | The palette is the main surface and is invisible until discovered. | LOW | Final step shows the shortcut and "try it now". |
| Skippable and re-enterable | Standard. | LOW | |

#### Settings, data control and trust

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Delete all local data (and per-platform delete) | Without an account, the extension is the only place the user can erase data. A hard trust and policy requirement. | LOW | One confirmation. Clears IndexedDB, the embedding cache and stored keys. |
| Embedding provider setting: on-device (default) or own API key (opt-in) | In PROJECT.md. | MEDIUM | The opt-in screen must say plainly that item text is sent to that provider. The key is stored locally and never logged. Add a "test key" action. Changing provider forces a re-embed, so show a progress bar and keep keyword search working meanwhile. |
| Clear status of on-device model (downloading, ready, size) | The first run needs a model download or load. Without feedback, semantic search looks broken. | MEDIUM | Keyword search must work before the model is ready. Show "Semantic search warming up". Disclose any model-download network call. Bundling the model avoids that call but increases package size, which is an architecture tradeoff. |
| Theme and shortcut display | Expected. | LOW | |

#### Web Store trust signals

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Narrow, justified permissions with per-permission justification text | The Web Store excessive-permissions policy is a top rejection cause: unused permissions, or permissions not required for the feature. Request the narrowest option. | MEDIUM | HIGH confidence, from official policy. Prefer `activeTab` or on-demand injection over `<all_urls>` where possible. The palette-on-any-page requirement is the tension, so research this in the architecture phase. |
| Public privacy policy stating no data collection | Required for a public listing that handles personal data. | LOW | Short and exact: no servers, no analytics, no accounts, and the only network calls are to the platforms the user connected (and to the user's chosen embedding provider if opted in). |
| Single-purpose, accurate store description with no keyword stuffing | Policy requirement. | LOW | |
| No remotely hosted code | MV3 requirement. | LOW | |
| "Not affiliated with X, Reddit, YouTube, LinkedIn" disclaimer, and careful trademark use in listing and icon | Avoids impersonation and branding rejections. | LOW | |

---

### Differentiators (Competitive Advantage)

These align with the Core Value. Don't try to differentiate on everything. The first four carry the product.

| Feature | Value Proposition | Complexity | Notes |
|---------|-------------------|------------|-------|
| **Hybrid keyword and semantic ranking in one list, tuned for half-memories** | The core promise. ContextBolt offers semantic only as Pro and server-side. Raindrop gates it to Pro. A free, on-device version is rare. | HIGH | Fuse BM25 and vector scores (reciprocal-rank fusion or a weighted blend). Build a small golden query set ("that thread about pricing for agencies") to tune it. Without an evaluation set, tuning is guesswork. |
| **On-device embeddings by default (privacy-verifiable)** | No account and no text leaving the browser, which is unusual in the semantic-search tier. ContextBolt and Mymind send text to servers. | HIGH | Transformers.js in an offscreen document, with a WASM or WebGPU backend. Throttled batch embedding with resumable progress. Expect minutes for the first 10k items on weaker hardware. |
| **Command palette on any page, with popup fallback** | No saved-items tool in the category has a global quick-search palette (ContextBolt's docs mention none). Search where you already are. | MEDIUM | See the table-stakes UX details. |
| **YouTube Watch Later and Liked plus X, Reddit and LinkedIn in one index** | Unique breadth. Watch Later is blocked from the official YouTube API, so the existing tools for it are bulk managers, not searchers. | HIGH | Per-platform connector risk is real. See the pitfalls note. |
| **Honest, actionable connector health (not silent failure)** | Direct answer to the most common complaint about Dewey-class tools. Turns fragility into a trust feature. | MEDIUM | Includes a "last successful sync" timestamp, per-error remedies, and a one-click "copy diagnostics" that stays local. |
| **Retention beyond platform caps** | Reddit shows only the latest 1,000 saves. Once Diggit has synced them, they stay searchable even after they fall off. No-one markets this. | LOW | A byproduct of not deleting on absence. Mention it in onboarding and the store listing. |
| **Query-scoped filters inline** (for example `r/webdev`, `from:@handle`, `youtube:`) | Power-user speed. Narrowing without leaving the keyboard. Raindrop supports `"phrase"` and `-exclude` operators, so users in this category expect some syntax. | MEDIUM | Parse tokens in the query bar and show them as removable chips. Keep it optional. The default query must work with no syntax. |
| **"Why this matched" hint** (keyword highlight, or a "similar in meaning" badge for semantic-only hits) | Builds trust in semantic results, which can otherwise look arbitrary. | LOW to MEDIUM | Cheap if the engine returns per-leg scores. |
| **Recency-aware tie-breaking** | Half-memories skew recent ("a few weeks ago"). | LOW | A small boost, never above relevance. Keep it tunable. |
| **Open-source code or a verifiable privacy story** | Strongest trust signal for a session-reading extension. Cheap to claim and expensive to fake. | LOW | A decision rather than a feature: publish the repo and link it from the store listing. |
| **Local data export (JSON, maybe CSV)** | Portability and trust. Rewind's wind-down shows why users value leaving options. Dewey and Raindrop make it a headline feature. | LOW | Not in PROJECT.md Active. Recommend adding it as P2. It is a local read of local data, so it doesn't conflict with any principle. |
| **Keyboard-first actions on a result** (copy link, open in background, open the source thread, filter to this author) | Palette power-use. | LOW | Add after the core palette is solid. |
| **Search coverage indicator** ("Searching 8,214 items: X 3,100, Reddit 900, YouTube 4,214") | Lets the user trust that a "not found" is real. Especially valuable during backfill. | LOW | Reuses the sync counts. |

---

### Anti-Features (Commonly Requested, Often Problematic)

| Feature | Why Requested | Why Problematic | Alternative |
|---------|---------------|-----------------|-------------|
| Writing back to platforms (unsave, like, organize) | Users want to clean up Watch Later and prune saves. Several extensions do bulk delete. | **Out of scope per PROJECT.md** (read-only principle). Writes raise account-flag risk and the review bar, and break the trust story. | Deep-link to the item on the platform and let the user act there. |
| Cloud sync, multi-device, or any Diggit server | "Use it on my laptop and desktop." | **Out of scope per PROJECT.md.** Breaks "nothing leaves the device" and creates a liability. | Local export and import (later). Each device syncs itself from the platforms. |
| User accounts or logins | Common in the category (Dewey, ContextBolt Pro). | **Out of scope per PROJECT.md.** | The platform sessions already in the browser. |
| Payments, Pro tier, and free-tier item caps | Common in the category (ContextBolt free is capped at 150 bookmarks). | **Out of scope per PROJECT.md.** Caps would undercut the "free, instant at 10k+" position. | None for v1. |
| Diggit-hosted embedding proxy | Easier than on-device. | **Out of scope per PROJECT.md.** | On-device default, user's own key as opt-in. |
| Instagram, TikTok, and mobile | "Why not platform Y?" | **Out of scope per PROJECT.md.** Architecture must stay additive. | Ship the connector interface so these are additions later. |
| Indexing transcripts, comment threads or linked article text | Raindrop (Pro) and Readwise do full-content search. | **Out of scope per PROJECT.md.** It adds crawl cost, storage, ToS risk and fragility. | Index what the platform shows. Revisit after v1 recall data. |
| Saving arbitrary web pages and acting as a general bookmark manager | Raindrop and ContextBolt do it. | Scope creep into a crowded space. Changes the product from "find what you saved" to "capture everything". It also requires page content extraction. | Stay on saved-item connectors. |
| Tags, folders, collections, notes, and AI auto-tagging | Dewey and Raindrop built businesses on them. | Not in PROJECT.md. It adds a data model, UI and a user-maintenance burden. The product's bet is that search replaces organizing. Auto-tagging also needs an LLM, which pulls toward cloud. | Great search. Revisit only if recall data shows a need. |
| AI chat, summaries and "ask your saves" | Mymind and Fabric lead with it. Currently fashionable. | Needs an LLM. On-device is heavy, and cloud violates the privacy default. It also dilutes the "top few results, instantly" metric. | Return results fast. Defer chat to after v1 and make it opt-in with the user's own key if it ever ships. |
| Archiving media, permanent copies, and offline snapshots | Raindrop Pro's "permanent library". Users fear deleted tweets and videos. | Storage blow-up, copyright concerns and platform ToS risk. Out of scope per the "no deep content" principle. | Keep the text and metadata that the platform showed, so a deleted post stays findable by its text. Do not store media. |
| Telemetry, analytics and crash reporting | Normal for product teams. | **Out of scope per PROJECT.md** and contradicts the privacy pitch. | A local "copy diagnostics" button the user sends manually. A GitHub issue link. |
| Notion, Sheets and Obsidian integrations | Dewey and TweetSmash headline them. | Each needs OAuth or API keys and ongoing maintenance, and it moves data off-device by design. | A plain JSON or CSV export that users can feed into anything. |
| Sharing and public collections | Social features. | Needs a server and accounts. | None. |
| Aggressive background polling | "Always up to date." | Flags accounts and violates the polite-sync principle. | Hourly-scale periodic sync plus manual Sync now. Expose only coarse frequency choices. |
| Hooking the platforms' own save buttons for instant capture | ContextBolt and Dewey do it. It gives instant freshness. | Adds content scripts on the platforms and touches their DOM (more permissions, more fragility). Blurs the read-only line. | Rely on periodic incremental sync. Reconsider if freshness complaints arrive. |

---

## Feature Dependencies

```
Connector interface (isolated, read-only, one contract)
    ├──requires──> Stable item schema + de-dup identity (platform + native id)
    │                   └──requires──> Local store (IndexedDB)
    ├──enables──> Per-platform sync status model (state + error taxonomy)
    │                   ├──enables──> Status panel in full view
    │                   ├──enables──> Onboarding progress
    │                   └──enables──> Search coverage / "still importing" banner
    ├──enables──> Backfill (resumable, checkpointed, throttled)
    │                   └──enables──> Incremental sync (stop at known item) ──> Periodic alarm + Sync now
    └──enables──> Retention beyond platform caps (needs "no delete on absence" policy)

Local store
    ├──requires──> Keyword index (Orama or equivalent, in a worker)
    │                   └──enables──> Search-as-you-type, typo tolerance, highlights, snippets
    └──requires──> Embedding pipeline (offscreen doc, batched, resumable)
                        └──requires──> Model load/status UX
                        └──enables──> Semantic leg ──> Hybrid ranking (needs the keyword leg first)
                                          └──enhances──> "Why matched" hint, recency tie-break

Embedding provider setting (on-device | own key)
    └──requires──> Embedding pipeline abstraction (swap provider, re-embed all, keep keyword working)

Search core (worker API: query -> ranked results)
    ├──required by──> Command palette overlay (content script + shadow DOM)
    │                       └──requires──> Popup fallback (same UI component)
    └──required by──> Full view (filters, browse, sort)
                            └──requires──> List virtualization

Query-scoped filter syntax ──enhances──> Palette + Full view filters
Platform/date filters ──requires──> Date semantics decision (posted vs saved)

Onboarding ──requires──> Login detection + at least one working connector + sync status model
Delete-all / per-platform delete ──requires──> Local store layout that can be cleared by platform
Data export ──requires──> Stable item schema
Web Store submission ──requires──> Permissions finalized, privacy policy, store assets

Cloud embeddings (own key) ──conflicts──> "nothing leaves the device" claim
   (resolved by opt-in, explicit disclosure, and a per-item "text sent" explainer)
Auto-delete on absence ──conflicts──> Retention beyond platform caps
Hook platform save buttons ──conflicts──> Strictly read-only and minimal permissions
```

### Dependency Notes

- **Keyword search must ship before and independently of semantic search.** Hybrid ranking requires both, and the semantic model takes time to load and embed. Keyword results must be usable during a long first embedding run.
- **The sync status model gates three user-visible surfaces** (status panel, onboarding progress, "still importing" banner). Define it once, early, with the error taxonomy.
- **The search core's API shape is the seam between the data layer and all UI.** Overlay, popup and full view all consume it. Fix this early.
- **Date filters depend on a semantics decision.** Posted date and saved date are not equal, and some platforms don't expose saved date. Decide per connector what "date" means before building the filter.
- **Backfill and retention interact.** If a connector can only see the latest N items (Reddit's 1,000), later syncs must merge rather than replace.
- **Overlay and popup must share one component.** Otherwise the fallback drifts.
- **Embedding provider switching requires a provider abstraction up front.** Retrofitting it later means re-embedding code paths twice.

---

## MVP Definition

### Launch With (v1)

Matches PROJECT.md's Active list, with a few small additions that the research shows are cheap and trust-critical (marked **+**).

- [ ] Connector interface and isolation, with read-only enforcement. Every platform depends on it.
- [ ] X bookmarks, Reddit saved (posts and comments), YouTube Watch Later and Liked, LinkedIn saved posts. This is the product's breadth.
- [ ] Resumable backfill plus incremental periodic sync plus manual Sync now, with polite throttling.
- [ ] Per-platform status with an error taxonomy and human explanations, and failure isolation.
- [ ] Stable de-dup identity and **+** a no-delete-on-absence policy (retention past Reddit's cap).
- [ ] Keyword search with typo, prefix and stemming support, in a worker, instant at 10k+ items.
- [ ] On-device semantic search and hybrid ranking in one list. This is the core value.
- [ ] Result rows with platform, author, snippet, highlighting, date and link-out.
- [ ] Command palette overlay with global shortcut, keyboard navigation, open-in-new-tab, and popup fallback.
- [ ] Full view with browse, platform filter, date filter, sort, status panel and Sync now.
- [ ] First-run onboarding: privacy, login detection, first sync with progress, shortcut tip.
- [ ] Settings: embedding provider (on-device default, opt-in own key with disclosure), model status, **+** Delete all data and per-platform delete, theme.
- [ ] **+** "Still importing, results incomplete" banner and search coverage counts.
- [ ] Light and dark mode.
- [ ] Web Store readiness: MV3, minimal justified permissions, privacy policy, accurate listing, trademark disclaimer.

### Add After Validation (v1.x)

- [ ] JSON and CSV data export. Trigger: first user request, or a trust concern in reviews. It is low effort, so consider pulling it into v1.
- [ ] Query-scoped inline filter syntax and chips. Trigger: users ask for narrowing from the keyboard.
- [ ] "Why this matched" hint. Trigger: reports that semantic results seem random.
- [ ] Keyboard actions on a result (copy link, background open, filter by this author). Trigger: palette power-use.
- [ ] Recency tie-break tuning and a user-visible recall evaluation harness (internal). Trigger: ranking feedback.
- [ ] Import from a data-export file (for example Reddit's full export, LinkedIn's Saved Items CSV) to extend history beyond what the live session shows. Trigger: users hitting Reddit's 1,000 cap on first sync.
- [ ] Optional per-platform sync frequency choice (coarse: hourly, daily, manual only).

### Future Consideration (v2+)

- [ ] Instagram and TikTok connectors (explicitly deferred, architecture is additive).
- [ ] Deep content indexing (YouTube transcripts, Reddit comment threads, article text). Revisit if recall data shows missing-content failures.
- [ ] Optional local tags or collections, only if search alone proves insufficient.
- [ ] Opt-in "ask your saves" with the user's own key.
- [ ] Natural-language date queries ("last month").
- [ ] Other browsers (Firefox, Edge). Cheap with WXT, but out of the Chrome-only v1 scope.

---

## Feature Prioritization Matrix

| Feature | User Value | Implementation Cost | Priority |
|---------|------------|---------------------|----------|
| Connector interface, isolation, read-only | HIGH | MEDIUM | P1 |
| Four platform connectors | HIGH | HIGH | P1 |
| Backfill, incremental sync, Sync now, throttling | HIGH | HIGH | P1 |
| Status model and error explanations | HIGH | MEDIUM | P1 |
| Keyword search, typo and prefix tolerant, instant | HIGH | MEDIUM | P1 |
| On-device semantic plus hybrid ranking | HIGH | HIGH | P1 |
| Result rows, snippets, highlighting | HIGH | LOW | P1 |
| Command palette overlay with popup fallback | HIGH | MEDIUM | P1 |
| Keyboard navigation and open in new tab | HIGH | LOW | P1 |
| Full view with platform and date filters, browse, sort | MEDIUM | MEDIUM | P1 |
| Onboarding with login detection | MEDIUM | MEDIUM | P1 |
| Delete all data and per-platform delete | HIGH | LOW | P1 |
| Own-API-key embedding opt-in with disclosure | MEDIUM | MEDIUM | P1 (in PROJECT.md) |
| Model status UX | MEDIUM | LOW | P1 |
| "Still importing" banner and coverage counts | MEDIUM | LOW | P1 |
| Retention beyond platform caps (no delete on absence) | MEDIUM | LOW | P1 |
| Web Store policy, permissions and privacy policy | HIGH | MEDIUM | P1 |
| Open-source repo and store link | MEDIUM | LOW | P1 (decision) |
| JSON and CSV export | MEDIUM | LOW | P2 (consider P1) |
| Inline filter syntax and chips | MEDIUM | MEDIUM | P2 |
| "Why this matched" hint | MEDIUM | LOW to MEDIUM | P2 |
| Result-level keyboard actions | LOW to MEDIUM | LOW | P2 |
| Import from data-export files | MEDIUM | MEDIUM | P2 |
| Configurable sync frequency | LOW | LOW | P2 |
| Deep content indexing | MEDIUM | HIGH | P3 |
| Tags or collections | LOW to MEDIUM | MEDIUM | P3 |
| AI chat | LOW (for this core value) | HIGH | P3 |

**Priority key:** P1 = must have for launch. P2 = should have, add when possible. P3 = future consideration.

---

## Competitor Feature Analysis

| Feature | Dewey | ContextBolt (closest rival) | Raindrop | Mymind / Fabric | Our Approach |
|---------|-------|-----------------------------|----------|-----------------|--------------|
| Platforms | X, Bluesky, Reddit, LinkedIn, web | X, Reddit, LinkedIn, web pages, PDFs | Any URL | Any content | X, Reddit, YouTube (Watch Later, Liked), LinkedIn |
| Account needed | Yes | No for basic. Anonymous account for Pro. | Yes | Yes | **None** |
| Price | About $5/mo, trial | Free up to 150 bookmarks, Pro paid | Free tier, Pro for full-text and permanent copy | Paid | **Free** |
| Where data lives | Cloud | Local for basic, server for Pro and for tagging/embedding | Cloud | Cloud | **Device only** |
| Keyword search | Yes (items, tags, authors, notes) | Instant local, typo and plural tolerant, ranked | Yes with operators, filters, grouped results | Yes | Yes, as-you-type with typo and prefix tolerance |
| Semantic search | Not evident | Pro, server-side | Meaning-based matching (paid) | Core feature (cloud) | **Free, on-device, hybrid with keyword** |
| Command palette / global shortcut | Not evident | Not documented | Extension popup and shortcuts | Not evident | **Global overlay palette with popup fallback** |
| Filters | Source, subreddit, user, folders, tags | Source and date on export | Type, tag, date, operators | Visual (color, type) | Platform, date, inline tokens (later) |
| Organization | Folders, tags, notes | AI tags, topic clusters | Collections, tags | Auto-organized | **None by design (search replaces organizing)** |
| Export | CSV, PDF, Markdown, Sheets, Notion | CSV, JSON, Excel (Pro) | Yes | Limited | Local JSON and CSV (P2) |
| Connector status transparency | Weak. Reviews report silent fetch failures. | Not documented | n/a | n/a | **Explicit per-platform status and remedies** |
| Reddit 1,000-save cap | Not stated | Documents the cap, points to Reddit's export | n/a | n/a | Retains items after they fall off. Data-export import later. |
| Write-back to platform | Not evident | Not evident | n/a | n/a | **Never** |

---

## Notes for the Roadmap

- **Platform asymmetries to plan around** (affects phase scoping):
  - Reddit: only the latest 1,000 saves are visible, and saved comments are separate.
  - YouTube: Watch Later is blocked from the official Data API, so use internal endpoints. It has a 5,000-item cap.
  - LinkedIn: competitors fall back to the user's data-export CSV for older saves, which suggests the live saved list is hard to page fully (LOW confidence, verify).
  - X: bookmarks paging relies on internal GraphQL, and it is the most volatile.
  - Each connector deserves its own research flag.
- **Terms-of-service risk is not just technical.** LinkedIn in particular restricts automated access, so keep read rates very low and document the behavior in the privacy policy. Treat connector availability as a risk, and keep the status UX honest about it.
- **Dates:** decide the posted vs saved date semantics per connector before the date filter is built.
- **Evaluation:** build a small half-memory query set early. The core value is a ranking-quality claim and needs a test.
- **PROJECT.md gaps this research suggests adding** (not currently listed): delete-all-data and per-platform delete, data export, "still importing" banner, retain-on-absence policy, and model-readiness UX. All are small and none conflict with a principle.
- **Items PROJECT.md already places out of scope** (confirmed against this research): Instagram and TikTok, mobile, cloud sync, accounts, payments, a hosted backend or embedding proxy, deep content indexing, and any write action. Anti-features beyond that list (tags and folders, AI chat, general web bookmarking, integrations, telemetry, media archiving, hooking platform save buttons) are recommended additions to Out of Scope.

## Sources

- Dewey Chrome Web Store listing and privacy page, https://chrome.google.com/webstore/detail/dewey/occohfgiljdagdmklhpplgmcnliljmgi (MEDIUM, vendor claims plus user reviews)
- Dewey Reddit sync guide, https://getdewey.co/how-to-use/sync-reddit-saved-posts/ (MEDIUM, vendor docs)
- ContextBolt features docs, https://contextbolt.com/docs/bookmarks/features/ (MEDIUM, vendor docs, most detailed closest-rival description)
- ContextBolt vs Dewey, https://contextbolt.com/blog/contextbolt-vs-dewey/ (LOW to MEDIUM, written by a competitor)
- ContextBolt Reddit saves guides, https://contextbolt.com/bookmarks/save-reddit-posts/ and https://contextbolt.com/bookmarks/export-reddit-saved-posts/ (MEDIUM, source of the Reddit 1,000-save cap and the weakness of Reddit's own export)
- Raindrop search help, https://help.raindrop.io/using-search and https://help.raindrop.io/full-text-search (HIGH, official docs)
- Readwise Reader, https://readwise.io/read (MEDIUM, marketing)
- Mymind, https://mymind.com (MEDIUM, with third-party reviews, LOW for privacy claims that couldn't be confirmed officially)
- Fabric, https://fabric.so/for-your/bookmarks-and-links (MEDIUM, marketing)
- TweetSmash MCP listing, https://mcpservers.org/servers/ramyachinnadurai/tweetsmash-mcp (LOW, single secondary source)
- Rewind/Limitless wind-down, https://9to5mac.com/2025/12/05/rewind-limitless-meta-acquisition/ (HIGH for facts, multiple outlets agree)
- YouTube Watch Later cap and API restriction, https://brainwagon.org/blog/2026-07-23-714-videos-in-watch-later-and-no-good-way-to-delete-them (LOW, single developer blog, verify in connector research)
- Chrome Web Store program policies and troubleshooting, https://developer.chrome.com/docs/webstore/program-policies/policies and https://developer.chrome.com/docs/webstore/troubleshooting (HIGH, official). A claimed August 2026 tightening on data collection came from a third-party blog and is unverified.
- Not covered: Heyday and Glasp. Searches returned no official feature documentation, so they were weighted lightly. LinkedIn saved-post access was not confirmed from any source.
- PROJECT.md, /Users/qandeelabbassi/Programming/Projects/Claude/diggit/.planning/PROJECT.md (the scope source of truth)

---
*Feature research for: privacy-first cross-platform saved-items search (Chrome extension)*
*Researched: 2026-10-19*
