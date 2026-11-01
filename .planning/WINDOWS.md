---
schema_version: 1
open_count: 1
waived_count: 0
fixed_count: 1
total_count: 2
last_updated: 2026-11-01T16:23:27.401Z
---

# Broken Windows Ledger

> Cross-phase defect register. With `workflow.windows_enforce` enabled, `/gsd-ship` blocks while `open_count > 0`.
> Waive with `gsd-tools windows waive <id> "<reason>"` (reason required).
> Mark fixed with `gsd-tools windows fixed <id>`.

| id | phase | kind | file | line | description | status | reason | recorded_at | resolved_at |
|----|-------|------|------|------|-------------|--------|--------|-------------|-------------|
| 1 | 01 | stub | src/entrypoints/app/App.tsx | 8 | Load sample library button is inert; plan 01-02 wires it to the Dexie seed | fixed |  | 2026-10-31T19:32:10.783Z | 2026-10-31T19:37:43.503Z |
| 2 | 02 | unrun-verify | .planning/phases/02-reddit-sync-end-to-end/02-13-PLAN.md |  | 02-13 live Reddit read-only UAT (real account, Chrome permission prompt) not run by automation; harvested at end of phase | open |  | 2026-11-01T16:23:27.401Z |  |

````json
[
  {
    "id": 1,
    "kind": "stub",
    "phase": "01",
    "file": "src/entrypoints/app/App.tsx",
    "line": 8,
    "description": "Load sample library button is inert; plan 01-02 wires it to the Dexie seed",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-10-31T19:32:10.783Z",
    "resolved_at": "2026-10-31T19:37:43.503Z",
    "milestone": null
  },
  {
    "id": 2,
    "kind": "unrun-verify",
    "phase": "02",
    "file": ".planning/phases/02-reddit-sync-end-to-end/02-13-PLAN.md",
    "line": null,
    "description": "02-13 live Reddit read-only UAT (real account, Chrome permission prompt) not run by automation; harvested at end of phase",
    "status": "open",
    "reason": "",
    "recorded_at": "2026-11-01T16:23:27.401Z",
    "resolved_at": null,
    "milestone": null
  }
]
````
