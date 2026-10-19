# Pitfalls Research

**Domain:** Privacy-first Chrome MV3 extension that reads saved items from X, Reddit, YouTube and LinkedIn through the user's logged-in sessions, embeds and indexes them on-device, and offers instant hybrid search through a page overlay. Public Chrome Web Store (CWS) launch.
**Researched:** 2026-10-19
**Confidence:** MEDIUM overall. Chrome platform and CWS policy claims are HIGH (official docs fetched this session). Platform-internal endpoint behaviour (X, LinkedIn, YouTube, Reddit) is MEDIUM-LOW: it comes from secondary or vendor sources and my own background knowledge, and it changes without notice. Anything marked "verify" must be confirmed in a spike before it drives a design decision.

**Confidence tags used below:** `[HIGH]` official Chrome/CWS docs read this session. `[MED]` several consistent secondary sources, or official docs plus inference. `[LOW]` single source, vendor blog, or background knowledge not independently verified.

**Suggested phase labels** (roadmapper may rename; mapping table at the end uses these):
- **P1** Foundation: WXT shell, manifest and permissions, storage schema, messaging, SW and offscreen lifecycle, design tokens
- **P2** Connector framework and sync engine (plus first connector, Reddit recommended)
- **P3** Remaining connectors: YouTube, X, LinkedIn
- **P4** Embedding and index pipeline
- **P5** Search: hybrid retrieval and quality evaluation
- **P6** Overlay, full view, onboarding
- **P7** Hardening, privacy and disclosure, Store submission

---

## Critical Pitfalls

### Pitfall 1: Broad host permissions for the overlay (`<all_urls>` content script)

**What goes wrong:**
The overlay "on arbitrary pages" is implemented as a content script declared on `<all_urls>`. The install dialog says "Read and change all your data on all websites", CWS review is slowed and scrutinised, and conversion drops. A social-media-scraping extension that also has all-sites access is the exact profile reviewers treat as high risk.

**Why it happens:**
It is the obvious way to have the overlay ready the instant the shortcut is pressed. Tutorials for command palettes do it this way.

**How to avoid:**
Do not declare any persistent content script outside the four platforms. Use `activeTab` plus `scripting`: a keyboard shortcut from the `commands` API grants `activeTab` for that tab `[HIGH]`, after which `chrome.scripting.executeScript` injects the overlay on demand. No install warning, nothing present on pages until invoked, and no leftover orphaned content scripts after an extension update. The failure case (chrome://, Web Store, new-tab page, other restricted URLs, where activeTab is never granted `[HIGH]`) falls out naturally: `executeScript` rejects, and you open the popup or full-view page instead. Keep `tabs` and `cookies` out of the manifest unless a spike proves them necessary (the CWS troubleshooting page lists both as commonly over-requested `[HIGH]`).

**Warning signs:**
- The manifest has `content_scripts` with `<all_urls>` or `*://*/*`.
- The permission-warning preview in `chrome://extensions` shows "all websites".
- You find yourself adding `tabs` just to know the active URL (activeTab already provides it after the gesture).

**Phase to address:** P1 (manifest and permissions decision), confirmed in P6 (overlay injection).

---

### Pitfall 2: Account flags from sync behaviour, LinkedIn above all

**What goes wrong:**
Background sync makes fast, regular, header-perfect API calls that do not look like a human using the site. X or LinkedIn restricts the user's account. The user blames Diggit publicly, and the review page fills with "got my LinkedIn banned".

**Why it happens:**
Developers test with one account, a small list, and no throttling. LinkedIn is documented as aggressive: vendors report detection of API call sequences that differ from the site's own UI behaviour, and the account-restriction advice is consistent across sources `[MED]`. In April 2026 BleepingComputer independently confirmed that LinkedIn's site JavaScript probes for 6,000+ installed extensions (6,236 counted) by requesting resources tied to each extension ID, and LinkedIn said this is used to detect extensions that scrape or violate its ToS `[MED]`. A launched, popular extension with an ID in that list is detectable per session.

**How to avoid:**
- **Make the safe path the default.** First backfill is user-initiated only, with a plain-language warning and visible progress. Background sync is incremental and stops as soon as it reaches a run of already-known items (usually 1 to 2 requests per platform per cycle).
- **Throttle hard.** One in-flight request per platform, jittered 1.5 to 4 s between pages for backfill, small page sizes, hours (not minutes) between background cycles, a global daily request budget per platform.
- **Circuit breaker.** Any 429, 403, checkpoint/challenge redirect, CAPTCHA page, or unexpected HTML where JSON was expected: stop that platform immediately, set status `paused (platform asked us to slow down)`, cool down for hours, and never auto-retry in a loop. Backoff state is persisted (SW restarts must not reset it).
- **Never imitate or forge.** Do not spoof headers, generate fake client-transaction IDs, or rotate anything to evade detection. Either the request is made by the site's own page code, or it carries the headers the site's own same-origin code would send (see Pitfall 3). Evasion is both ban-bait and a CWS "deceptive behaviour" risk.
- **LinkedIn specifics.** Ship the connector off by default behind an explicit informed-consent toggle ("LinkedIn's terms prohibit automated access; this may put your account at risk"). Declare no `web_accessible_resources` that match linkedin.com (the extension-ID probe depends on them `[HIGH]` mechanism). Inject no persistent DOM nodes, class names or content scripts on LinkedIn beyond what the connector needs while syncing.
- **Do not promise safety.** Copy must say "designed to be gentle", never "undetectable" or "safe".

**Warning signs:**
- Dev account hits a login challenge, "unusual activity" email, or forced password reset during testing.
- Sync cadence is configured in minutes.
- Any code path that retries on 429 without persisted backoff.

**Phase to address:** P2 (throttle, budget and circuit breaker live in the shared sync engine, not per connector), P3 (per-platform tuning, LinkedIn consent), P7 (listing copy and disclosure review).

---

### Pitfall 3: Internal endpoint churn and the wrong transport choice

**What goes wrong:**
A connector hard-codes an internal endpoint and its parameters. The platform rotates them and the connector silently returns nothing or garbage. Specific known churn: X GraphQL operations are addressed by `queryId` values that change over time (scraper libraries routinely ship "updated GraphQL operation IDs" releases `[MED]`), and some X timeline operations require a fresh, single-use `x-client-transaction-id` header that cannot be harvested once and reused `[MED]` (whether the Bookmarks operation requires it: verify). LinkedIn's internal Voyager/GraphQL calls need a CSRF header derived from a session cookie and change with front-end releases `[LOW]`. YouTube's internal `youtubei` calls need an `Authorization: SAPISIDHASH ...` header computed from the SAPISID cookie plus a client version and context that rotate `[LOW]`. The official YouTube API returns an empty list or 403 for Watch Later, so there is no sanctioned fallback `[MED]`. Because a CWS update takes days to weeks to review `[HIGH]`, a hard-coded fix cannot be shipped in hours.

**Why it happens:**
Reverse engineering once in DevTools feels finished. The sync code runs from the service worker, where the Origin is `chrome-extension://...` and the page's own signing logic is absent.

**How to avoid:**
- **Run a transport spike before writing connectors** (P1/P2) and pick per platform:
  - *Passive capture (recommended for X and LinkedIn):* the extension opens or uses a real tab on the saved-items page, a content script (MAIN world) observes the responses the site's own front end requests, and Diggit slowly scrolls or paginates the UI. Query IDs, transaction IDs and CSRF headers are the site's own, so rotation mostly does not matter and requests look like the site's own traffic. This is how established exporters work (twitter-web-exporter installs a network interceptor that captures the web app's own GraphQL responses `[MED]`). Cost: a visible or background tab must be open, and the parser still breaks when the response schema changes.
  - *Active same-origin fetch from a content script in a tab (candidate for Reddit and YouTube):* Chrome docs confirm content-script requests are made on behalf of the page's origin `[HIGH]`, so `document.cookie` is readable for CSRF/SAPISID derivation without the `cookies` permission.
  - *Active fetch from the service worker:* needs host permissions, and cannot read non-HttpOnly cookie values for CSRF headers without the `cookies` permission. Extension-origin requests to hosts the extension has access to are treated as same-site and carry no Origin header `[MED]`, which some servers reject. Use only where the spike shows it works.
