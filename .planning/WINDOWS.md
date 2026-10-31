---
schema_version: 1
open_count: 1
waived_count: 0
fixed_count: 0
total_count: 1
last_updated: 2026-10-31T19:32:10.783Z
---

# Broken Windows Ledger

> Cross-phase defect register. With `workflow.windows_enforce` enabled, `/gsd-ship` blocks while `open_count > 0`.
> Waive with `gsd-tools windows waive <id> "<reason>"` (reason required).
> Mark fixed with `gsd-tools windows fixed <id>`.

| id | phase | kind | file | line | description | status | reason | recorded_at | resolved_at |
|----|-------|------|------|------|-------------|--------|--------|-------------|-------------|
| 1 | 01 | stub | src/entrypoints/app/App.tsx | 8 | Load sample library button is inert; plan 01-02 wires it to the Dexie seed | open |  | 2026-10-31T19:32:10.783Z |  |

````json
[
  {
    "id": 1,
    "kind": "stub",
    "phase": "01",
    "file": "src/entrypoints/app/App.tsx",
    "line": 8,
    "description": "Load sample library button is inert; plan 01-02 wires it to the Dexie seed",
    "status": "open",
    "reason": "",
    "recorded_at": "2026-10-31T19:32:10.783Z",
    "resolved_at": null,
    "milestone": null
  }
]
````
