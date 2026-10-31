# Phase 2: Reddit Sync End to End - Context

**Gathered:** 2026-11-01
**Status:** Ready for planning

<domain>
## Phase Boundary

The user's real Reddit saved posts and saved comments sync into Diggit and become searchable in the existing full page. They arrive through a shared, platform-agnostic sync engine (connector interface, transport, resumable checkpointed jobs, polite scheduler with persisted back-off, error taxonomy, per-platform status) that Phase 5 reuses for YouTube, X and LinkedIn. The phase covers connecting Reddit (asking for site access at connect time), full import with resume, background and manual sync, plain-language status and errors, and disconnecting with an optional delete of Reddit data. Requirements: CONN-01, CONN-03, CONN-06, SYNC-01, SYNC-02, SYNC-03, SYNC-05, SYNC-06, SYNC-07, SET-02.

Out of this phase: semantic search (Phase 3), palette/overlay (Phase 4), other connectors (Phase 5), filters/sort/settings control centre (Phase 6), onboarding (Phase 7).

</domain>

<decisions>
## Implementation Decisions

### Reddit Connection and Data
- Transport: the service worker fetches Reddit's own JSON listing (`/user/{me}/saved.json`, 100 per page, `after` cursor; username from the logged-in session, e.g. `/api/me.json`) using the user's existing session cookies. Access comes from an **optional** host permission for `reddit.com` requested via `chrome.permissions.request` in the Connect click handler (user gesture). No install-time host permission. This must be confirmed in the phase research spike (cookies sent from SW, no Origin rejection, rate-limit headers); if it fails, fall back to an injected same-origin fetch in a Reddit tab behind the same Transport interface.
- Indexed fields: posts (`t3_`) → title, selftext body, subreddit (as `context`), author. Comments (`t1_`) → comment body as `text`, parent post title (`link_title`) as `title`, subreddit, author. `[removed]` / `[deleted]` bodies are dropped (title-only). NSFW flag (`over_18`) is stored; NSFW items show normally in the full page (an overlay hide setting comes later).
- Date: posted date (`dateKind: 'posted'`, `created_utc`), because Reddit does not expose save time. Listing order is kept as a secondary "saved order" field for later use.
- No remote thumbnails for Reddit in Phase 2: text rows only, no `img-src` CSP change, nothing loaded from Reddit image servers. Revisit for YouTube in Phase 5.