- **Never execute fetched code to keep up.** Discovering a `queryId` by reading text out of the site's own JS bundle is data extraction and acceptable; downloading logic from a Diggit server is banned (see Pitfall 6).
- **Strict response validation.** Every connector parses with a schema (e.g. Zod). Unknown shape is an error, never "0 items".
- **Error taxonomy** shared by all connectors: `auth_required`, `rate_limited`, `schema_changed`, `network`, `platform_blocked`, `unknown`. Each maps to a human sentence in the UI. A logged-out redirect (HTML login page) must not be reported as `schema_changed`.
- **Keep a trimmed raw payload** per item (versioned). When a parser improves, re-normalise locally instead of re-fetching, which matters because listings are capped (Pitfall 4).
- **Fixture-based contract tests** from sanitised recorded responses, plus a developer-run manual smoke checklist per platform before each release. Live platforms cannot run in CI (login and bot detection).
- Plan a fast-release lane: connector fixes are small, isolated patches that reviewers can understand quickly.

**Warning signs:**
- A connector contains a literal 32-character-ish query ID or `clientVersion` string with no discovery path.
- Parse errors are caught and logged but the sync "succeeds".
- Item count for a platform drops to 0 after an update.

**Phase to address:** P1/P2 spike (transport decision per platform, flagged for deeper phase research), P3 (implementation), P7 (pre-release live smoke).

---

### Pitfall 4: Treating a capped platform listing as the complete, authoritative library

**What goes wrong:**
Two failure modes. (a) Users expect "everything I ever saved" and find only the last ~1,000. (b) Worse: reconciliation logic treats "not in this fetch" as "user unsaved it" and deletes local items, so a capped, partial or failed fetch wipes the user's library. Because platforms cap what they will list, the local copy may be the only remaining copy of older items.

**Why it happens:**
Naive mirror semantics (`local := remote`). Cap numbers vary and are unofficial: Reddit listings top out at about 1,000 items returned 100 per request `[MED]` (PRAW docs and multiple sources; Premium does not raise it); X bookmarks via the API return roughly the 800 most recent, with reports of the cursor vanishing after a few pages and the web UI surfacing roughly 800 to 1,000, but also an unconfirmed claim the cap was removed `[LOW]`; Watch Later and Liked are not API-accessible at all `[MED]`; LinkedIn's own data export gives only URLs and dates `[MED]`.

**How to avoid:**
- **Accumulate, never mirror.** Items are inserted/updated, never deleted just because they are absent from a listing. Deletions require an explicit, affirmative signal (the platform shows the item as unsaved, or the user removes it in Diggit). Default stance: keep.
- Mark `last_seen_at` and `still_listed` flags to show "no longer visible on X" rather than deleting.
- Set expectations in onboarding and per-platform status: "X shows Diggit about the 800 most recent saves. Diggit will keep everything it has seen from now on." Position the incremental sync as the way to build a complete archive over time.
- Detect completeness honestly: record `backfill_reached_end` vs `backfill_hit_cap` per platform, and show it.
- Offer export/import of the local database (Pitfall 9) because lost local data cannot be re-fetched.
- Dedupe by stable platform ID (tweet ID, `t3_`/`t1_` fullname, video ID, LinkedIn activity URN), not by URL or text.

**Warning signs:**
- Any `DELETE`/`bulkDelete` in the sync path that is driven by set-difference.
- Item counts shrink between syncs.
- Backfill "completes" at suspiciously round numbers (100, 800, 1000) with no end marker.

**Phase to address:** P2 (sync engine data semantics), P3 (per-platform cap handling and copy), P6 (onboarding copy).

---

### Pitfall 5: MV3 service worker killed mid-sync; alarm assumptions

**What goes wrong:**
A 10,000-item backfill runs in the service worker. Chrome terminates the worker (30 s idle, a single event or API call over 5 min, or a `fetch()` response taking over 30 s `[HIGH]`). Sync stops half-way, status stays "syncing" forever, cursors are lost, and the next run restarts from page 1 (more requests, more account risk). In-memory state (queues, "is syncing" flags, rate-limit counters) vanishes.

**Why it happens:**
MV2-style persistent-background thinking. Related traps: event listeners registered asynchronously after the worker wakes miss the event; `chrome.alarms` has a 30 s minimum period `[HIGH]`, fires late by an arbitrary amount, does not wake a closed browser, and (before Chrome 150) alarm persistence across restarts is inconsistent, so docs recommend checking `alarms.get()` on every worker start and recreating missing alarms `[HIGH]`. Sleeping laptops fire missed repeating alarms at most once on wake `[HIGH]`.

**How to avoid:**
- Treat the service worker as a stateless dispatcher. Sync is a resumable job: persist `{platform, cursor, page_n, started_at, lease_expires_at}` in IndexedDB after every page; page writes are idempotent upserts keyed by platform ID.
- Use a **lease** for "syncing": a crashed run is detected by an expired lease and resumed, never stuck.
- Do the long-running work where it survives: either in a tab context (passive capture, Pitfall 3) or in the offscreen document (no lifetime limit for the `WORKERS` reason `[HIGH]`), with the SW only waking it. Messages from an offscreen document reset the SW idle timer `[HIGH]`; do not rely on keep-alive hacks.
- Register all listeners synchronously at top level; recreate alarms on every `onStartup`/`onInstalled`/worker start after checking `alarms.get`.
- Chunk work so no single handler exceeds ~30 s; every await point is a checkpoint.
- Test by killing the worker mid-sync (`chrome://serviceworker-internals` stop button, or a dev "kill worker" command) in an automated test.

**Warning signs:**
- A module-level `let isSyncing = false`.
- Sync status text never changes after laptop sleep.
- Backfill time is dominated by repeated restarts from page 1.

**Phase to address:** P1 (lifecycle skeleton and storage-backed state), P2 (resumable sync engine with kill-mid-sync test).

---

### Pitfall 6: Remotely hosted code and runtime asset fetching (ONNX Runtime WASM, models)

**What goes wrong:**
Transformers.js by default loads its ONNX Runtime `.mjs`/`.wasm` helper files from a CDN and model weights from the Hugging Face Hub. In MV3 the CDN loads fail under the extension CSP, and if you "fix" it by relaxing the CSP, loading remote scripts, or allowing `unsafe-eval`, the submission is rejected under the remotely-hosted-code rule (Blue Argon): "the full functionality of an extension must be easily discernible from its submitted code" `[HIGH]`.

**Why it happens:**
Demo code and the Hugging Face Chrome-extension tutorial hide the asset loading. The WASM needs `'wasm-unsafe-eval'` in the extension-pages CSP (no `unsafe-eval`) and local `wasmPaths` `[MED]`. Model weights are data rather than code, so fetching them at runtime is probably tolerated, but the policy also bans interpreter-style behaviour and reviewers can balk `[MED]`.

**How to avoid:**
- **Bundle all executable assets** (ORT `.mjs`, `.wasm`, JSEP/WebGPU glue, tokenizer code) in the package, set `env.backends.onnx.wasm.wasmPaths` to `chrome.runtime.getURL(...)`, set `env.allowRemoteModels=false`, and CSP to `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'` only.
- **Recommended: bundle the default model too.** all-MiniLM-L6-v2 int8 is 23 MB, a small multilingual or bge-small int8 variant is likely 30 to 130 MB (multilingual-e5-small int8 is 118 MB `[HIGH]`, file listing read this session). A bundled model keeps the "no network, nothing leaves your device" claim literally true, avoids a huggingface.co host permission, avoids first-run download failures, and avoids needing a privacy disclosure for a first-run network call. If the model must be downloaded (large multilingual option), make it an explicit user-triggered download from a pinned URL with a pinned SHA-256, stored in IndexedDB/Cache Storage, with resume, progress, and offline-failure UX, and update the listing and policy text accordingly.
- Pin the Transformers.js and `onnxruntime-web` versions, and add a CI check that greps the built extension for `http(s)://` script/WASM URLs and `eval`/`new Function`.
- Do not obfuscate; the review process says obfuscation is disallowed `[HIGH]`. Minification is allowed but makes review harder, so consider shipping a source map-free readable build for the bundled ML runtime or provide reviewer notes.
- Multi-threaded WASM needs cross-origin isolation, which the manifest can opt into with `cross_origin_embedder_policy`/`cross_origin_opener_policy` `[HIGH]` but which has side effects; default to single-thread unless benchmarks justify it.

