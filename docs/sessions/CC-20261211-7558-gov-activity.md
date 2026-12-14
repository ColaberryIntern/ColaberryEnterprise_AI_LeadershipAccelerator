# Session CC-20261211-7558: gov contracts, "No update" counts Basecamp

- [x] Gov contract "No update in 2 working days" now sees the interns' Basecamp updates
  - Date: 2026-12-12
  - Session: CC-20261211-7558
  - What changed:
    - **Old rule:** "last activity" was only events inside the platform (work tabs opened, document versions, answered gaps, new source files). The interns post their updates as comments on the contract's Basecamp to-do, so a contract that was busy on Basecamp still showed as silent.
    - **New rule:** the newest comment or completed to-do on the contract's Basecamp also counts. The board's own notes are left out; they end with a visible `ref [gov-prog:…]`, `ref gov-ask:…` or intake marker.
      - **The opened record** (`govProjectRecord`) uses the live feed it already reads.
      - **The Active projects cards** (`withProgressFlags`) use the feed's in-memory copy through `govBcFeed().peekActivityAt`. That never makes the queue poll wait on Basecamp. A missing or old copy starts one shared background read, so the next poll has it.
  - Why: Ali (2026-12-12): "I see 'No update in 2 working days' so it's not really in tune with what's really going on so fix that."
  - Verification:
    - govProjectRecord, govProgressCards, govBcFeed, govProgressPoster, boardQueueGovAssigned and boardQueueRoutes pass 128/128 before the new tests. New tests: an intern comment clears the flag; a completed to-do clears it; the board's marked notes do not; an older comment never moves activity back; the card peek; a peek that throws is ignored; peek caching and background refresh; Basecamp down.
    - Mutation checks: removing the Basecamp merge fails the record test, and removing the board-note filter fails the marker test.
    - `tsc --noEmit` (TypeScript 5.9.3) is clean.
  - Failure modes:
    - **Basecamp down:** the feed's last copy, or none, is used; the flag falls back to platform activity. It never throws, and a failing peek is warned and ignored.
    - **Board stage-change posts with no ref marker** (ticket sync) still count as activity. They only post when something changed on the contract, so that is accepted.
