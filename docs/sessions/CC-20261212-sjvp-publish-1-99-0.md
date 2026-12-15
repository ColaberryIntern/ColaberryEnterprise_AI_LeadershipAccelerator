# CC-20261212-sjvp: publish SYNAPSE 1.99.0, and Close for approved requests

- [x] Close an approved request from the board
  - Date: 2026-12-15
  - Session: CC-20261212-sjvp
  - What changed: POST /api/board/builder/requests/:id/close records the hand-over for the requester or an approver. A handed-over request reads closed in the approver's list and the requester's list, for tool and change requests alike.
  - Verification: requestClose.test.ts and the close cases in boardBuilderRoutes.test.ts pass; tsc is clean; the new lookup was run read-only against production.
  - Notes: if the write fails the request stays open and pressing Close again is safe; there are no retries. It approves nothing.

- [x] Release SYNAPSE 1.99.0 to the staff and student downloads
  - Date: 2026-12-15
  - Session: CC-20261212-sjvp
  - What changed: the staff download moves from 1.94.1 to 1.99.0 (one work tab per request, update marks, Close, and the Autopilot changes of 1.95 to 1.98). The student download changes only its version number.
  - Verification: checkInternVsix.js (148 files) and checkSchoolVsix.js (49 files) passed.
  - Notes: not live until this merges and the backend deploys. A comment made only on Basecamp does not mark a request yet.
