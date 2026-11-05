---
phase: 03-half-memory-search
plan: 07
subsystem: ui
tags: [status-line, embeddings, offscreen, a11y, e2e, tdd]
status: complete

requires:
  - phase: 03-half-memory-search/03-03
    provides: embed Worker, FailureKind closed set, Worker-restart recovery
  - phase: 03-half-memory-search/03-05
    provides: backfill loop, planBackfill n/m, embedderId spaces
provides:
  - "embed Worker `progress` reports (state, n, m, k, backend, failure kind)"
  - "`embed.status` and `embed.retry` offscreen messages (assertOwn, retry ignored while an init runs)"
  - "useSemanticStatus, semantic-copy.ts (all UI-SPEC strings as pure functions), SemanticSegment/SemanticControl"
  - "Status line as a segment row: progress text, Getting meaning search ready…, unavailable sentence + Retry, info tooltip"
  - "`failEmbed` non-production page hook (through `search.debug`)"
affects: [03-08, 03-09, 03-10]

plan_head_before: 07a802093ee1743e9df924148a7ac2cd23aa6509
plan_head_after: 80b83dc7f3b3c02b15e9a4552db52eae87813b5f
actuals:
  tokens: 10900
  tasks: 2
  commits: 3

tech-stack:
  added: []
  patterns:
    - "Progress is derived and never stored: the embed Worker counts rows of the ACTIVE embedderId (n), items with real text (m) and items without (k)"
    - "The page polls `embed.status` (500 ms while loading/building, 5 s otherwise) only for a non-empty library, inside a small component so a progress tick re-renders the status line and never the result list"
    - "Milestone announcements adjust state during render (no effect, no ref)"

key-files:
  created:
    - src/hooks/use-semantic-status.ts
    - src/lib/semantic-copy.ts
    - src/components/semantic-status.tsx
    - tests/semantic-copy.test.ts
    - e2e/semantic-status.spec.ts
  modified:
    - src/messaging/protocol.ts
    - src/entrypoints/offscreen/main.ts
    - src/embed/embed.worker.ts
    - src/components/status-line.tsx
    - src/entrypoints/app/App.tsx
    - src/hooks/use-search.ts
    - src/lib/test-hooks.ts

key-decisions:
  - "Retry replaces the embed Worker with a fresh one before initialising (a failed session can leave ORT unusable, spike S4) and is ignored while an init or a restart is in flight"
  - "The second live region for milestones is `aria-live=polite` without `role=status`, so the existing `getByRole('status')` specs stay unambiguous"
  - "Unavailable sentence truncates with an ellipsis on the narrow breakpoint only; it cannot fit beside Retry in about 490px"
  - "failEmbed(kind) makes the model fail now (it starts a fresh init that fails); failEmbed(null) only clears the flag for the next init"

requirements-completed: [SRCH-05]

coverage:
  - id: D1
    description: "While the semantic index builds, keyword search returns results and the status line reads Semantic index n / m · on-device (backend); the header pickaxe does not loop"
    requirement: "SRCH-05"
    verification:
      - kind: e2e
        ref: "e2e/semantic-status.spec.ts#building: keyword search works while the semantic index builds, and the pickaxe stays still"
        status: pass
  - id: D2
    description: "When done the segment collapses to the count line plus an info icon named Meaning search: LEAF, on-device (…), 40 items indexed"
    requirement: "SRCH-05"
    verification:
      - kind: e2e
        ref: "e2e/semantic-status.spec.ts#ready: the segment is gone and an info button names the model"
        status: pass
  - id: D3
    description: "An injected embed failure shows the exact unavailable sentence and Retry; keyword results keep arriving; Retry failing again brings the sentence back with focus on the search field; Retry succeeding shows Getting meaning search ready… then the info icon"
    requirement: "SRCH-05"
    verification:
      - kind: e2e
        ref: "e2e/semantic-status.spec.ts#unavailable: the exact sentence and Retry show, keyword search carries on, Retry fails again then succeeds"
        status: pass
  - id: D4
    description: "WASM backend wording and the slower-indexing tooltip line; Esc on the tooltip keeps the query"
    requirement: "SRCH-05"
    verification:
      - kind: e2e
        ref: "e2e/semantic-status.spec.ts#wasm fallback: the tooltip explains the slower indexing and Esc keeps the query"
        status: pass
  - id: D5
    description: "Reduced motion starts no animation with an unavailable line or an open tooltip; the sticky block is 116px with no horizontal scroll and Retry inside the row at 1280, 640 and 520px"
    requirement: "SRCH-05"
    verification:
      - kind: e2e
        ref: "e2e/semantic-status.spec.ts#reduced motion and geometry: nothing animates and the sticky block stays 116px in every state"
        status: pass
  - id: D6
    description: "All copy: progress, unavailable (closed reason set, raw text rejected), tooltip variants and plurals, milestones without repeats, catch-up threshold 50, 1 / 1 collapses to ready"
    requirement: "SRCH-05"
    verification:
      - kind: unit
        ref: "tests/semantic-copy.test.ts"
        status: pass

