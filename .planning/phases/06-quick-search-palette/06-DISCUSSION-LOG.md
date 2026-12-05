# Phase 6: Quick Search Palette - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-06
**Phase:** 6-Quick Search Palette
**Areas discussed:** Palette look & results, Shortcut & where it shows

Areas presented but not selected: Toolbar button & fallback, Hostile-page behaviour. The user added: "Building ahead of Phase 5; follow existing Diggit patterns."

---

## Palette look & results

**Row look**

| Option | Description | Selected |
|--------|-------------|----------|
| Compact 2-line | Badge, title, date + one-line highlighted snippet, ~56px, 8+ visible | ✓ |
| Full 128px rows | Reuse full-page ResultRow; only 3-4 fit | |
| Single line | Platform, title, date; no snippet | |

**Before typing**

| Option | Description | Selected |
|--------|-------------|----------|
| Recent saves | Newest ~8 items, arrow keys work immediately | ✓ |
| Just the search box | Empty palette with a hint line | |
| You decide | | |

**How many results**

| Option | Description | Selected |
|--------|-------------|----------|
| Scrollable + full view link | ~8 visible, scroll top 50, "Open all N results in Diggit" | ✓ |
| Fixed top 10 | No scrolling, "Open in Diggit" link | |
| Everything, scrollable | Virtualized full list in the palette | |

**Position**

| Option | Description | Selected |
|--------|-------------|----------|
| Top-third, light scrim | 640px, ~20% from top, sheet/dialog scrim, backdrop click closes | ✓ |
| Centred, no scrim | Floating with shadow only | |
| You decide | | |

---

## Shortcut & where it shows

**Default shortcut**

| Option | Description | Selected |
|--------|-------------|----------|
| Ctrl/⌘+Shift+K | Close to ⌘K, unused by Chrome | ✓ |
| Alt/⌥+Shift+D | D for Diggit; awkward reach on Mac | |
| Ctrl/⌘+Shift+Space | Spotlight feel; often taken by OS/IME | |

**Where QS-05 lives before Phase 5**

| Option | Description | Selected |
|--------|-------------|----------|
| Full-page hint + palette footer | Kbd hint by search field with popover "Change shortcut", same link in palette footer; reusable in Phase 5 | ✓ |
| Full page only | Hint and link beside the search field only | |
| Platforms sheet section | Shortcut section at the bottom of the sheet | |

**Unassigned shortcut**

| Option | Description | Selected |
|--------|-------------|----------|
| Quiet 'Set a shortcut' prompt | "No shortcut set · Set one" in place of the hint | ✓ |
| Status-line notice | One-time line in the status area | |
| You decide | | |

**Second press while open**

| Option | Description | Selected |
|--------|-------------|----------|
| Toggle closed | Closes, focus returns to the page | ✓ |
| Refocus search | Stays open, focus back to search box | |
| You decide | | |

---

## Claude's Discretion

- Toolbar button & popup fallback (keep toolbar → full page; set popup only for the fallback call; verify in research)
- Hostile-page behaviour (no host-page mutation beyond the iframe host; focus return; fullscreen handling decided by research)
- ⌘/Ctrl+Enter keeps the palette open; Enter closes it
- cmdk vs Base UI combobox; message names; iframe host structure

## Deferred Ideas

- Result keyboard actions (v2 QS-06)
- Filters/sort in the palette (full view only, Phase 5)
