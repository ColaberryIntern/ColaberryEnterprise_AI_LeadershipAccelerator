# Run the Enterprise intake (Book a demo pilot to signed)

## 1. Purpose
A prospect books a demo pilot on enterprise.colaberry.ai/demo-pilot and, in the same visit, plans the rest: a 10-minute AI interview (now or at a time they pick), any research they already have, and a 30-minute meeting with Ali on Ali's calendar at least one business day after the interview. We research the company, its industry, recent news and AI trends, and draft pilot options ranked by potential return. Ali gets one email about the client, led by the meeting date. Everything is tracked on the client's list in the Basecamp project "Colaberry Enterprise Intake" until they sign or are marked lost.

## 2. Inputs
- Env (prod `/opt/colaberry-accelerator/.env`): `GOOGLE_CALENDAR_ID` and `GOOGLE_CALENDAR_OWNER_EMAIL` = ali@colaberry.com (the meeting calendar; never the admissions calendar), `BASECAMP_ENTERPRISE_INTAKE_PROJECT_ID`, `MANDRILL_API_KEY`, `EMAIL_FROM`, `FRONTEND_URL`, optional `SYNTHFLOW_ENTERPRISE_INTAKE_AGENT_ID` (turns on calls), optional `ENTERPRISE_INTAKE_UPLOAD_DIR` (default `/app/uploads/enterprise-intake`, on the `uploads` volume).
- Code: `backend/src/services/enterpriseIntake/` (one module per step), `backend/src/controllers/enterpriseIntakeController.ts` and `backend/src/controllers/enterpriseIntakeScheduleController.ts`, routes in `backend/src/routes/leadRoutes.ts`, page in `frontend/src/pages/publicV2/DemoPilotV2.tsx` (the form; signed in, `frontend/src/pages/publicV2/demoPilotDraft.ts`), `frontend/src/pages/publicV2/DemoPilotIntake.tsx` and `intake/`.
- nginx: the only path allowed over 1 MB is `^/api/enterprise/intake/<uuid>/files$` (26m).

## 3. Steps (what the system does; each has a signal)
1. Form submitted: lead + intake row; Basecamp list opens. Signal: list `[Form] <Company> - <Name>` with 9 to-dos, description ending `Intake ref: <id>`.
1a. Signed in from Ali's card (Release 5): the same intake row can come from the person's own draft instead of the form. `/demo-pilot` signed in, or the client site, saves into the draft and sends it once (directives/run-synapse-connect.md steps 7d, 7e and 7g). Signal: `synapse_connect_draft_promoted` with `intake_id`. Every step below then runs unchanged.
2. Client picks the AI interview now or later. Signal: `interview_mode` set on the row.
3. Client books the meeting. Signal: log `enterprise_meeting_booked` with `calendar: default`; event on Ali's calendar tagged `enterprise_intake_id`; Basecamp comment "Meeting with Ali booked"; to-do "Book the scoping meeting" ticked.
4. Optional upload. Signal: log `enterprise_client_file_stored`; Basecamp comment "The client shared a file" with the attachment.
5. Interview (typed now, or by the reminder link at the chosen time; log `enterprise_interview_reminder_sent`). Signal: write-up and transcript on the list; list renamed `[Interviewed]`.
6. Research. Signal: research comment with news, AI trends and options ranked by potential return; list renamed `[Options drafted]`.
7. Ali's brief. Signal: log `enterprise_ali_brief_sent`; email "Pilot meeting <day>, <time> CT: <Company> (<Name>)" in Ali's inbox.
7a. The Command Center and demo (`enterpriseIntakeDemo.ts`) start only for a Build client with a finished interview AND a complete intake (SC9.3): `intakeRowComplete` requires non-empty `full_name`, `email`, `company`, `phone` and `process` (the form's required answers by column; consent is checked when the intake is created). Every intake is complete by construction today (the form's schema, and a Synapse Connect draft is promoted only when complete); the rule keeps any future path from starting a build for a partial intake. The admin and client views say "It starts when the intake is complete." only when that is the one thing missing. Intakes whose demo already started are unaffected. Not behind a switch: rollback is reverting the merge. Signal: none for a skipped intake (it is simply not due); `enterprise_demo_started` once it is.
7b. The full build plan (2026-12-29, `services/enterpriseIntake/clientPlan/`). Their quick demo (7a) builds itself. After the interview, the research and the demo's own plan are done, the sweep writes the full plan from everything we hold: form, write-up, transcript, uploaded files, kickoff notes, confirmed decisions, and our research marked as background. It is saved as a draft and **waits for Ali**: no task loads and the client's portal does not change. One client at a time, three automatic tries an hour apart. Signal: `enterprise_client_plan_held` and an alert "Build plan ready to review".
7c. Ali reviews it: Admin, Enterprise clients, the client, Demo tab, **Build plan** card. He ticks each flagged point, answers open questions under Notes and decisions, then either **Build the plan again** or **Approve and load tasks**. Approving puts every story on the board with working-day dates from the next working day, at most two working days a story and about eight weeks in all. Signal: `enterprise_client_plan_approved`. Then **Rebuild the pages** if the card says they were built from an older plan (about $2). Signal: `enterprise_client_pages_rebuild`.
8. The 5-minute sweep (`enterpriseIntakeSweep.ts`) retries any step above that failed. Signal: `enterprise_sweep_<step>` lines; no `_failed` lines.

