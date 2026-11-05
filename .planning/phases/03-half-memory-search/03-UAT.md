---
status: testing
phase: 03-half-memory-search
source: [03-VERIFICATION.md]
started: 2026-11-05T20:58:53Z
updated: 2026-11-05T20:58:53Z
---

## Current Test

number: 1
name: SC5 / QUAL-05 — quality measured on a real half-memory test set
expected: |
  Either accept the user-approved deviation (all eval numbers from the 40-item synthetic demo library with Claude-authored queries; real-library hands-on check approved at 03-10 Task 3), or run pnpm eval on the user's own exported library and queries.
awaiting: user response

## Tests

### 1. SC5 / QUAL-05 — real half-memory test set
expected: Accept the synthetic-data deviation, or re-run the eval on real data
result: [pending]

### 2. CR-01 / WR-02 — edited items re-index and re-embed
expected: After a re-sync where a saved item's text changed, keyword and meaning search both find the new wording and not the old
result: [pending]

### 3. Parity at the shipped config
expected: WebGPU fp16 vs WASM q8 top-10 overlap >= 90% at floor 0.50 + margin 0.08 (measured only at floor 0.30 so far), or accept the existing 93% measurement
result: [pending]

### 4. EMB-01 — no network traffic in a production build
expected: DevTools Network on the app page and offscreen document shows only chrome-extension:// requests (plus reddit.com during sync); no model download
result: [pending]

## Summary

total: 4
passed: 0
issues: 0
pending: 4
skipped: 0
blocked: 0

## Gaps
