---
phase: 04-youtube-x-and-linkedin
plan: 12
subsystem: testing
tags: [playwright, vitest, isolation, kitchen-sink, axe, screenshots, sync-04, sync-08]

requires:
  - phase: 04-youtube-x-and-linkedin
    provides: "04-01 per-platform isolation and 3-strike pause; 04-02..04-11 X, YouTube and LinkedIn connectors, rows, dialogs, 04-11 walk notes and window notes"
provides:
  - "e2e/isolation.spec.ts: ROADMAP SC4 proven end to end (X logged out, Reddit and YouTube keep syncing, three strikes pause only X, Try again for X resumes) plus the three-platforms-importing-at-once backstop"
  - "tests/platform-invariant.test.ts: SYNC-08 invariant over PLATFORMS (factory, copy, paths, optional host, capture tier, LinkedIn consent)"
  - "Kitchen sink Phase 4 view (?view=phase4) with every X, YouTube and LinkedIn state, the five-statement notice, X and LinkedIn disconnect dialogs, result rows and importing wording; light and dark baselines at 1280 and 520px, axe, type scale, containment and reduced-motion cases"
  - "Fake YouTube server addNewOnTop(n) for specs that save a new Watch Later video"
affects: [phase-04 verification, 04-11e combined live check]

key-files:
  created:
    - e2e/isolation.spec.ts
    - tests/platform-invariant.test.ts
    - .planning/phases/04-youtube-x-and-linkedin/deferred-items.md
  modified:
    - e2e/fake-youtube-server.ts
    - e2e/sink.spec.ts
    - src/entrypoints/kitchen-sink/KitchenSink.tsx
    - src/components/linkedin-consent-dialog.tsx

key-decisions:
  - "Phase 4 sink states are a second view of the kitchen sink (?view=phase4), not more groups on the one page: the existing full-page baselines are already 15,362 and 15,715px tall and a screenshot cannot hold more than 16,384px"
  - "Window note and import minutes in the sink come from PLATFORM_COPY (the real PlatformRow), and the specs pin only their shape, so flipping CAPTURE_WINDOW_MINIMIZABLE, IMPORT_MINUTES_PER_100 or X_PAGING after 04-11e's live check needs a baseline refresh and no code change"

requirements-completed: [SYNC-04, SYNC-08]
status: complete
actuals:
  tokens: 18000
  tasks: 3
  commits: 3
plan_head_before: 700a448e42185e371aba88873a5cc95154c69f39
plan_head_after: 866ecb710ef1bdae5e3c72ec66e8fe97eebbd149
completed: 2026-11-19
---

# Phase 4 Plan 12: Cross-platform isolation, platform invariant and Phase 4 kitchen sink Summary

**ROADMAP SC4 and SC5 are now proven mechanically: X logged out leaves Reddit and YouTube syncing and searchable, three strikes pause only X and Try again for X resumes it; a platform missing any part fails the suite; Reddit is untouched; and the kitchen sink shows every Phase 4 state with baselines, axe, 520px and reduced-motion checks.**

The live UAT on the user's own accounts is **pending: combined with the 04-11e Task 3 live check** (the user chose one combined check at the end). This plan builds on the current switch values and changes none of them: `X_PAGING='scroll-last'`, `EXPECT_X_PAGING=true`, `CAPTURE_WINDOW_MINIMIZABLE={x:false,linkedin:false}`, `IMPORT_MINUTES_PER_100={x:1,linkedin:2}`.

## Performance

- **Tasks:** 3 of 3 automated parts complete; Task 3's human check pending
- **Files:** 7 touched (3 created, 4 modified) plus 62 sink baseline PNGs (20 added, 42 refreshed)

## Accomplishments

