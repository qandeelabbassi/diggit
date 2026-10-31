---
status: testing
phase: 01-searchable-sample-library
source: [01-VERIFICATION.md]
started: 2026-11-01T00:00:00Z
updated: 2026-11-01T00:00:00Z
---

## Current Test

number: 1
name: Scroll a 10k library by hand (Load 10,000 items to test speed)
expected: |
  Newest-first list feels smooth; no jank on trackpad/wheel flings
awaiting: user response

## Tests

### 1. Scroll a 10k library by hand (Load 10,000 items to test speed)
expected: Newest-first list feels smooth; no jank on trackpad/wheel flings
result: [pending]

### 2. Open results with very long text/URLs and narrow the window to 520px
expected: Fixed 128px rows wrap/clamp cleanly, header switches theme control to a menu, nothing overflows
result: [pending]

### 3. Reduced motion, first-run, loading and no-match states, pickaxe motion
expected: Focal points and motion match sketch/UI-SPEC intent; reduced motion stops animation
result: [pending]

### 4. Theme System follows the OS appearance live (A-01)
expected: Switching macOS appearance with System selected updates the page immediately
result: [pending]

### 5. Load buttons hidden (not disabled) during seeding
expected: Acceptable UX during seeding
result: [pending]

### 6. ErrorBoundary and db.open() failure paths
expected: Error state shows instead of a blank page
result: [pending]

### 7. Code review fixes (CR-01, WR-01..04)
expected: Date labels read correctly (e.g. "1 week ago", not "1 weeks ago"); turning the Demo library off and on again shows a fresh, correct list with no stale or mismatched thumbnails; clearing the search box returns to the full newest-first list with no leftover error
result: [pending]

## Summary

total: 7
passed: 0
issues: 0
pending: 7
skipped: 0
blocked: 0

## Gaps
