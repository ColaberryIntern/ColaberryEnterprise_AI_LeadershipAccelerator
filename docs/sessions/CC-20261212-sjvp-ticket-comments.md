# Session CC-20261212-sjvp: Basecamp ticket comments reach the request

- [x] The ticket sync reads new Basecamp comments back into the request
  - Date: 2026-12-16
  - Session: CC-20261212-sjvp
  - What changed: the 15-minute ticket sync now reads new comments (services/board/ticketComments.ts). A comment by the requester becomes a message on the request. Anyone else's comment sets `ticketCommentAt`, which SYNAPSE 1.99.1 and later shows as Updated.
  - Verification: tsc clean; board and ops suites 1,131 tests pass on current main. Not yet run in production.
  - Notes: each comment is claimed once in board_ticket_events, the sync's own posts are skipped, and nothing older than the first read is replayed. No migration.