- **Isolation e2e (Task 1, tracer).** Three fake servers (Reddit, YouTube, X; distinct cookie names because cookies ignore ports). All three connect from the sheet and finish their first import. X's own cookie is removed; each of three alarm ticks (age every last sync, fire `diggit-resume`) saves one new item on fake Reddit and one new Watch Later video, and each tick asserts: new items become searchable, X's failure count rises by exactly one, earlier X items still found, Reddit and YouTube rows stay Synced. After the first failure the X row shows `Log in to X`; after the third it shows `Paused after repeated errors` with the button `Try again for X` (located by role and accessible name); a fourth tick makes no request of any kind to fake X; after the cookie is restored, Try again resumes X to Synced and clears the failure count and error. `assertReadOnly` runs on all three fakes (T-04-22), with the Reddit list snapshot refreshed whenever the spec itself saves an item.
- **Four-at-once backstop.** With the demo library off and the e2e pacing override at 5 s, Reddit, YouTube and X connect back to back; the status line shows ` · Still importing from Reddit, X, and YouTube` (Intl list format), the Platforms sheet opens and closes twice while all three run, the search field takes typing, and all three finish (250, 60 and more than 0 items).
- **Platform invariant (Task 2).** Iterates `PLATFORMS`: every available platform has a connector factory, a `PLATFORM_COPY` entry, a non-empty path allow-list and its `permissionOrigin` in `wxt.config.ts`'s `optional_host_permissions` (read as text, per the 04-01 assumption-delta decision); every manifest host has a platform; a capture platform is manual-only or answers `first-response` on an automatic run (`chooseCaptureMode`); LinkedIn has `requiresConsent` true and `autoSync` false. Verified to fail when the X host, LinkedIn's paths, LinkedIn's factory or LinkedIn's copy is removed, then restored.
- **Kitchen sink Phase 4 view (Task 3).** 25 platform-row states (X, YouTube, LinkedIn: Not connected / Off, declined, syncing with and without the window note, synced notes, stalled walk, window closed with and without items, 5,000 cap, paused, auth_required, platform_blocked with and without a retry time, YouTube Lists line and partial), the four-platform sheet, header attention (one name, several, narrow), the five-statement notice (open and waiting), the disconnect dialog for X and LinkedIn (unticked, ticked, nothing to delete, syncing), X / YouTube / LinkedIn result rows, and the one- and two-platform importing wording from `importingCopy`.

## Task Commits

1. **Task 1 (tracer): isolation e2e and the fake YouTube `addNewOnTop`** - `e288931`
2. **Task 2: platform invariant** - `0475003`
3. **Task 3: kitchen sink Phase 4 view, sink spec, baselines, notice alignment fix** - `866ecb7`

## Gate Results

| Check | Result |
|-------|--------|
| `pnpm lint`, `pnpm typecheck` | clean |
| `pnpm test` (vitest) | 54 files passed, 1 skipped; 992 tests passed, 1 skipped. `tests/lint-rule.test.ts` timed out once at 5 s under load in the later `pnpm check`; re-run alone: 23 passed (known flake) |
| `tests/platform-invariant.test.ts` + `tests/no-write-requests.test.ts` | 32 passed |
| `DIGGIT_PHASE_BASE=1da275e pnpm exec vitest run tests/reddit-untouched.test.ts` | 1 passed (not skipped) |
| `pnpm verify:build` (build + assert-build) | passed, 130.3 MB of 150 MB budget |
| `pnpm build:e2e` | passed |
| Full Playwright e2e (`pnpm e2e`) | **152 passed, 5 skipped, 1 failed** (see Deferred Issues: `semantic.spec.ts` swap case, pre-existing and unrelated; fails the same way run alone) |
| `e2e/sink.spec.ts` | 22 of 22 passed in the full run; e2e/isolation.spec.ts 2 of 2 (also 4 of 4 with `--repeat-each=2`) |

**Reddit gate base SHA used: `1da275e536b6c1c23ede9484f99ee7bcb834ca1c`** (`docs(04): record session before execution`, the parent of the first Phase 4 commit `eb26616`, found with `git log --reverse --format='%H %s' | grep -m1 -E '\(04-'`). The plan text names `2d16c62`; that SHA was not used. `git diff --name-only` against the base over `src/connectors/reddit` and Reddit's three connector test files prints nothing.

## Open Issues from 04-SPIKE.md (carried forward unchanged; none was resolved by this plan)

