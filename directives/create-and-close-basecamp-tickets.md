# Create and close Basecamp tickets (the ticket standard)

Owner: Ali Muwwakkil. Decided 2026-12-04 (Basecamp list "BT: Basecamp ticket standard", Ali Personal list 10576808901, M0 answered "1. A 2. A").

> "You can't close tickets without 2 visual html's converted to pdf's ... These tickets don't have any details. They should be detailed so the AI connecting to it can understand everything that's going on." (Ali, 2026-12-04)

## 1. Purpose
Every Basecamp to-do this system or a Claude Code session creates must be readable on its own: a person or another AI agent opening it learns what the work is, why it exists, where its inputs live and what done looks like, with no other context. Every to-do is closed only after two PDFs made from HTML are attached to it: a one-page **visual** (what it looks like or how it flows) and a **document** (what was done, how it was checked, the evidence). The point is that anyone can see what happened on a closed ticket without reading a wall of text.

## 2. Inputs
- **Code (the one gate):** `backend/src/services/ops/basecampTickets.ts`
  - `createTicket({ project, listId, title, body, assigneeIds, dueOn })`: refuses (`missing_sections`) unless the title and every required body section are present.
  - `attachPdfs(project, todoId, files)`: uploads PDFs, skips names already on the to-do.
  - `closeTicket(project, todoId)`: closes only when the to-do passes the PDF rules below; otherwise returns `{ ok: false, rule, reason }` and the to-do stays open.
- **PDF rendering:** `backend/src/services/ops/ticketPdf.ts` (`renderTicketPdf(html, { maxPages })`, 30 s limit, all network requests blocked). Optional env `ARTIFACT_CHROMIUM` points at a browser binary.
- **Enterprise Intake** (the first service on the gate): `backend/src/services/enterpriseIntake/enterpriseIntakeTicketBodies.ts` (bodies), `enterpriseIntakeStepArtifacts.ts` (the two pages per step), `enterpriseIntakeStepClose.ts` (attach, close, bounded retry).
- **Enterprise Intake hand-closes** (run in the backend container): `--step <intake id>:<step>` for a checklist step and `--todo <todo id> <visual.html> <document.html>` for any other to-do, both in `backend/src/scripts/closeIntakeTodo.ts`. `.claude/skills/kit-to-ladder/scripts/closeout.js` and `scripts/artifacts/closeTicket.js` find tickets by a build code, which intake to-dos do not have.
- **Claude Code sessions:** the `kit-to-ladder` skill (`.claude/skills/kit-to-ladder/`) creates build lists in this shape and closes with `.claude/skills/kit-to-ladder/scripts/closeout.js`; single tickets close with `scripts/artifacts/closeTicket.js`. The hook `~/.claude/hooks/bc-close-gate.js` blocks a session from calling the completion endpoint any other way.
- **CI:** `scripts/lint-bc-close.js` (runs with `--self-test` first in the "Secret scan + route-auth lint" job).

## 3. Steps

### Creating a ticket
1. Write the body with the five required sections, **What**, **Why**, **Inputs** (links to the exact records, pages and files), **Done when** (checkable items) and **How this closes** (who closes it and that two PDFs come first), plus **Facts** when there are any (who does it, due rules, source). Signal: `missingSections(body)` returns `[]`.
2. Strip anything that must not be in Basecamp: signed links and tokens (`stripSignedLinks`), whole emails (subject, sender, date and a summary only), internal pricing for client-visible projects. Signal: the unit tests in `backend/src/services/enterpriseIntake/__tests__/enterpriseIntakeTicketBodies.test.ts` pass.
3. Create it through `createTicket`. A Claude Code build list is created with the `kit-to-ladder` skill, which writes its own complete shape (AI tickets: what, why, inputs, facts, acceptance criteria and the close-out; milestone tickets: what, why and how it closes); that shape is the standard for session-built lists. Signal: the to-do's description shows every section heading.

### Closing a ticket
1. Write two HTML pages: the visual (must render to exactly one page) and the document.
2. Render both to PDF and attach them to the to-do (`attachPdfs`, or `.claude/skills/kit-to-ladder/scripts/closeout.js` / `scripts/artifacts/closeTicket.js` from a session). Signal: both PDFs appear on the to-do.
3. Close through `closeTicket`. It checks: **rule 1** at least two distinct PDFs on the to-do; **rule 2** no PDF attached twice on the same to-do; **rule 3** no PDF used more than three times across the list. Identity is the lower-cased file name plus file size (the blob id when the size is unknown). Signal: `{ ok: true }` and the to-do shows as completed.
4. If it refuses, fix the artifacts and run again. Never close the to-do another way.

