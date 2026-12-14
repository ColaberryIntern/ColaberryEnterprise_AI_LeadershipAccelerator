# Session CC-20261212-sjvp: agent request tickets assign Ali and the requester, existing ones too

- [x] An existing request ticket is topped up with the requester and whoever opened it
  - Date: 2026-12-13
  - Session: CC-20261212-sjvp
  - What changed: ensureTicketWith (services/board/requestTicket.ts) now calls deps.assign on the stored and the adopted-legacy paths, adding the requester and the approver who opened the tab as assignees when they are missing. New ops.addAssignees (services/ops/internRequestTickets.ts) reads the to-do first and sends its content, description, dates and completion subscribers back unchanged, because Basecamp's update replaces every field it is sent. It writes nothing when everyone is already assigned. People who are not in the Basecamp project come back in `missing`. A failing top-up is logged (request_ticket_assign_failed) and the ticket is still returned.
  - Verification: requestTicket.test + internRequestTickets.test + toolRequestTicket + boardQueue routes, 99/99 across 6 suites; removing the top-up fails 2. Backend tsc (TS 5.9.3) clean apart from a planted control error.
  - Notes: Ali, 2026-12-13: "make sure you assign the BC task to me and the user so they can be included and get correspondence when things are updated on the ticket." New tickets were already assigned to both; only older tickets were missing it. Synapse 1.89.0 asks for the ticket each time an agent request tab opens, which triggers the top-up.