## 4. Outputs
A held build plan (`build_plans`, status `draft`; state, notes and claim in the `client_plan*` columns of `enterprise_intakes`), and after approval the client's stories on their board. Rows in `enterprise_intakes`; events on Ali's Google Calendar; files under the upload dir; comments and ticks on the Basecamp list; emails (the reminder to the client, the brief to Ali); structured log lines named above. Option and proposal emails go out only when a person clicks Send in Admin, Enterprise clients (proposal and signed: Ali only).

## 5. Verification
- `curl -s https://enterprise.colaberry.ai/api/enterprise/intake/<id>/slots` returns dates whose first slot is on or after the next business day (Central).
- The booked event exists on ali@colaberry.com (search the calendar by private property `enterprise_intake_id=<id>`), not on the admissions calendar.
- A 2 MB PDF to `/files` returns 201; a 2 MB body to any other `/api/` path returns 413.
- `docker logs` for the backend show `enterprise_sweep_*` lines without `_failed`, and no `enterprise_intake_dead_letter`.
- The demo gate (7a): `cd backend && npx jest enterpriseIntakeDemo` passes. In CI's integration tier, `enterpriseIntakeDemoGate.integration.test.ts` passes. In production, read only: no row with `demo_started_at` after the deploy has a blank `full_name`, `email`, `company`, `phone` or `process`.
- The build plan (7b, 7c): `cd backend && npx jest clientPlan` passes; `realClientShape.test.ts` there replays the whole path on made-up data. In production, read only: a client with `client_plan->>'status' = 'ready'` has no `STORY-` rows in `student_tasks`.
- Walkthrough with screenshots: `~/visual-decisions/2026-11-21-enterprise-intake-verify/index.html`.

## 6. Edge cases / failure modes
- Calendar unreachable: the page says so and offers Try again; nothing is booked that Google did not confirm.
- Slot taken between listing and booking: 409, the client picks again.
- Interview never done: Ali's brief still goes 24 hours before the meeting, flagged red "AI interview NOT done yet".
- Any step that fails repeatedly stops at its cap and logs `enterprise_intake_dead_letter` with the step name (Basecamp file 5, meeting post 5, reminder 3, brief 3). Fix the cause, then reset the attempt column for that row to retry.
- Build plan flags: thin (under 12 stories or 10 requirements), a file that could not be read, a source cut for length, interview points not matched to the client's words, open questions, requirements that may come from our research. A flag never blocks once ticked. "This plan has a gap" does: build it again.
- Build plan failed three times: alert "Build plan could not be written". The class is on the card and the detail in the `enterprise_client_plan_failed` log line. Use **Build the plan again**; the button has no limit on tries.
- The server stopped while a plan was being written: the claim frees itself after 45 minutes and the next sweep tries again, or records `RunDied` after the last try.
- Approval stopped part way (the card shows an error and the plan still waits): approve the same plan again. It finishes the job and never loads a task twice.
- The card says tasks are already on the board: that client was loaded before this step existed. Nothing here rewrites their plan.
- News feed down: research runs without news ("nothing recent found").
- An intake missing a required answer (name, email, company, phone or process): no demo starts and nothing is claimed or counted against its attempts; fill the column, and the next sweep starts it (within the 7-day window).
- A signed-in draft that will not send (three tries spent): follow directives/run-synapse-connect.md section 6a. Never create the intake by hand.
- "Brief WAS sent; sent_at not recorded" dead letter: set `ali_brief_sent_at` by hand so a restart cannot resend.

## 7. Safety constraints
- A client's build tasks load only through **Approve and load tasks**, by Ali or a super admin. Never publish a client plan by script (directives/enable-platform-build.md, "A client's build plan waits for approval").
- Research is background: it may not create a requirement unless the client said it or Ali confirmed it.
- Meetings go on Ali's calendar only (`defaultCalendar()`); never `admissionsCalendar()`.
- Every side effect is once-only (atomic claim columns) and retry-capped.
- ROI estimates are internal: never in client copy (checked when drafted and when sent).
- Uploaded files: checked by content (magic bytes), 25 MB, 5 per intake; their text reaches a model only fenced as data.
- Retention: files are kept while the intake exists. When test or requested deletions remove an intake row, also call `deleteIntakeFiles(<id>)` (or remove `<upload dir>/<id>`), trash its Basecamp list, and cancel its calendar event. Back up rows before deleting.
- Client emails: no word "free", no em dashes, American spelling.
