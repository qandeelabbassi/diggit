---
phase: 02
review: 02-REVIEW.md
titles: json
findings:
  - id: IN-01
    severity: info
    disposition: open
    title: "`account()` and the first `getPage()` are still sent back-to-back, so the pacing gap is not applied between them"
  - id: IN-02
    severity: info
    disposition: open
    title: "Store stamps `lastSeenAt` with `Date.now()` while jobs use the injected clock"
  - id: IN-03
    severity: info
    disposition: open
    title: "Silent error swallowing in the background entrypoint"
  - id: IN-04
    severity: info
    disposition: open
    title: "\"Check for updates\" reports \"up to date\" for throttled and failed checks"
  - id: IN-05
    severity: info
    disposition: open
    title: "`commitPage` does not verify that the committing slice still owns the job"
  - id: IN-06
    severity: info
    disposition: open
    title: "`SyncStateRow.skipped` is persisted but never read, and an incremental walk overwrites the full-import count"
  - id: WR-01
    severity: warning
    disposition: fixed
    title: "`toErrorKind` classifies every `TypeError` as `network`"
  - id: WR-02
    severity: warning
    disposition: fixed
    title: "Two bookkeeping writes can still land on a disconnected row"
  - id: WR-03
    severity: warning
    disposition: fixed
    title: "No wake-up armed while a slice runs"
  - id: CR-01
    severity: critical
    disposition: fixed
    title: "Network failures and request timeouts are recorded as `unknown`"
  - id: WR-04
    severity: warning
    disposition: fixed
    title: "Disconnect can be undone by an in-flight slice"
  - id: WR-05
    severity: warning
    disposition: fixed
    title: "Lease not renewed while waiting"
  - id: WR-06
    severity: warning
    disposition: fixed
    title: "`connectPlatform` timeout, stale markers, uncaught background promises"
  - id: WR-07
    severity: warning
    disposition: fixed
    title: "Sheet \"Log in\" focus listener never removed"
open: 6
total: 14
recorded: 2026-11-01T16:56:55.095Z
---

# Phase 02: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| IN-01 | info | open | - |
| IN-02 | info | open | - |
| IN-03 | info | open | - |
| IN-04 | info | open | - |
| IN-05 | info | open | - |
| IN-06 | info | open | - |
| WR-01 | warning | fixed | 02-REVIEW-FIX.md (not in the current review) |
| WR-02 | warning | fixed | 02-REVIEW-FIX.md (not in the current review) |
| WR-03 | warning | fixed | 02-REVIEW-FIX.md (not in the current review) |
| CR-01 | critical | fixed | 02-REVIEW-FIX.iter2.md (not in the current review) |
| WR-04 | warning | fixed | 02-REVIEW-FIX.iter2.md (not in the current review) |
| WR-05 | warning | fixed | 02-REVIEW-FIX.iter2.md (not in the current review) |
| WR-06 | warning | fixed | 02-REVIEW-FIX.iter2.md (not in the current review) |
| WR-07 | warning | fixed | 02-REVIEW-FIX.iter2.md (not in the current review) |

Dispositions: `open` (recorded, not yet triaged), `fixed`, `skipped`, `deferred`.
Set `deferred` by hand and put the reason in the Source cell; both are preserved. A `|` in the reason is kept as prose and escaped on the next run.
Re-running the gate keeps every row it can. A row the current review no longer reports is kept and its Source cell flagged, so a finding does not leave this record silently. ONE exception: when a finding id is REUSED by a different finding, the earlier decision cannot keep a row — the id is taken — and it is dropped. A RECORDED decision (anything but `open`) is named on the console when that happens; a row still at `open` is replaced silently, because `open` records no decision to lose.