## 4. Outputs
To-dos with full descriptions; two PDFs on every closed to-do; for Enterprise Intake steps, a `[bt-close-failed:<step>] attempt n` comment per failed close and at most one `[bt-close-gave-up:<step>]` dead-letter comment; structured log lines from the services above.

## 5. Verification
- `node scripts/lint-bc-close.js` prints `0 new direct closes`; `node scripts/lint-bc-close.js --self-test` passes.
- `cd backend && node ../node_modules/jest/bin/jest.js -c jest.config.ts src/services/ops src/services/enterpriseIntake` passes.
- On a live list: every to-do the service created has a description with the five required sections; every completed to-do carries two PDF attachments.

## 6. Edge cases / failure modes
- **PDF render times out or runs over one page (visual):** the Enterprise Intake step stays open, a marker comment says why, and the sweep retries at 15 then 30 minutes, three attempts in all, then posts one dead-letter comment and stops. To recover: fix the cause, trash the [bt-close-failed] and [bt-close-gave-up] comments on the to-do, then run `node dist/scripts/closeIntakeTodo.js --step <intake id>:<step>` in the backend container: it renders the two PDFs, attaches them and closes through the gate (the form, interview and research steps are also retried by the 5-minute sweep on their own once the markers are gone).
- **The marker comment itself cannot be posted (Basecamp down at that moment):** the step stays open with no marker. The form step is re-driven by the sweep anyway; interview and research are re-driven because their tick is only recorded on a close; any other step (options, meeting, proposal, approve, follow, signed) is closed with `backend/src/scripts/closeIntakeTodo.ts --step <intake id>:<step>`, because a second admin click is refused (options, approve), finds the work already done (meeting) or does not exist (follow).
- **The gate refuses (rule 1, 2 or 3):** same as a render failure; it is never routed around.
- **A to-do already closed without PDFs (before 2026-12-04):** `backend/src/scripts/backfillIntakeTicketDetails.ts` attaches the two PDFs and leaves it closed (Ali, M0 Q2 A).
- **A new direct close in code:** CI fails with `file:line`. Move the close onto `closeTicket`, or, for a real exemption, add the file to the lint's allowlist with the reason and get Ali's sign-off in the PR.
- **Scripts that are not compiled into the backend** (host cron scripts, skill scripts) close through `scripts/lib/bcCloseGate.js`, the JS twin of `closeTicket` (`checkClose` / `closeWithGate`, given the script's own Basecamp client). `backend/src/services/ops/__tests__/bcCloseGateParity.test.ts` runs both gates on the same fake Basecamp and fails if any verdict differs. A script that runs inside the backend container may instead pass its own client to `closeTicket(project, todo, api)`.
- **The five former bypasses now close through the gate (2026-12-04):** inbox case actions (`caseActionExecutors.ts`: a refusal fails the action as `ContractViolation`), @CB `complete_todo` (`scripts/ops-engine/cb-close-todo.js`: a refusal goes back to the model with "create_pdf twice, then try again", and no closing note is posted), the Ali Task Agent (`aliTaskAgent/executor.js`: the to-do stays open and the run note says why), bc-initiative `bootstrap.js` (a migrated to-do without its PDFs stays open) and inbox-zero `bcComment.js` (`COMPLETE=1` prints `completed: false` and `gate` when refused). No open bypasses remain in the lint.

## 7. Safety constraints
- Every Basecamp write is made as Ali (person 17454835) through the server-side token; never as another real person.
- Attach and close are idempotent: a PDF already on the to-do is not attached again, and closing a closed to-do is a no-op.
- Every Basecamp call has a timeout (15 s default, `BC_TIMEOUT_MS`). A 429 or 503 is retried up to 5 times with backoff, and so is a timed-out GET or PUT; a POST (create, comment, attach, close) is never retried after a timeout, because Basecamp may already have made it (`backend/src/services/ops/basecampClient.ts`, `backend/src/services/ops/bcRetry.ts`). A PDF render has its own 30 s limit.
- No secrets, signed links or whole emails in a ticket body or a PDF.