**Warning signs:**
- DevTools Network tab on the offscreen page shows requests to `cdn.jsdelivr.net`, `huggingface.co`, or `unpkg.com`.
- "Works in dev, fails in the packed `.zip`" (test the packaged build, as the CWS page also advises `[HIGH]`).
- CSP contains `unsafe-eval`, `unsafe-inline` for scripts, or any remote origin.

**Phase to address:** P1 (packaging spike: model plus ORT loads from the packed build), P4 (pipeline), P7 (CI grep guard and reviewer notes).

---

### Pitfall 7: CWS single-purpose, permission, disclosure and reviewability failures

**What goes wrong:**
Rejection or long delay for: excessive permissions (Purple Potassium), missing or inaccurate privacy policy (Purple Lithium), missing prominent in-product disclosure and consent (Purple Nickel), data-handling declarations that do not match behaviour, unclear single purpose (Red Magnesium family), or "cannot test the extension" because the reviewer has no logins on four platforms. Reviews take "a few days up to a few weeks" and are longer for new developers, new extensions, broad host permissions, and after a rejection `[HIGH]`. Repeated resubmission after rejection can worsen outcomes `[LOW]`.

**Why it happens:**
- Local-only processing feels like "no data handling", but the policy states disclosure and a privacy policy are required even when data never leaves the device `[HIGH]`.
- The overlay, full view, four connectors and an API-key option feel like several products.
- Saved items are "website content", "user-generated content", possibly "personal communications", and the sync relies on authentication cookies, all categories the policy lists as user data `[HIGH]`.

**How to avoid:**
- **One sentence of purpose, repeated everywhere:** "Search everything you've saved across X, Reddit, YouTube and LinkedIn, privately on your device." Everything shipped must serve it. No extras (no "save from any page", no AI chat, no analytics).
- **Permissions:** `storage`, `unlimitedStorage` (no install warning `[MED]`), `alarms`, `offscreen`, `scripting`, `activeTab`, `commands` surface area only. Make per-platform host access `optional_host_permissions`, requested at the moment the user clicks "Connect X" in onboarding. The install prompt then has almost no warnings, and adding Instagram/TikTok later is not a permission escalation. Adding a new warning-triggering permission in an update disables the extension for existing users until they re-accept `[HIGH]`; this is the strongest reason to use optional permissions now.
- **Dashboard justifications:** write a specific sentence per permission and per host. Remove every unused permission before each submission.
- **Prominent disclosure:** an in-product screen in onboarding, before the first sync, stating what is read (saved items from the platforms you connect, via your existing login), where it is stored (this device only), and what is never done (no servers, no analytics). A policy link or store text alone is explicitly insufficient `[HIGH]`. Require an explicit click.
- **Privacy policy:** hosted at a stable HTTPS URL (static page, no backend needed), linked in the dashboard Privacy field, with the Limited Use certification sentence ("including the Limited Use requirements") `[HIGH]`. Policy, dashboard data-disclosure form, and real behaviour must agree exactly; discrepancies are treated as violations `[HIGH]`. Cover the opt-in API key path explicitly.
- **Reviewer test path:** ship a hidden/dev-flag or onboarding "Try with demo data" mode (synthetic items from all four platforms) and put it first in the dashboard test instructions. Do not hand reviewers real accounts: logins trigger platform security checks, and putting credentials in test notes is its own risk.
- **Branding:** use platform names descriptively ("for X, Reddit, YouTube, LinkedIn"), never in the extension name or icon, no logos, no keyword stuffing; the Store treats impersonation, trademark misuse and spammy keywords as violations `[LOW]` (verify against current listing policy).
- **Pre-review early:** upload an Unlisted or trusted-tester build after P3 to surface reviewer feedback long before launch.
- Platform complaint risk: a platform can complain to CWS about an extension that scrapes it (a complaint process exists `[MED]`). Keep connectors independently disable-able and have a plan to ship without one (see Recovery Strategies).

**Warning signs:**
- A permission in the manifest that no feature visibly exercises.
- Listing screenshots or description claim "100% offline" while any network path (model download, API key) exists.
- Test instructions say "log in to all four platforms".

**Phase to address:** P1 (permission set), P6 (disclosure screen), P7 (policy, dashboard forms, demo mode, early Unlisted upload).

---

### Pitfall 8: On-device embedding pipeline blocks, bloats, or silently degrades

**What goes wrong:**
- First index of 10,000 items takes many minutes, freezes the UI, or is lost when the browser restarts.
- Embeddings are passed between contexts with `chrome.runtime.sendMessage`, which is JSON-serialised by default, so `Float32Array`s arrive as plain objects or giant arrays (silently wrong or huge). Chrome 148+ can opt into structured clone through the `message_serialization` manifest key and falls back to JSON otherwise `[MED]`.
- WebGPU is assumed. It is not reachable from the service worker `[MED]`, and adapters are missing or blocklisted on many machines; WebGPU and WASM backends and fp16/int8 variants produce slightly different vectors, so mixing them in one index adds noise.
- Memory climbs (model session, tokenizer, 10k x 384 floats, search index) and users see a heavy "Diggit" entry in Chrome Task Manager.
- Cold start: after a browser restart the first query waits seconds for model load.

**Why it happens:**
Benchmarks run on a developer's GPU laptop with 200 items. No published 10k-item throughput figure was found for this stack; any number must be measured `[LOW]`.

**How to avoid:**
- Run the model in a Web Worker inside the **offscreen document** (reason `WORKERS`), never the SW or UI thread. Only one offscreen document may exist per extension `[HIGH]` and it supports only the `runtime` API `[HIGH]`, so it cannot touch `chrome.storage`/`alarms`/`tabs`: it reads and writes IndexedDB directly and talks to the SW through `runtime` messaging.
- Create the offscreen document behind a single-flight promise lock (concurrent `createDocument` calls throw) plus a ready handshake before sending work.
- **Embedding is a persisted queue**, not part of the fetch path: items carry `embed_state` (`pending|done|failed`) and `embed_model_id`; the pump pulls small batches, writes results immediately, survives restarts, and is pausable. Sync never waits for embedding. Keyword search works from the first fetched item.
- Move vectors as `ArrayBuffer` via structured clone where supported; otherwise keep the vector write inside the offscreen document (it owns embedding and writes to IDB) and send only IDs and scores over messaging.
- Feature-detect WebGPU (`navigator.gpu.requestAdapter()` must return non-null) and fall back to WASM. Record backend and dtype in the model fingerprint; do not silently change dtype per backend.
- Truncate deliberately: models have a max sequence length (often 256 to 512 tokens). Embed `title + author/subreddit + first N chars`, not the whole description, and make this an explicit, versioned "embedding text recipe".
- Progressive first-run UX: show "Indexed 2,400 / 10,000 for meaning-search; keyword search already works on everything".
- Measure on a low-end target (4-core laptop, no discrete GPU) and set budgets: first-index time for 10k items, peak RSS, cold-start-to-first-semantic-result. Provide an idle policy to dispose the model session after long idle if memory is a problem, but warm it on `onStartup`.

**Warning signs:**
- Typed-array `.length` is `undefined` on the receiving side.
- Popup or overlay jank while a sync runs.
- Different vector values for identical text across runs or machines.
- Task Manager shows the extension above ~500 MB `[LOW]` threshold.

**Phase to address:** P1 (offscreen lifecycle and messaging spike), P4 (queue, batching, backend detection, budgets).

---

### Pitfall 9: IndexedDB as an unbackedup, un-migratable, single point of data loss

**What goes wrong:**
All data lives only in IndexedDB. Uninstalling the extension, clearing profile data, a corrupted profile, or quota/eviction wipes it, and (because of listing caps) it cannot be re-fetched. Schema migrations hang because other contexts (offscreen, popup, overlay) hold open connections and block the Dexie `versionchange` upgrade. Orama's in-memory index is persisted as one big snapshot and treated as the source of truth, so every cold start parses tens of MB of JSON and a snapshot/schema mismatch bricks search.

**Why it happens:**
Quota is not a problem with `unlimitedStorage` (quota is bounded by disk space `[HIGH]`) so durability is assumed. Chrome's docs also say "do not assume the data is permanent" because the user or disk pressure can delete it `[HIGH]`. Multi-context writers are forgotten.

