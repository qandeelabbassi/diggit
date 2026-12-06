---
phase: 06
review: 06-REVIEW.md
titles: json
findings:
  - id: WR-01
    severity: warning
    disposition: open
    title: "The `closed` latch is never reset, so a failed `palette.close` leaves the overlay stuck"
  - id: WR-02
    severity: warning
    disposition: open
    title: "The host script picks the last `dialog:modal` in DOM order, which is not the top-most modal"
  - id: WR-03
    severity: warning
    disposition: open
    title: "`concurrency` in the snapshot workflow lets any label event cancel a running snapshot job"
  - id: WR-04
    severity: warning
    disposition: open
    title: "Shift- and Alt-click and the context menu fall through to the native anchor, bypassing the validated open path"
  - id: WR-05
    severity: warning
    disposition: open
    title: "A failed foreground open silently closes the palette, and a saved http URL silently opens the library page"
  - id: IN-01
    severity: info
    disposition: open
    title: "`palette.openApp` takes an unbounded query, and `encodeURIComponent` throws on a lone surrogate"
  - id: IN-02
    severity: info
    disposition: open
    title: "The throttle logic is duplicated"
  - id: IN-03
    severity: info
    disposition: open
    title: "The `open` parameter shadows the `open` function"
  - id: IN-04
    severity: info
    disposition: open
    title: "The host script re-focuses `previous` on every close and keeps stale state"
  - id: IN-05
    severity: info
    disposition: open
    title: "ARIA references can point at missing elements"
  - id: IN-06
    severity: info
    disposition: open
    title: "Strict perf assertions can flake on slow CI"
  - id: IN-07
    severity: info
    disposition: open
    title: "The hostile focus-trap case is neither mitigated nor asserted"
  - id: IN-08
    severity: info
    disposition: open
    title: "`WORD_MODIFIERS` and `MAC_MODIFIERS` are plain objects used as maps"
  - id: IN-09
    severity: info
    disposition: open
    title: "The dynamic-URL rationale is overstated"
open: 14
total: 14
recorded: 2026-12-06T14:50:26.247Z
---

# Phase 06: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| WR-01 | warning | open | - |
| WR-02 | warning | open | - |
| WR-03 | warning | open | - |
| WR-04 | warning | open | - |
| WR-05 | warning | open | - |
| IN-01 | info | open | - |
| IN-02 | info | open | - |
| IN-03 | info | open | - |
| IN-04 | info | open | - |
| IN-05 | info | open | - |
| IN-06 | info | open | - |
| IN-07 | info | open | - |
| IN-08 | info | open | - |
| IN-09 | info | open | - |

Dispositions: `open` (recorded, not yet triaged), `fixed`, `skipped`, `deferred`.
Set `deferred` by hand and put the reason in the Source cell; both are preserved. A `|` in the reason is kept as prose and escaped on the next run.
Re-running the gate keeps every row it can. A row the current review no longer reports is kept and its Source cell flagged, so a finding does not leave this record silently. ONE exception: when a finding id is REUSED by a different finding, the earlier decision cannot keep a row — the id is taken — and it is dropped. A RECORDED decision (anything but `open`) is named on the console when that happens; a row still at `open` is replaced silently, because `open` records no decision to lose.
