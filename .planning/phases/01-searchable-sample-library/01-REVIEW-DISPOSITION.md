---
phase: 01
review: 01-REVIEW.md
titles: json
findings:
  - id: CR-01
    severity: critical
    disposition: fixed
    title: "A single failed `reconcile()` permanently wedges search and surfaces no error"
  - id: WR-01
    severity: warning
    disposition: fixed
    title: "Index reconciliation compares ids only, so changed content under an existing id is never re-indexed"
  - id: WR-02
    severity: warning
    disposition: fixed
    title: "`useSearch` never clears its `failed` flag or stale response when the query is emptied"
  - id: WR-03
    severity: warning
    disposition: fixed
    title: "Per-row component state leaks between items because virtual rows are keyed by index"
  - id: WR-04
    severity: warning
    disposition: fixed
    title: "Relative dates render \"1 weeks ago\", and rounding mislabels recent items"
  - id: IN-01
    severity: info
    disposition: open
    title: "Enter and `aria-activedescendant` can target a row that is not in the DOM"
  - id: IN-02
    severity: info
    disposition: open
    title: "`useRows` discards its whole cache on every new `ids` array"
  - id: IN-03
    severity: info
    disposition: open
    title: "The error view's copy is wrong for search failures and hides the browsable library"
  - id: IN-04
    severity: info
    disposition: open
    title: "Minor robustness gaps in the service worker"
  - id: IN-05
    severity: info
    disposition: open
    title: "UTF-16 slicing can produce lone surrogates in `snippet` and `echoQuery`"
  - id: IN-06
    severity: info
    disposition: open
    title: "Relative dates freeze at mount, and one e2e spec uses a fixed sleep"
open: 6
total: 11
recorded: 2026-10-31T22:15:44.069Z
---

# Phase 01: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| CR-01 | critical | fixed | 01-REVIEW-FIX.md |
| WR-01 | warning | fixed | 01-REVIEW-FIX.md |
| WR-02 | warning | fixed | 01-REVIEW-FIX.md |
| WR-03 | warning | fixed | 01-REVIEW-FIX.md |
| WR-04 | warning | fixed | 01-REVIEW-FIX.md |
| IN-01 | info | open | - |
| IN-02 | info | open | - |
| IN-03 | info | open | - |
| IN-04 | info | open | - |
| IN-05 | info | open | - |
| IN-06 | info | open | - |

Dispositions: `open` (recorded, not yet triaged), `fixed`, `skipped`, `deferred`.
Set `deferred` by hand and put the reason in the Source cell; both are preserved. A `|` in the reason is kept as prose and escaped on the next run.
Re-running the gate keeps every row it can. A row the current review no longer reports is kept and its Source cell flagged, so a finding does not leave this record silently. ONE exception: when a finding id is REUSED by a different finding, the earlier decision cannot keep a row — the id is taken — and it is dropped. A RECORDED decision (anything but `open`) is named on the console when that happens; a row still at `open` is replaced silently, because `open` records no decision to lose.