**How to avoid:**
- Declare `unlimitedStorage` and call `navigator.storage.persist()` from an extension page; do not rely on either as a backup.
- **Export / import** (single JSON or NDJSON file; no cloud) as a first-class feature in the full view, and a periodic "you have N items not backed up" nudge. Do this before launch; it is also the answer to "I changed computers".
- **Dexie is the source of truth; every index is derived and rebuildable.** Store vectors as binary (`Float32Array`/`ArrayBuffer`) with the model fingerprint, not as nested JS arrays. Search can be exact cosine over a contiguous `Float32Array` (10k x 384 is about 15 MB and a few million multiply-adds, i.e. milliseconds), so confirm in P5 that Orama's persistence and restore cost at 10k to 50k items is acceptable or hold the index in memory and rebuild it from IDB at worker start. Orama's own docs recommend `Float32Array` and batched inserts of about 100 for vector documents `[MED]`.
- Version the schema; add `db.on('versionchange', () => db.close())` in every context; one writer for derived indexes; test an upgrade with the offscreen document and popup open.
- Keep `schemaVersion` on stored raw payloads so re-normalising does not require re-fetching.

**Warning signs:**
- No export button on the roadmap.
- A migration test only runs with a single tab/context.
- Search start time grows linearly with item count.

**Phase to address:** P1 (schema, versioning, multi-context rules), P5 (index persistence decision), P6/P7 (export/import UI).

---

### Pitfall 10: Search quality is assumed, not measured (short text, fusion, model changes, languages)

**What goes wrong:**
The success metric ("vague half-memory finds the right item in the top few results") is untested. Common failures:
- **Short tweets and titles** embed poorly and cluster generically; link-only, image-only and quote-tweet items have little or no text. Reddit `[removed]`/`[deleted]` bodies and YouTube "[Private video]" / "[Deleted video]" placeholders get embedded and pollute results.
- **RRF with default k=60** flattens the top ranks, so an exact keyword hit can sit at position 7 `[MED]`; raw scores from BM25 and cosine are on incompatible scales so naive score blending is brittle `[MED]`.
- **Missing model prefixes:** e5- and bge-family models need `query: ` / `passage: ` (or instruction) prefixes; omitting them degrades results silently with no error.
- **Pooling/normalisation mistakes** (skipping mean pooling or L2 normalisation) produce plausible but wrong similarities `[MED]`.
- **Multilingual:** all-MiniLM-L6-v2 is English-centric; the default BM25 tokeniser and stemmer in most JS search libraries are language-specific and do nothing useful for CJK or other scripts without whitespace. Handles, hashtags and URLs tokenise badly (`@name`, `#tag`, `t.co` links).
- **Model change = full re-index.** Switching on-device model or switching to an OpenAI key changes the vector space (and dimensions, e.g. 384 vs 1536), so old and new vectors cannot be compared. Mixing them in one index produces nonsense rankings.

**Why it happens:**
No evaluation data, so tuning is by feel on a handful of queries.

**How to avoid:**
- **Build a small golden set in P4/P5:** 40 to 100 real half-memory queries against a real (private, never committed) personal export, with the known target item; report recall@3/@10 and MRR on every retrieval change. Make this a roadmap deliverable, not a nice-to-have.
- Weighted RRF with a smaller k, or fusion by rank plus guaranteed top-N inclusion for exact phrase, exact handle and exact URL matches. Tune on the golden set.
- Embed a recipe that adds context (`author, subreddit/channel, title, body`) and skip embedding items under a minimum meaningful text length; fall back to keyword-only for them and show them.
- Filter placeholders and tombstones from the embedding queue.
- Store `{model_id, dtype, dims, pooling, prefix_recipe, text_recipe_version}` with each vector. A "vector space" is a first-class concept; searching uses exactly one. Changing it queues a background re-embed with progress and keeps the old index usable until the new one is complete.
- Choose language handling deliberately: either an English-first launch with an honest listing note, or a multilingual model (larger, 118 MB for e5-small int8 `[HIGH]`) plus Unicode-aware tokenisation (ICU/`Intl.Segmenter` for CJK). Decide in P4, not after reviews complain.
- Cloud embeddings via the user's key: show an estimate (items x tokens) before starting, handle 429s, respect per-request input limits, never silently fall back between local and cloud.
- Progressive hybrid UI: show keyword results instantly and merge semantic results when ready, because query embedding may be cold.

**Warning signs:**
- Tuning decisions justified by "looked good on my 5 queries".
- Two different `dims` values present in the vectors table.
- Exact-title queries do not return that item first.

**Phase to address:** P4 (recipe, fingerprint, queue), P5 (golden set, fusion tuning, tokenisation, multilingual decision).

---

### Pitfall 11: Overlay breaks on hostile host pages (CSS, fonts, z-index, CSP, keyboard) and leaks

**What goes wrong:**
- **rem scaling:** shadcn/Tailwind sizes are `rem`; shadow roots do not isolate `rem`, so a host page with `html { font-size: 62.5% }` or a zoomed root shrinks or grows the overlay.
- **Inherited properties** (font, color, line-height, letter-spacing, direction, text-transform, visibility, cursor) cross the shadow boundary, so host styles bleed in unless the host is reset.
- **Tailwind v4 and `@property`:** Tailwind v4 relies on `@property` registrations (for `--tw-shadow`, rings, gradients) that browsers do not apply from inside a shadow root; Tailwind added a `:host` selector for `@theme`, but the stylesheet still needs to be at document level, and a v4 extension's `@property` rules can break a host page that uses Tailwind v3 gradients `[MED]`. Shadows, rings and gradients silently disappear or break the page.
- **Portals escape the shadow root:** Radix/shadcn Dialog, Popover, Select, Tooltip and Toast portal to `document.body` by default, outside the shadow root where your CSS lives, so they render unstyled `[MED]`.
- **Dark mode:** the `.dark` class and `:root` variables live on the host document, not in the shadow tree.
- **Keyboard capture:** host pages bind their own single-key shortcuts (X: `j`/`k`/`/`; YouTube: `k`/`f`/`/`; Reddit and others), and global shortcuts such as Cmd/Ctrl+K are used by many sites' own command palettes. A shortcut with a conflict does not register, silently `[HIGH]`. At most four suggested shortcuts can be declared `[HIGH]`.
- **Keystroke visibility:** keyboard events are composed, so host-page scripts with window-level capture listeners can observe what the user types into the overlay, even in a closed shadow root. Search queries can be sensitive.
- **Layering:** z-index wars; host stacking contexts and fullscreen video (YouTube fullscreen hides anything outside the fullscreen element).
- **Injection hygiene:** double injection when the shortcut is pressed twice, SPA route changes, focus stolen back by the page, IME composition, event retargeting hiding `event.target`.
- **Style loading under strict page CSP** blocks inline `<style>` in some cases `[LOW]`.
- **Shown content:** the overlay lists private saved items on whatever page is open, including during screen sharing.

**Why it happens:**
shadcn assumes it owns the document; development happens on a blank test page.

**How to avoid:**
- Treat "overlay on hostile pages" as its own spike before any UI polish (P6 start; PROJECT.md already lists it as explicit first-UI-phase work).
- `:host { all: initial; }` plus an explicit base reset; set `font-size: 16px` on the root container and convert Tailwind `rem` to `px` at build (PostCSS `rem`-to-`px` plugin) or define the theme spacing in px for the overlay build only.
- Build a separate **overlay CSS bundle** that: rewrites `:root`/`.dark` to `:host`/`[data-theme=dark]`, injects concrete `--tw-*` defaults (or post-processes `@property` out), and is attached via `adoptedStyleSheets` (avoids inline-style CSP problems). Decide Tailwind v3 vs v4 for the overlay based on the spike result, not preference.
- Pass the shadow-root container as the portal target (`container` prop) for every Radix primitive, and mount any toast provider inside the shadow tree. Add a test that fails if any element appears under `document.body` outside your host element.
- Render in the browser top layer (`<dialog>`/popover) to beat z-index and stacking contexts; handle fullscreen by appending inside `document.fullscreenElement`.
- Keyboard: while open, handle `keydown/keyup/keypress` at capture on the host and stop propagation to the page, use `composedPath()`, trap focus, handle `compositionstart/end`, and close on Escape. Choose a default shortcut less likely to conflict, check `chrome.commands.getAll()` after install, and in onboarding surface "shortcut not set, click to choose" (opens `chrome://extensions/shortcuts` via `chrome.tabs.create`).
- Keystroke exposure: disclose it honestly in privacy docs, or render the input in an extension-origin iframe, which needs a `web_accessible_resources` entry (fingerprintable, see Pitfall 2) and ideally `use_dynamic_url` `[HIGH]`. Decide in P6; default recommendation is closed shadow root on-page plus honest disclosure, with the popup and full view as the "fully private" surfaces.
- Idempotent injection (global guard symbol, toggle on second press).
- Add an in-overlay "hide snippets" privacy toggle.
- Testing: Playwright with the extension loaded (persistent context) against local fixture pages that are deliberately hostile (62.5% root font size, `* { box-sizing: content-box }`, `zoom`, RTL, max z-index, strict CSP, own key handlers) and screenshot-diff each. Include real pages: x.com, youtube.com (including fullscreen), reddit.com, a PDF viewer, `chrome://newtab`, the Web Store (expected: popup fallback).

