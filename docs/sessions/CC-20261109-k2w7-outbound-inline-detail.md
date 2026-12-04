# CC-20261109-k2w7 - the opened message expands in place

**Date:** 2026-12-04
**Branch:** `workstream/maya-render-on`
**Surface:** the Outbound approvals tab of the agent workspace

## What Ali asked for

> "when clicking open it should open right below it - I dont want to have to scroll down to find
> it and when a message is approved, it should collapse. Only one open at a time"

Three asks, and only the first was a real defect. Worth separating them, because two of the three
were already true and saying otherwise would have claimed credit for work nobody did:

| Ask | State before this change |
|---|---|
| Open it right below the row | **Broken.** The detail rendered after the whole queue table, so opening row eight scrolled row eight off the screen. |
| Collapse when approved | **Already true.** `decide()` called `setOpen(null)` on success. It was hard to see, because the panel he was collapsing was a table's height away from the row he clicked. |
| Only one open at a time | **Already true,** structurally: `open` is one detail, not a set. |

So the work is the first one. Fixing it is also what makes the other two visible, which is
probably why all three arrived in one sentence.

## What changed

| File | Change |
|---|---|
| `OutboundDecisionPanel.tsx` | **New, 181 lines.** The detail markup, lifted out of the tab verbatim. |
| `AgentOutboundTab.tsx` | 406 to 339 lines. Renders the panel in an expanded `<tr>` under the clicked row. Open is now a toggle. |
| `OutboundHistoryPanel.tsx` | Takes `openId` and `renderOpen`, so a decided message expands under its own history row too. |
| `OutboundUpcomingPanel.tsx` | Formatter lifted out, nothing else. |
| `outboundTime.ts` | **New, 21 lines.** One Central-time formatter for all four surfaces. |

Two things done because the code had to be touched anyway rather than as separate tidy-ups:

- **The split the last PR flagged as next.** The tab was 406 lines with two jobs in it; it is now
  339 with one, and every file on this surface is under the 300-line soft target except the tab,
  whose remainder is mostly its own docblock.
- **Four copies of the same four-line Central-time formatter** became one. CLAUDE.md puts the
  extract threshold at three, and this was the fourth. Moved mechanically by a script that
  asserts exactly one occurrence before removing it, so the bodies could not drift during the
  move.

`openId` being owned by the tab rather than by each panel is what makes "only one open at a time"
hold **across** the two tables and not merely within each one: opening a history row closes a
queue row.

## Verification

| Gate | Result |
|---|---|
| `AgentOutboundTab.test.tsx` | **22 passed, 1 suite passed.** 6 of those are new. |
| Mutation check on the new tests | **3 of the 6 fail** when the old layout is planted back. |
| Frontend `tsc --noEmit`, TypeScript 5.9.3 | **Zero errors in `agentDetailV2`.** One pre-existing error elsewhere, `@twilio/voice-sdk`, a dependency not installed in this worktree. |
| Control error planted in the new file | **Reported,** `OutboundDecisionPanel.tsx(183,7) TS2322`, then removed. |
| `frontendTypographyLint` | **28 passed.** Zero em or en dashes in all six touched files, counted with a positive control. |
| Dark-launch flag guard | No flag-name text in any new file. |

### The mutation check, because a green suite is not evidence

The assertion that matters is **where** the panel is, not that it exists. The old layout satisfied
every "the message is on the screen" assertion already in this file, so a test that only looked
for the body would have passed against the bug being fixed.

Planting the old behaviour back (the expanded row keyed on the last queue row instead of the
clicked one) failed exactly the three tests that are about position:

- `renders in the row immediately below the one that was clicked`
- `toggles, so the control that opened a row also closes it`
- `expands under its own history row when the message is a decided one`

The third failing was an unplanned cross-check: under the mutant the queue table drew the panel
even when a history row was opened, and the "not in the queue table" assertion caught it.

### One existing test re-pinned, not loosened

"Offers exactly one control per row, and it is Open" counted buttons in the queue `tbody`. The
panel now lives inside that `tbody`, so the raw count reads 5 while a message is open and would
have proved nothing. The property it defends is unchanged: a **data** row never carries a
decision. There is now a `queueDataRows()` helper that excludes the expanded row, and the
assertion runs while a message is open, which is the state the old test never covered.

### A correction to this session's earlier record

The previous entry says "the frontend is not checkable in this worktree at all." **That was
wrong,** and it is the reason CI caught two frontend type errors last cycle that a local run
would have found in four minutes. `C:/dev/wt-orient-tue` has a **real** `node_modules` at the
root, not a junction, carrying `react-scripts`, `react` and `@types/react`; and
`backend/node_modules/typescript` is **5.9.3**, the version `frontend/package.json` asks for. Both
frontend gates run here:

```bash
cd frontend && CI=true ../node_modules/.bin/react-scripts test --watchAll=false
cd frontend && NODE_OPTIONS=--max-old-space-size=8192 node ../backend/node_modules/typescript/bin/tsc --noEmit
```

What is still absent is `frontend/node_modules`, and it must stay absent. The earlier note
generalised from that one true fact to a false conclusion about the whole worktree.

## Not done, and not claimed

The grounding defect Ali reported in the same breath (a queued message telling a prospect she
completed two lessons and that an MCP server is next) is a **separate** fix and is not in this
change. It needs a guard in the composer, not a prompt instruction, and it is tracked separately.