1. YouTube: continuation (A3) unconfirmed on a real long list; `YOUTUBE_CONTINUATION` stays `'post'`.
2. X: end-of-list signal not yet observed live.
3. X: paging past the first 20 bookmarks by scrolling the last post into view is unconfirmed on the real page (run 2).
4. LinkedIn: URN date unconfirmed against a post's shown date (A5).
5. LinkedIn: end-marker and empty-state selectors unconfirmed; the end is read as the button staying gone for 5 s.
6. LinkedIn: the real "Show more results" markup and batch pacing are unconfirmed (run 2).
7. X, LinkedIn and YouTube: account names pending run 2.
8. All platforms: no live fixtures committed (dropped by user decision 2026-11-15; paging is covered by fakes).

Also still unverified assumptions A3 to A12 as listed in 04-SPIKE.md (A8, the logged-out landing for X, is covered by the fake only; this plan's isolation spec is also fake-based).

## UI Considerations: backstop rows (04-UI-SPEC)

| Row | Evidence or status |
|-----|--------------------|
| narrow: sheet and dialogs under 560px | **Evidence found.** `sink: * phase 4 view at a 520px viewport` (header icon-only with the status still in the document and announced, long rows stay inside their card, no horizontal scroll, the four-platform sheet's rows wrap inside it, baselines `sink-phase4-narrow-*`, `sheet-phase4-narrow-*`) and `sink: * phase 4 dialogs` at 1280, 640 and 520 (notice, X and LinkedIn disconnect dialogs inside the viewport and their own box, footer buttons contained, baselines `linkedin-notice-*`, `disconnect-x-ticked-*`, `disconnect-linkedin-ticked-*`). Every image was viewed. Found and fixed one defect: at 520px the five notice statements were centred with their bullets parted from the text (the dialog header centres below `sm`); `text-left` on the list fixes it. |
| motion: reduced motion | **Evidence found.** `sink: * phase 4 reduced motion`: `document.getAnimations()` is 0 with an X row syncing (its looping pickaxe on screen), with the notice open and with the notice waiting; axe clean in each. The 520px and dialog cases also check 0 animations. |
| long-text: four rows with full fine print | **Evidence found.** `sink-phase4-light/dark` (1280) and `sink-phase4-narrow-light/dark` (520) show X Not connected, LinkedIn Off and YouTube partial with its Lists line in their longest states with no clipping; the 520px case asserts each stays inside the viewport and does not scroll sideways. |
| populated: four platforms importing at once | **Evidence found for three, by design not four.** `e2e/isolation.spec.ts` (second case): Reddit, YouTube and X import together; the status names all three (`Reddit, X, and YouTube`), the sheet opens and closes while they run, the search field takes typing, and all three finish. LinkedIn cannot import at the same time as X: both are capture platforms sharing one process-wide capture lock (covered by `tests/capture-lock-runtime.test.ts`), so four at once does not occur. Frame-rate jank of the list under a live import was not measured: **human_needed** (watch the list scroll while an import runs during the live check). |
| error: X, YouTube, LinkedIn result rows | **Evidence found.** The sink asserts no `undefined` or `null` text, 128px height, badge and date inside the row, no `<img>` for real items, X with no title shows one text line, and the long-author rows ellipsise; `e2e/real-rows.spec.ts` (existing, passing) seeds rows with missing optional fields; malformed items fail zod at the connector boundary and are never stored (connector tests). |

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Phase 4 sink states in a second view instead of the one page**
- **Found during:** Task 3 sizing
- **Issue:** the existing full-page baselines are 15,362px (1280) and 15,715px (520) tall; the Phase 4 states add about 8,200px, past the 16,384px a screenshot holds.
- **Fix:** `KitchenSink` renders the Phase 4 view for `?view=phase4` and the existing page otherwise. `grep -c LinkedInConsentDialog` on the file is 2.
- **Files modified:** `src/entrypoints/kitchen-sink/KitchenSink.tsx`, `e2e/sink.spec.ts` (`openSink` takes a view)
- **Commit:** `866ecb7`

**2. [Rule 1 - Bug] LinkedIn notice list centred below 640px**
- **Found during:** Task 3, viewing the 520px baseline
- **Issue:** bullets sat at the left edge, the statements were centred.
- **Fix:** `text-left` on the list in `src/components/linkedin-consent-dialog.tsx`.
- **Commit:** `866ecb7`

**3. [Rule 3 - Blocking] Fake YouTube could not save a new video**
- **Found during:** Task 1 (the plan asks for new YouTube items searchable after each tick)
- **Fix:** `addNewOnTop(n)` in `e2e/fake-youtube-server.ts` clones a fixture video with a unique title and id on top of Watch Later.
- **Commit:** `e288931`

**4. [Rule 1 - Bug in the plan's wording] X automatic runs make no Bookmarks request while logged out**
- The plan expects the fourth tick to make no Bookmarks request; a logged-out X is redirected to its login before any Bookmarks request, so the spec counts all requests to fake X (rises on ticks 1 to 3, flat on the fourth) and also asserts the Bookmarks count is unchanged.

**5. Pre-existing Phase 3 element baselines refreshed.** Four sink cases (`meaning search states...` and `meaning search rows, status lines and tooltips...`, both themes) already failed at the phase base: 1px height rounding of element screenshots after earlier Phase 4 copy shifted the page's sub-pixel positions. 42 images were refreshed; compared with HEAD, every one is pixel-identical top-aligned (tooltips differ by 316 to 326 sub-pixel edge pixels). No content changed.

**6. Importing text for two platforms uses a stand-in field.** The real `SearchField` has a fixed element id, so the sink renders the real field once (one platform) and a shadcn `Input` with the real placeholder from `importingCopy` for the two-platform case, avoiding a duplicate id. Also, the importing placeholder only shows while the library is empty, which Reddit's first page ends at once; the four-at-once case therefore asserts the status-line suffix, which the spec in the plan also names.

**Total deviations:** 6 (2 Rule 3 blocking, 2 Rule 1, 2 test-design adjustments). **Impact:** none on scope; all additive to tests, one one-class UI fix.

## Deferred Issues

Logged in `.planning/phases/04-youtube-x-and-linkedin/deferred-items.md`:

1. `e2e/semantic.spec.ts` "swap: the merged list replaces the keyword list silently and the selection follows its item" fails (query `pricing agencies` finds no keyword rows on the sample library at line 294), alone and in the full run. A Phase 3 search interaction; no 04-12 file takes part in search. This is the one failing case of the full e2e suite.
2. The hovered default `Button` (`bg-primary/80`) measures 4.25:1 in light mode (under 4.5:1); a Phase 1 shared-token matter that also affects the Reddit disconnect dialog. The sink's dialog axe passes park the pointer in a corner.

## Known Stubs

None.

## Threat Flags

None. The plan adds no endpoint, auth path or schema; the fake servers stay on 127.0.0.1 and `assertReadOnly` runs on all three in the isolation spec (T-04-22). No package was added (T-04-SC-12).

## Live UAT: pending (combined with the 04-11e Task 3 live check)

Not performed by the executor. Plan Task 3 steps, for the user's combined checklist, with the production build loaded unpacked:

1. Connect YouTube and X (and LinkedIn only if you choose to accept the notice).
2. Confirm their items are searchable alongside Reddit.
3. Log out of X and confirm only X is affected (its row asks to log in; Reddit and YouTube rows and search keep working; after three automatic failures only X reads `Paused after repeated errors` with Try again).
4. Confirm each saved list (X bookmarks, YouTube Watch Later and Liked, LinkedIn saved posts, Reddit saves) is identical before and after.
5. While a first import runs, watch the list scroll for jank (the human_needed part of the four-at-once row).

## Self-Check: PASSED

- Created files exist: `e2e/isolation.spec.ts`, `tests/platform-invariant.test.ts`, `04-12-SUMMARY.md`, `deferred-items.md`.
- Commits exist in the worktree branch: `e288931`, `0475003`, `866ecb7`.
- `grep -c LinkedInConsentDialog src/entrypoints/kitchen-sink/KitchenSink.tsx` is 2; `e2e/sink.spec.ts` contains `getAnimations` in the case that opens the consent dialog and a 520px case over the new states.