duration: 95min
completed: 2026-11-05
---

# Phase 3 Plan 07: Semantic index status and unavailable/Retry Summary

The status line now shows the on-device index building (`Semantic index 340 / 1,200 · on-device (WebGPU)`), collapses to an info icon with a model tooltip when ready, and on a model failure shows the closed-set sentence with a working Retry while keyword search carries on.

## Task 1 (tracer): done

- Embed Worker posts `progress` after init start (loading), after each reconcile plan and after every persisted batch (building/ready), and on failure (unavailable + closed kind). Counts: `n` = rows of the active embedderId (so a WebGPU to WASM switch honestly restarts from the new space's count), `m` = `planBackfill.m`, `k` = items - m. Posts nothing while unavailable (no reconcile runs, so no flicker or retry loop).
- Offscreen keeps the latest report, validates it (closed state set, finite counts, unknown failure kind becomes `other`) and answers `embed.status` with `waiting = m - n`.
- `useSemanticStatus(enabled)` polls it; `enabled` is false for an empty library so first run never starts the offscreen document for this. `builtOnce` makes catch-up silent at 50 or fewer waiting items.
- `StatusLine` is the wrapper row `flex min-h-9 items-center gap-2 pt-2 pb-3` holding the throttled `p role=status` (count segment `min-w-0 truncate`, then ` · ` and the segment `shrink-0 whitespace-nowrap tabular-nums`, progress digits `aria-hidden`), the control sibling and an sr-only polite region. The semantic segment is hidden while the keyword index builds and outside the list and no-match views.
- The hook lives in a small `SemanticStatusLine` component in App.tsx, so progress ticks re-render only the status line. Semantic state never reaches `Header busy`.

## Task 2 (tdd): done

- RED (commit 218b415): `tests/semantic-copy.test.ts` written first; 8 of 19 failed, each with `TypeError: <fn> is not a function` for `unavailableText`, `milestone` and (WASM line) `tooltipLines` behaviour, i.e. the planned behaviours on the target tests, not setup or syntax faults. The passing 11 covered what Task 1 had already shipped (segment text, info label, derive view, percent). I did not run `gsd_run check tdd-red-evidence` (it needs the TAP reporter capture of that one run); the semantic assessment is the manual one above.
- GREEN (commit 80b83dc): `unavailableText` (closed set, `Object.hasOwn` guard so a raw string falls back to `other`), `milestone(prev, next)`, the WASM tooltip line second, Retry, `failEmbed`.
- `embed.retry`: replaces the Worker, resets the status to loading, initialises on the preferred backend (WebGPU first, WASM fallback); `accepted: false` while an init or restart is running.
- Retry UX: focus moves to the search field on click, the button is disabled until the reply, then the state flips to loading and it is removed; failing again returns the sentence and Retry with no toast and no loop.
- Tooltip: `motion-reduce:animate-none` passed from the app side (never editing `components/ui`); verified by an immediate `document.getAnimations()` count of 0 with the tooltip open under `reducedMotion: 'reduce'`. Esc on the trigger stops propagation while the tooltip is open.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Milestone region without `role="status"`**
- **Found during:** Task 1, existing `sink.spec.ts` (`getByTestId('p2-importing').getByRole('status')` became a strict-mode violation with two status regions).
- **Fix:** the sr-only region is `aria-live="polite" aria-atomic="true"` with no role; it is still a polite live region, and the existing specs stay valid unchanged.
- **Commit:** 0dbfc1f.

**2. [Rule 1 - Bug] 85-character unavailable sentence cannot fit the narrow row**
- **Found during:** Task 2 layout (UI-SPEC says it never truncates and the count segment hides; the sentence plus Retry alone is about 590px against a 488px row at the 520px viewport).
- **Fix:** the sentence is `shrink-0` at normal widths and `min-w-0 truncate` only under the narrow breakpoint, so Retry and the row stay inside the box (geometry asserted at 1280, 640 and 520). The full text remains in the DOM for assistive technology. Product call for the designer: shorten the narrow copy, or allow the row to grow, if the cut `Keyword search still works.` matters.
- **Commit:** 80b83dc.

**3. [Plan extension] `failEmbed(kind)` starts an init that fails**
- The plan says "the next init fails with that kind". With the document opened without the model, nothing would ever init, so a non-null kind also starts a fresh failing init (through the same path as Retry). `failEmbed(null)` only clears the flag.

**4. [Plan extension] Files outside `files_modified`**
- `src/hooks/use-search.ts` (exports `ensureOffscreen`, the existing ensure-once pattern) and nothing else beyond the list; `src/lib/test-hooks.ts` additionally imports the protocol and `bgMsg`.

### Not done / left as is

- `ledger` for the commit count could not be written under the shared `.git` from this worktree; `plan_head_before` is the dispatch base 07a8020 and `commits: 3` is `git rev-list --count 07a8020..HEAD` (task commits only).
- Kitchen-sink additions listed in the UI-SPEC Enforcement section (StatusLine in each semantic state, tooltip baselines, 520px screenshots) are not part of this plan's tasks or files and were not added; the geometry, reduced-motion and wording assertions run against the real app instead.
- The 50k-item long-task backstop and axe pass on the new controls were not run.

## Auth gates

None.

## Verification

- `pnpm check`: lint, typecheck and 496 tests (35 files) pass.
- `pnpm build:e2e && pnpm exec playwright test e2e/semantic-status.spec.ts`: 5 passed, 0 skipped.
- Full Playwright suite on the final e2e build: 83 passed, 1 skipped (the pre-existing `chrome.runtime.reload` skip), 0 failed (sink screenshot baselines unchanged).
- `pnpm build && pnpm verify:build`: all asserts pass; no test hooks or debug messages in the production scripts (`failEmbed`, `failWith` are under `MODE !== 'production'`).
- Acceptance greps: `SEMANTIC_PROGRESS_MIN = 50` present; `embed.status` in `protocol.ts`; no `asChild` in `semantic-status.tsx`; `Retry meaning search` in `semantic-status.tsx`; `Keyword search still works.` in `semantic-copy.ts` (via `unavailableText`); `failEmbed` in `test-hooks.ts` inside the `if (enabled)` block.

## Known Stubs

None.

## Threat Flags

None new. T-03-18 mitigated (`assertOwn` on `embed.status` and `embed.retry`, registered synchronously; retry returns `accepted: false` while an init or restart runs). T-03-19 mitigated (only the closed `FailureKind` crosses to the page; the offscreen normalises unknown kinds to `other`; `unavailableText` rejects values outside the set; tested). T-03-21 mitigated (`failEmbed` hook, the `search.debug` `failEmbed` branch and the Worker's `failWith` exist only when `MODE !== 'production'`; `verify:build` passes). T-03-SC: no package installed.

## Self-Check: PASSED

- Created files exist: `src/hooks/use-semantic-status.ts`, `src/lib/semantic-copy.ts`, `src/components/semantic-status.tsx`, `tests/semantic-copy.test.ts`, `e2e/semantic-status.spec.ts`.
- Commits 0dbfc1f, 218b415, 80b83dc are ancestors of HEAD.