### Sync Engine Behaviour
- Background sync every 30 min while Chrome is open via `chrome.alarms` (`persistAcrossSessions` set explicitly; verified/recreated on every SW start). Backfill runs in short resumable slices with a 30 s resume alarm; progress (cursor + page of items) is committed in the same Dexie transaction so an SW kill loses at most one page; a lease prevents two SW wake-ups running the same connector.
- Pace: one request at a time per platform, 2–5 s jittered pause between pages. On 429/5xx honour `Retry-After`, otherwise exponential back-off (1 min doubling to max 1 h), persisted in Dexie so it survives restarts.
- Incremental sync stops once a whole page contains only already-known items (stop-on-overlap) or at the end of the listing. Backfill records `reachedEnd` vs `hitCap` (Reddit's ~1,000 limit) honestly.
- Accumulate, never mirror: items absent from Reddit's listing are never deleted; track `lastSeenAt` / `stillListed`. Only an explicit user delete removes data. Dedupe on Reddit fullname (`reddit:t3_xxx` / `reddit:t1_xxx`).

### Status and Controls in the Full Page
- A "Platforms" button in the existing header opens a shadcn Sheet listing each platform (Reddit active; X, YouTube, LinkedIn shown as "Coming soon") with Connect / Sync now / Disconnect per platform and "Sync all" at the top. Phase 6 grows this into the control centre.
- Status wording: "Not connected" · "Syncing… 340 items" · "Synced 5 min ago · N items" · error sentence plus an action button, e.g. "Log in to Reddit" (opens reddit.com/login), "Reddit asked Diggit to slow down. Retrying at 14:05", "Diggit needs an update for Reddit". The header shows a compact indicator while anything syncs.
- Disconnect: AlertDialog with checkbox "Also delete Reddit's N items from Diggit", unchecked by default. Disconnecting removes the optional host permission and stops syncing.
- Demo library and real data are independent: the existing Demo switch controls only `isDemo` items and never touches real Reddit items.

### Safety and Testing
- Read-only enforced in code: the shared Transport allows GET only, and a unit test fails on any other method. An ESLint import-boundary rule keeps `connectors/*` from importing `db/` or each other (connectors are pure: fetch page → normalise).
- Every Reddit response is parsed with a zod schema. Parse failure → `schema_changed` ("Diggit needs an update"), with no writes and no "0 items". A login redirect / HTML / 401/403 maps to `auth_required`, not `schema_changed`. Shared error taxonomy: `auth_required`, `rate_limited`, `schema_changed`, `network`, `platform_blocked`, `unknown`, each with a human sentence and next step.
- Tests: sanitised recorded Reddit JSON fixtures drive Vitest contract tests (parser, normaliser, state machine, back-off, merge/no-duplicate, no-delete-on-absence). Playwright E2E runs against a local fake Reddit server (e2e builds add a localhost host permission), covering import, resume after SW termination, no duplicates, re-sync, schema-change and logged-out states, and disconnect + delete.
- Live verification: a manual smoke test at UAT with the user's real Reddit account (saves import; the saved list is identical before and after).

### UI Lint Decision (user, 2026-11-01, during UI-SPEC review)
- The generated shadcn `sheet.tsx` and `alert-dialog.tsx` overlays keep `bg-black/10`; a two-file ESLint override exempts exactly those files from the black/white colour ban (the user chose this over swapping in a token scrim).

### Post-Research Decisions (user, 2026-11-01)
- Reddit account switch: keep the previous account's items and add the new account's saves (accumulate); the Platforms sheet shows the current username.
- `platform_blocked` raises the header attention icon too (it can last hours), in addition to the sheet. This amends the UI-SPEC rule that auto-retried errors stay sheet-only.
- If the early live-account spike finds that neither the service-worker fetch nor the in-tab fetch can read Reddit saves, do not stop the phase: finish the shared sync engine, connector, UI and tests against the fake Reddit server and recorded fixtures, record the live transport as an open issue, and fix it later.

### Claude's Discretion
- Dexie schema additions (e.g. `syncState`, per-item `lastSeenAt`/`stillListed`/`nsfw`/`savedOrder`) and the version upgrade, connector/transport/registry file layout, message names, exact alarm names, and lease duration — within the decisions above.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/db/db.ts`: Dexie `diggit` v1 with `items` (`id, sortDate, platform, isDemo`) and `meta` (`seq`); `Item` already has `platform: 'reddit'`, `author`, `context`, `title`, `text`, `url`, `dateKind`, `sortDate`. Any items write must bump `meta.seq` in the same transaction (see `src/db/items.ts`) so the search Worker re-indexes with no new wiring.
- `src/entrypoints/background.ts`: SW already owns offscreen lifecycle, registers listeners synchronously, exposes non-production test hooks (`diggitTestHooks`) — extend for sync triggers and SW-kill tests.
- `src/messaging/protocol.ts`: `bgMsg` (SW-only) and `searchMsg` (offscreen-only) disjoint protocols with sender-id checks — add sync/connect messages to `bgMsg`.
- UI: `header.tsx` (slot for a Platforms button), `status-line.tsx`, `state-message.tsx`, shadcn `alert`, `badge`, `button`, `switch`, `toast`, `tooltip`; `src/lib/dates.ts`/`format.ts` for relative times. Sheet, AlertDialog and Checkbox need `shadcn add`.
- `zod` is in the planned stack; check whether it is installed.

### Established Patterns
- Dexie is the source of truth; search index derived and rebuilt. Pure modules (`src/db`, `src/search`, `src/lib`) stay free of `browser.*` for Vitest in Node.
- `pnpm check` (lint + typecheck + unit) gates every plan; `pnpm e2e` runs Playwright against `.output/chrome-mv3-e2e` built with `--mode e2e`; test hooks guarded by `MODE !== 'production'`.
- shadcn-only styling, enforced by lint (no arbitrary values in app code).

### Integration Points
- Manifest in `wxt.config.ts`: add `alarms`, `optional_host_permissions` for Reddit (and e2e-only localhost host permission).
- Full page `src/entrypoints/app/App.tsx` header → Platforms sheet; `useLiveQuery` for live sync status.
- Search worker picks up new items through the existing `meta.seq` reconciliation.

</code_context>

<specifics>
## Specific Ideas

- Status copy examples above ("Log in to Reddit", "Diggit needs an update for Reddit", "Reddit asked Diggit to slow down. Retrying at 14:05") are the intended tone.
- Retention past Reddit's ~1,000 cap is a selling point; the status may say Reddit only shows the most recent ~1,000 saves and Diggit keeps everything it has seen.

</specifics>

<deferred>
## Deferred Ideas

- Importing Reddit's data-export file to extend history beyond the 1,000 cap (later).
- "Hide NSFW in overlay" setting (Phase 4/6).
- Visible "no longer on Reddit" row flag (data tracked now; UI later).
- User-configurable sync cadence (Phase 6 settings).

</deferred>