**Warning signs:**
- Overlay looks different on different sites.
- A dropdown renders unstyled at the bottom of `<body>`.
- Shadows and rings missing only in the overlay, not in the popup.
- Shortcut works in the popup test but not on YouTube.

**Phase to address:** P1 (design tokens, `:host` token strategy), P6 (overlay spike first, then UI), P7 (hostile-page regression suite).

---

### Pitfall 12: Opt-in user API key (storage, disclosure, scope)

**What goes wrong:**
The key is stored in `chrome.storage.sync` (uploaded to Google's servers and shared across devices), logged in errors, put in a URL, or left in IndexedDB exports. Item text from X/LinkedIn/Reddit/YouTube starts flowing to a third party without a clear, in-product, affirmative consent step, violating the prominent-disclosure rule `[HIGH]` and the "nothing leaves your device" promise. The extension ships `https://api.openai.com/*` as a required permission, which adds an install warning for a feature most users never use.

**Why it happens:**
It is "just a setting".

**How to avoid:**
- Store only in `chrome.storage.local` (never `sync`), excluded from export files by default, never logged, never included in diagnostics copy. Be honest that it is not encrypted at rest; do not claim otherwise (the policy asks for encryption for stored user data, so keep the claim narrow and document that the key stays on-device).
- Put the provider host in `optional_host_permissions` requested at opt-in time. HTTPS only, key in the `Authorization` header only `[HIGH]` (policy: no user data in headers or query params applies to user content; keys belong in headers).
- Blocking, specific consent screen before the first send: names the provider, says item text (titles, post bodies, author names) will be sent to it, says Diggit cannot see or control that provider's handling, shows an item-count and cost estimate, requires a click. A "Stop and delete cloud vectors" path returns to on-device mode and queues a local re-embed (Pitfall 10).
- Never mix local and cloud vectors in one index; never fall back silently.
- Sanitise error messages (strip headers/body) before they reach logs or UI.
- Privacy policy and the Limited Use statement describe this optional flow; the dashboard data-disclosure form must reflect it.

**Warning signs:**
- `chrome.storage.sync` appears anywhere near the key.
- The enable toggle has no confirmation dialog.
- The install-time warning list mentions a third-party AI host.

**Phase to address:** P4 (key handling and vector-space switch), P6 (consent UI), P7 (policy and disclosure accuracy).

---

### Pitfall 13: UI drift with Tailwind and shadcn over time

**What goes wrong:**
Ad-hoc `className` overrides, arbitrary values (`w-[317px]`), hard-coded colours, and one-off components accumulate; `shadcn add` re-run overwrites local edits; light/dark diverge; the overlay and the popup/full view (which are not in a shadow root) end up on two different CSS pipelines that drift apart.

**Why it happens:**
shadcn components are copied source, so nothing forces consistency (PROJECT.md already notes shadcn alone does not stop this). Lint plugins for Tailwind class rules have lagged behind major Tailwind versions `[LOW]`, so the guardrail may not run on the version you chose.

**How to avoid:**
- Write UI-SPEC.md (tokens, spacing scale, type scale, radii, density, states) before the first UI phase.
- Ban arbitrary values and raw colours via lint (verify the plugin supports your Tailwind version first; if not, enforce with a small custom ESLint/Stylelint rule or a CI grep for `\[\d+px\]`, `#[0-9a-f]{3,6}`, `rgb(`).
- One token source (CSS variables) compiled into two outputs: document-level CSS for extension pages and the `:host` overlay bundle (Pitfall 11). Test that they come from the same variables.
- A kitchen-sink page rendering every component state in light and dark, included in screenshot tests.
- Treat modified shadcn files as owned code: record changes in a CHANGELOG comment, and review `shadcn diff` before any update.
- Keep the component set small; add a component only when UI-SPEC needs it.

**Warning signs:**
- PRs adding `className` strings with colour or size values.
- Overlay and popup buttons differ in height or radius.
- Dark mode bugs reported only in one surface.

**Phase to address:** P1 (tokens, lint, kitchen-sink), reinforced in every UI phase; P7 (visual regression).

---

## Moderate Pitfalls

### Pitfall 14: Multiple accounts, logout, and identity mix-ups
**What goes wrong:** The user switches the X/YouTube/LinkedIn account in the browser between syncs and Diggit merges two people's saves, or YouTube's multi-account `authuser`/brand-account context returns the wrong library `[LOW]`. A logged-out state (login HTML) is reported as an error or as "zero items".
**Prevention:** Capture the platform account ID on connect and on each sync; if it changes, stop and ask (separate library per account, or "replace"). Distinguish `auth_required` from `schema_changed`. The onboarding "logged-in detection" must be a cheap, read-only same-origin check, not a scrape.
**Phase:** P2 (account identity in connector interface), P3.

### Pitfall 15: Reddit specifics
**What goes wrong:** Saved items are mixed posts (`t3_`) and comments (`t1_`); comments have `link_title` but no post title, bodies can be `[removed]`, NSFW items surface in the overlay, and Reddit rate-limits generic or high-frequency clients `[LOW]`. Reddit's new front end differs from old.reddit, and logged-in JSON endpoints and their behaviour change without notice `[LOW]`.
**Prevention:** One normaliser per kind, a placeholder filter, NSFW flag stored and a "hide NSFW in overlay" setting, small page sizes of up to 100 with jittered pauses, endpoint verified in the spike. Reddit's data export is URL-only, so it is not a backfill alternative `[MED]`.
**Phase:** P2/P3.

### Pitfall 16: YouTube Watch Later / Liked quirks
**What goes wrong:** Private, deleted and region-blocked videos appear as placeholders with no title. Descriptions are truncated in list responses. Liked videos include YouTube Music. Continuation tokens expire. Client version rotation breaks requests `[LOW]`.
**Prevention:** Filter placeholders, never re-embed them, keep the minimal fields the list gives (title, channel, duration, URL) and do not fetch each video's page for descriptions in v1 (a request per video is the fastest route to bot detection; PROJECT.md already scopes deep content out). Make description indexing best-effort from whatever the list returns.
**Phase:** P3.

### Pitfall 17: LinkedIn saved-post structure
**What goes wrong:** Saved items are mixed (posts, articles, jobs, newsletters, events), reshares embed an original post, content is rich text with truncation ("...see more"), and no public documentation for the saved-items endpoint or pagination exists; it must be reverse-engineered or captured from the saved-items page `[MED]`. Official export has URLs and dates only `[MED]`.
**Prevention:** Type-tag items, index what the saved-items view renders, handle truncation honestly (show "open original"), prefer passive capture (Pitfall 3), treat the connector as experimental.
**Phase:** P3 (research flag).

### Pitfall 18: Offscreen and messaging races
**What goes wrong:** Two components call `createDocument` concurrently and one throws; messages sent before the offscreen listener is registered are dropped; the offscreen document closes (e.g. extension reload) and queued work is lost; Dexie holds open connections across contexts.
**Prevention:** Single-flight `ensureOffscreen()` using `chrome.runtime.getContexts`, a ready handshake with retry, idempotent job messages keyed by job ID, work state in IndexedDB not messages.
**Phase:** P1.

### Pitfall 19: No telemetry means blind debugging
**What goes wrong:** With no analytics (a product principle) you cannot see that X connector broke for 40% of users until reviews arrive.
**Prevention:** Local ring-buffer diagnostics (no item text, no cookies, no IDs beyond platform name and error code), a "Copy diagnostics" button the user triggers and can read before pasting into a GitHub issue, in-UI "Platform changed? Update available" copy, and a public status/known-issues page. Do not add Sentry or analytics to "fix" this; it would contradict disclosures.
**Phase:** P2 (diagnostics log), P7 (known-issues page).

### Pitfall 20: Result trust and link-out behaviour
**What goes wrong:** Original URLs (tweet permalink, `reddit.com/r/.../comments/...`, `youtube.com/watch?v=`, LinkedIn activity URL) go stale or redirect; clicking from the overlay opens in the current tab and loses the user's page.
**Prevention:** Store canonical IDs and rebuild URLs per platform, open in a new tab by default, show source icon and saved/synced date.
**Phase:** P5/P6.

## Minor Pitfalls

### Pitfall 21: Listing, version and store hygiene
**What goes wrong:** Description claims do not match behaviour ("fully offline", "never contacts anything") while the API-key path exists; screenshots show other people's content or real handles; version numbers or the manifest `minimum_chrome_version` do not reflect used APIs (e.g. `action.openPopup` needs Chrome 127+ `[HIGH]`; Chrome 150 alarm-persistence behaviour differs `[HIGH]`).
**Prevention:** Claims review against actual network behaviour (DevTools Network tab clean on a full session) before submit; demo data for screenshots; set `minimum_chrome_version` deliberately.
**Phase:** P7.

### Pitfall 22: Chrome-only UX gaps
**What goes wrong:** Incognito (extension disabled by default), multiple Chrome profiles (each has its own separate library, which users may not expect), file:// pages (need explicit user allow), PDF viewer pages, and browser-restart timing for the first background sync.
**Prevention:** Document in onboarding/FAQ; show profile name in the full view; the popup fallback covers pages where the overlay cannot inject.
**Phase:** P6.

### Pitfall 23: `action.openPopup` as the fallback
**What goes wrong:** `chrome.action.openPopup()` exists in Chrome 127+ `[HIGH]` but whether it works from a `commands.onCommand` handler without extra conditions is not stated in the docs `[verify]`. Also the reserved `_execute_action` command does not fire `onCommand` `[HIGH]`, so you cannot use it for the overlay path.
**Prevention:** Use a custom command; test the fallback on `chrome://newtab` and the Web Store; if `openPopup` is unreliable, fall back to `chrome.windows.create({ type: 'popup', url: 'search.html' })` or opening the full view in a tab.
**Phase:** P6.

---

## Technical Debt Patterns

Shortcuts that seem reasonable but create long-term problems.

| Shortcut | Immediate Benefit | Long-term Cost | When Acceptable |
|----------|-------------------|----------------|-----------------|
| Mirror semantics (`local := remote`) in sync | Simple code, "always matches the platform" | Capped or failed fetch deletes user data that cannot be re-fetched | Never |
| Parser stores only normalised fields, no raw payload | Smaller DB | Parser fix or new field requires re-fetch, which is capped and risky | Never for v1; keep trimmed raw payload |
| Hard-code query IDs / client versions | Connector works today | Silent breakage on rotation; review lag prevents quick fix | Only as a documented fallback behind runtime discovery |
| Persist whole Orama snapshot as the source of truth | Fast to implement | Slow cold start, bricked index on schema change, double storage | Prototype only; derive and rebuild in production |
| Embed in the sync loop | One pipeline | Sync stalls on model speed; UI jank; lost work on SW death | Never |
| Download model from HF on first run | Smaller package | Network call and permission, failure UX, claims weakened, CDN dependency | Only for an optional large multilingual model, user-triggered |
| Single global CSS for overlay and extension pages | One build | Overlay breaks on host pages (rem, `@property`, `:root`) | Never; two outputs from one token source |
| `<all_urls>` content script "for now" | Overlay always ready | Install warning and review scrutiny; costly to remove after users accept | Never; use `activeTab` + `scripting` |
| Required (not optional) host permissions for all platforms | Simpler onboarding code | Heavy install warning, new platform = permission escalation | Never; use `optional_host_permissions` per platform |
| Skip golden-set evaluation | Faster to "done" | Cannot prove core value or tune fusion; regressions invisible | Never |
| Add analytics/Sentry for connector breakage | Visibility | Contradicts core principle and disclosures | Never in v1 |

## Integration Gotchas

| Integration | Common Mistake | Correct Approach |
|-------------|----------------|------------------|
| X (bookmarks) | Hard-coded GraphQL `queryId`; replaying `x-client-transaction-id` or forging it; assuming `next_token` always returns; assuming 800 is complete | Passive capture of the site's own responses or runtime discovery; never forge; treat cursor end as "reached end or hit cap", keep accumulating |
| X (ToS) | Assuming read-only equals allowed | Terms prohibit automated access without written consent (third-party summary `[LOW]`); disclose in onboarding; keep traffic minimal and user-visible |
| Reddit (saved) | Treating ~1,000 listing as full history; treating `[removed]` as content; using export CSV as backfill | Accumulate; filter placeholders; export is bare IDs and links only |
| YouTube (Watch Later / Liked) | Using the Data API (empty or 403 for WL `[MED]`); fetching each video's page for descriptions | Use the logged-in web data (page data plus continuation); index list-level fields only in v1 |
| LinkedIn (saved) | Active API replays from SW; many extensions at once; exposing `web_accessible_resources` on linkedin.com | Passive capture; slow user-initiated runs; no WAR for LinkedIn; off-by-default consent |
| Transformers.js / ORT | CDN WASM, remote models, `unsafe-eval` | Bundled assets, `wasm-unsafe-eval` only, `wasmPaths` to `runtime.getURL`, remote models disabled |
| Chrome messaging | Sending `Float32Array`/`Blob`/`Map` through default JSON messaging | Opt in to `message_serialization: structured_clone` (Chrome 148+, verify) or keep vectors inside the offscreen/IDB boundary |
| Offscreen document | Using `chrome.storage`/`tabs` from it; concurrent `createDocument` | Only `runtime` API there; single-flight create plus handshake |
| `chrome.alarms` | Sub-30 s periods; trusting persistence | 30 s minimum; recheck alarms on every SW start; treat as best-effort |
| Radix/shadcn portals | Default portal to `document.body` | Pass shadow container to every portal; mount toasts in shadow tree |
| User embedding API (OpenAI-style) | Key in `storage.sync`; send without consent; mix dims | `storage.local`, optional host permission, consent screen, separate vector space |
| CWS dashboard | Privacy fields that disagree with behaviour; no reviewer test path | Accurate disclosure form; demo-data mode in test instructions |

## Performance Traps

| Trap | Symptoms | Prevention | When It Breaks |
|------|----------|------------|----------------|
| Embedding on the main thread or in the SW | UI freezes, SW killed | Worker in offscreen doc, batched persisted queue | Already at a few hundred items |
| Whole-index JSON snapshot load at startup | Slow first search after browser start | Binary vectors in IDB, derive index, benchmark restore | Roughly 5k to 10k+ items `[LOW]`; measure |
| Re-embedding the query per keystroke without cancel/debounce | Lag, stale results | Debounce ~100 ms, cancel stale, show keyword results immediately | Any scale on slow CPUs |
| Model session kept after long idle with big vocab model | Task Manager shows hundreds of MB | Measure; idle dispose policy with warm-on-startup | After browser has run for hours |
| Unbounded `liveQuery`/full-table reads in popup and overlay | Jank, memory | Paginate, index IDB fields, filter by platform and date with compound indexes | 10k+ items |
| Per-item network fetch for enrichment | Account flags, slow sync | Index list-level fields only in v1 | Any scale; safety issue before performance issue |
| Dexie writes one-by-one | Slow backfill | `bulkPut` in page-sized batches inside transactions | Thousands of items |
| WebGPU shader recompiles on varying sequence lengths | Slow first batches | Pad or bucket sequence lengths; feature-detect; benchmark both backends | Large first index |
| Overlay mount cost on each invoke (inject script, parse CSS, hydrate React) | Visible delay after shortcut | Keep injected bundle small, attach stylesheet once, pre-warm search worker, avoid heavy deps | Perceptible above ~150 ms |

## Security Mistakes

| Mistake | Risk | Prevention |
|---------|------|------------|
| Reading, logging or storing platform session cookies (`li_at`, `JSESSIONID`, `ct0`, SAPISID) | Authentication data is a restricted category under CWS user data policy `[HIGH]`; account takeover if exfiltrated; reviewers flag it | Never persist cookie values; use them transiently in a same-origin request or avoid reading them; no `cookies` permission unless spike requires it; never in diagnostics |
| Open shadow root plus global listeners | Page scripts can read overlay DOM and observe keystrokes | Closed shadow root; capture-phase handling; document the residual keystroke visibility; privacy toggle for snippets |
| `externally_connectable` or message handlers that accept any sender | Web pages or other extensions trigger sync, read items | No `externally_connectable`; validate `sender.id` and sender URL in every handler |
| Rendering item text as HTML | XSS inside the overlay on a third-party page | Render as text; sanitise any rich text with a strict allowlist; no `dangerouslySetInnerHTML` |
| `web_accessible_resources` with broad `matches` | Extension fingerprinting by LinkedIn and others; page can load your files | None by default; if required, exact origins, specific files, `use_dynamic_url` `[HIGH]` |
| API key in logs, errors, exports, or `storage.sync` | Key leak, cost abuse | See Pitfall 12 |
| Trusting platform response fields in the UI | Malicious post content rendered as links/HTML | Validate URL schemes (`https:` only), open with `noopener`, escape everything |
| Fetching remote config that changes behaviour | Remotely-hosted-code violation, supply-chain risk | No remote config in v1; ship updates through the Store |
| Diagnostics that include item text or URLs | Privacy policy violation | Platform name and error code only |

## UX Pitfalls

| Pitfall | User Impact | Better Approach |
|---------|-------------|-----------------|
| First sync silently takes 10+ minutes | User thinks it is broken, closes Chrome, restarts at page 1 | Resumable job, progress per platform, "safe to close" messaging, ETA, status persisted |
| Zero items shown as "synced" | Confusion; distrust | Explicit states: `connected`, `syncing`, `last synced`, `paused (rate-limited)`, `needs login`, `platform changed`; each with a human sentence and next action |
| Cap not explained | "Where are my 3,000 Reddit saves?" | Per-platform note: "Reddit shows Diggit your most recent ~1,000 saves; Diggit keeps everything it sees from now on" |
| LinkedIn consent buried | Banned account, angry review | Off-by-default, explicit risk copy, separate from other platforms |
| Permission prompt at install for all four platforms | Install abandonment | Optional permissions requested at "Connect X" with a one-line reason |
| Semantic results shown late, replacing keyword results (layout jumps) | Disorienting; mis-clicks | Stable list, in-place merge, subtle "refining" indicator |
| Shortcut not working with no explanation | "Extension is broken" | Onboarding verifies `commands.getAll()`; clear page for remapping; popup fallback message explaining why overlay cannot open on this page |
| Overlay shows private items while screen sharing | Embarrassment, privacy leak | Hide-snippets toggle; avoid auto-open |
| Model download or first index with no progress | Perceived hang | Progress and the fact keyword search already works |
| Light/dark mismatch in overlay vs page | Visual jarring | Follow `prefers-color-scheme` or the user's Diggit setting, not the host page |

## "Looks Done But Isn't" Checklist

- [ ] **Sync engine:** often missing resume-after-kill. Verify by stopping the service worker mid-backfill and confirming resume from the saved cursor with no duplicates and no stuck "syncing".
- [ ] **Sync engine:** often missing no-delete-on-absence. Verify by simulating a truncated listing and a parse failure; item count must never decrease.
- [ ] **Each connector:** often missing logged-out detection. Verify by logging out and syncing; status must be `needs login`, not "0 items" or "schema changed".
- [ ] **Each connector:** often missing circuit breaker. Verify by injecting a 429 and a challenge page; platform pauses with persisted backoff and others continue.
- [ ] **Packaged build:** often missing offline model/WASM loading. Verify with the unpacked-from-zip build and network disabled; embeddings still compute.
- [ ] **Packaged build:** often has stray remote URLs. Verify with a CI grep and Network tab on a full session.
- [ ] **Manifest:** often keeps unused permissions. Verify each permission and host maps to a named feature and a dashboard justification.
- [ ] **Install warnings:** verify the warning list in `chrome://extensions` shows no "all websites" and minimal text.
- [ ] **Overlay:** often only tested on a blank page. Verify on the hostile fixture set, x.com, youtube.com (including fullscreen), reddit.com, a PDF, `chrome://newtab`, and the Web Store (popup fallback).
- [ ] **Overlay:** verify no node escapes the shadow host into `document.body` (dropdowns, tooltips, toasts).
- [ ] **Overlay:** verify rem-independence by loading a page with `html { font-size: 62.5% }`.
- [ ] **Search:** often missing a measured quality bar. Verify recall@3/@10 on the golden set and an exact-title query returning rank 1.
- [ ] **Vectors:** verify every vector row has a model fingerprint and only one fingerprint is active.
- [ ] **Model change:** verify switching local to cloud and back re-embeds without breaking search in between.
- [ ] **Storage:** verify export then wipe then import round-trips the library; verify an IDB schema upgrade with offscreen, popup and full view open.
- [ ] **API key:** verify the consent screen blocks the first send; key absent from storage.sync, logs, export and diagnostics.
- [ ] **Privacy:** verify policy, dashboard disclosures, in-product disclosure screen and listing copy all say the same thing, and the Limited Use sentence is present.
- [ ] **Review readiness:** verify demo-data mode is reachable without any login and is documented in test instructions.
- [ ] **Accounts:** verify behaviour on account switch and on multiple Chrome profiles.
- [ ] **Light/dark:** verify both in overlay, popup and full view with the same token source.

## Recovery Strategies

| Pitfall | Recovery Cost | Recovery Steps |
|---------|---------------|----------------|
| Platform changes endpoint or schema (any connector) | MEDIUM | Connector shows `platform changed`; others unaffected; ship a fix through the Store (days to weeks of review lag `[HIGH]`); re-normalise stored raw payloads locally; publish a known-issues note |
| User account restricted by a platform | HIGH (reputational) | Immediately pause that connector via release; publish guidance; consider default-off or removal of the connector; never auto-resume |
| Platform complains to CWS or extension taken down | HIGH | Keep LinkedIn (highest risk) and X connectors independently removable; have a prepared build without them; appeal with documented read-only, user-initiated behaviour `[LOW]` |
| CWS rejection (permissions or disclosure) | LOW-MEDIUM | Read the violation code, fix the exact cause, update dashboard and policy, appeal if the reviewer is wrong `[HIGH]`; avoid repeated blind resubmissions |
| Local data lost (uninstall, profile reset) | HIGH | Import from export file if the user has one; otherwise re-backfill (capped); this is why export is a v1 feature |
| Embedding model or recipe changed | MEDIUM | Background re-embed behind a new vector space; keep the old index active until complete; show progress |
| Index corrupted or snapshot mismatch | LOW | Drop derived index, rebuild from Dexie (vectors and text) at next start |
| Overlay broken on a popular site after the site updates | LOW-MEDIUM | Popup fallback remains; add the site to the hostile-page fixtures; patch CSS |
| Shortcut conflict | LOW | User remaps at `chrome://extensions/shortcuts`; onboarding detects unset shortcut |
| API-key user hits unexpected cost | MEDIUM | Always show estimate; chunked, pausable cloud embedding with a hard cap and spend note |

## Pitfall-to-Phase Mapping

| Pitfall | Prevention Phase | Verification |
|---------|------------------|--------------|
| 1 Broad host permissions for overlay | P1 (manifest), P6 | Install-warning preview shows no "all websites"; overlay works via `activeTab` + `scripting`; falls back on restricted pages |
| 2 Account flags from sync | P2 (engine), P3 (per platform), P7 | Throttle and circuit-breaker tests; manual soak on a throwaway account per platform; LinkedIn consent gate present |
| 3 Endpoint churn and transport choice | P1/P2 spike, P3, P7 | Transport decision documented per platform; fixture contract tests; unknown shape yields error not 0 items; live smoke checklist before release |
| 4 Capped listings, mirror semantics | P2, P3, P6 | No set-difference deletes; truncated-listing simulation leaves count unchanged; cap copy in UI |
| 5 SW termination and alarms | P1, P2 | Kill-mid-sync test passes; alarms recreated on SW start; lease expiry resumes |
| 6 Remotely hosted code and assets | P1 spike, P4, P7 | Packed build works offline; CI grep finds no remote script/WASM URLs or `eval`; CSP minimal |
| 7 CWS policy, disclosure, reviewability | P1, P6, P7 | Dashboard justifications written; in-product disclosure with explicit click; policy has Limited Use sentence; demo mode; Unlisted pre-review feedback addressed |
| 8 Embedding pipeline blocking/bloat | P1 spike, P4 | Budgets met on low-end hardware: first-index time, peak memory, cold-start-to-first-semantic-result; UI stays responsive during sync |
| 9 Storage durability, migrations, index persistence | P1, P5, P6/P7 | Export/import round-trip; multi-context upgrade test; index rebuilds from Dexie |
| 10 Search quality, fusion, languages, model change | P4, P5 | Golden-set recall@3/@10 reported per change; one active vector space; multilingual decision recorded |
| 11 Overlay on hostile pages | P1 (tokens), P6 spike first, P7 | Hostile-fixture screenshot suite and real-site checklist pass; no escaped portals; rem test |
| 12 Opt-in API key | P4, P6, P7 | Consent blocks first send; key only in `storage.local`; optional host permission requested at opt-in |
| 13 UI drift | P1, every UI phase, P7 | Lint and CI grep clean; kitchen-sink screenshots; single token source for two CSS outputs |
| 14 Multi-account and logout | P2, P3 | Account-switch test stops sync and prompts |
| 15 to 17 Platform data quirks | P3 (research flag) | Per-platform fixtures include placeholders, deleted items, mixed kinds |
| 18 Offscreen and messaging races | P1 | Rapid concurrent calls create exactly one offscreen doc; handshake test |
| 19 Blind debugging without telemetry | P2, P7 | Diagnostics copy contains no item text; known-issues page exists |
| 20 to 23 Misc UX and listing hygiene | P5 to P7 | Checklist items above |

## Phase Research Flags

- **P1/P2 transport spike (all four platforms):** HIGH need. Decide passive capture versus same-origin fetch versus SW fetch per platform; verify whether `x-client-transaction-id` is needed for Bookmarks, how YouTube and LinkedIn derive auth headers, and Reddit's current logged-in listing endpoints.
- **P3 X and LinkedIn connectors:** HIGH need for deeper research at plan time (detection behaviour, saved-items endpoints, cap behaviour for current accounts).
- **P4 model and runtime packaging:** MEDIUM need. Measure first-index throughput, memory, WebGPU availability, dtype choice, and decide English-first versus multilingual; verify Chrome 148 `message_serialization` behaviour for typed arrays.
- **P5 index persistence and fusion:** MEDIUM need. Benchmark Orama restore at 10k to 50k items versus a flat `Float32Array` cosine scan.
- **P6 overlay:** MEDIUM need. Hostile-page spike, Tailwind v3 versus v4 in shadow DOM, `openPopup` from command handler, keystroke-visibility decision.
- **P7 Store submission:** LOW-MEDIUM. Policies are documented, but verify current branding and trademark rules and the data-disclosure form fields on the day of submission.

## Sources

- Chrome Web Store, Troubleshooting violations (remotely hosted code, single purpose, excessive permissions, privacy policy, user data, secure transmission) `[HIGH]`: https://developer.chrome.com/docs/webstore/troubleshooting
- Chrome Web Store, Review process (review times, broad host permissions, obfuscation) `[HIGH]`: https://developer.chrome.com/docs/webstore/review-process
- Chrome Web Store, User data FAQ (Limited Use, prominent disclosure, local-only still needs disclosure, privacy policy) `[HIGH]`: https://developer.chrome.com/docs/webstore/program-policies/user-data-faq
- Chrome Web Store, Limited Use policy `[HIGH]`: https://developer.chrome.com/docs/webstore/program-policies/limited-use
- Extension service worker lifecycle (30 s idle, 5 min, 30 s fetch) `[HIGH]`: https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
- chrome.offscreen API (reasons, single document, runtime-only) `[HIGH]`: https://developer.chrome.com/docs/extensions/reference/api/offscreen
- chrome.alarms API (30 s minimum, persistence, delays) `[HIGH]`: https://developer.chrome.com/docs/extensions/reference/api/alarms
- activeTab concept (keyboard command grants it; restricted URLs) `[HIGH]`: https://developer.chrome.com/docs/extensions/develop/concepts/activeTab
- chrome.commands API (4 suggested shortcuts, conflicts, `_execute_action`) `[HIGH]`: https://developer.chrome.com/docs/extensions/reference/api/commands
- chrome.action API (`openPopup` Chrome 127+) `[HIGH]`: https://developer.chrome.com/docs/extensions/reference/api/action
- web_accessible_resources (fingerprinting, `use_dynamic_url`) `[HIGH]`: https://developer.chrome.com/docs/extensions/reference/manifest/web-accessible-resources
- Permission warnings guidance and permissions list `[HIGH]`: https://developer.chrome.com/docs/extensions/develop/concepts/permission-warnings
- Content scripts (isolated world, injection, CSP) `[HIGH]`: https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts
- Cross-origin isolation for extensions `[HIGH]`: https://developer.chrome.com/docs/extensions/mv3/cross-origin-isolation
- Structured clone messaging (`message_serialization`, Chrome 148) `[MED]`: https://developer.chrome.com/blog/structured-clone-messaging
- Hugging Face model file listings (MiniLM int8 23 MB, multilingual-e5-small int8 118 MB) `[HIGH]`: https://huggingface.co/Xenova/all-MiniLM-L6-v2/tree/main/onnx and https://huggingface.co/Xenova/multilingual-e5-small/tree/main/onnx
- Transformers.js in MV3 (CDN fetch failure, bundling, `wasm-unsafe-eval`, WebGPU unavailable in SW) `[MED]`: https://medium.com/@vprprudhvi/running-transformers-js-inside-a-chrome-extension-manifest-v3-a-practical-patch-d7ce4d6a0eac , https://medium.com/@GenerationAI/transformers-js-onnx-runtime-webgpu-in-chrome-extension-13b563933ca9 , https://huggingface.co/blog/transformersjs-chrome-extension
- BleepingComputer, LinkedIn scans for 6,000+ Chrome extensions `[MED]`: https://www.bleepingcomputer.com/news/security/linkedin-secretely-scans-for-6-000-plus-chrome-extensions-collects-data
- LinkedIn automation restriction guidance (vendor sources, commercial bias) `[LOW]`: https://www.linkedhelper.com/blog/linkedin-automation-security-study/ , https://cleverly.co/blog/why-linkedin-automation-tools-get-your-account-banned-and-what-to-do-instead
- Twitter Web Exporter (network-interceptor approach) `[MED]`: https://github.com/prinsss/twitter-web-exporter
- X bookmark limits and endpoint behaviour (vendor blog, unconfirmed) `[LOW]`: https://contextbolt.com/blog/twitter-bookmark-limit/
- X scraping terms and enforcement (secondary summaries) `[LOW]`: https://conductatlas.com/platform/x/x-terms-of-service/acceptable-use-and-scraping-prohibition/
- Reddit ~1,000 listing cap (PRAW docs quoted by vendor blogs) `[MED]`: https://contextbolt.com/blog/reddit-saved-posts-limit/
- YouTube Watch Later not available through the Data API `[MED]`: https://github.com/jdf76/plugin.video.youtube/issues/199 and related threads
- LinkedIn saved items have no public API; export is URL-only `[MED]`: https://contextbolt.com/blog/export-linkedin-saved-posts/
- Tailwind v4 `@property` and shadow DOM (PR 15975, WXT issue 1955) `[MED]`: https://github.com/tailwindlabs/tailwindcss/pull/15975 , https://github.com/wxt-dev/wxt/issues/1955
- WXT and Radix/shadcn portals escaping shadow root `[MED]`: https://wxt.dev/guide/resources/faq , https://blog.rxliuli.com/p/7e7a1dd99853473ab2af10fdd23dc488/
- Reciprocal Rank Fusion pitfalls (k=60, score scales) `[MED]`: https://dev.to/ji_ai/reciprocal-rank-fusion-why-k60-buries-your-best-hit , https://bigdataboutique.com/blog/reciprocal-rank-fusion-how-it-works-and-when-to-use-it
- Orama performance guidance (Float32Array, batch inserts) `[MED]`: https://www.mintlify.com/oramasearch/orama/guides/performance-optimization
- Chrome offline storage and eviction (Chrome Apps doc, dated) `[MED]`: https://developer.chrome.com/docs/apps/offline_storage

---
*Pitfalls research for: privacy-first MV3 extension aggregating saved items from X, Reddit, YouTube and LinkedIn with on-device hybrid search*
*Researched: 2026-10-19*
