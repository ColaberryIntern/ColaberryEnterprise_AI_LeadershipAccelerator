# Admissions & Ops workspace: handoff (AO9.5)

Session CC-20261127-jgh1. Releases 1 to 4 are live at https://enterprise.colaberry.ai/admin/admissions-ops (Release 4: PR #4524, merged 2026-11-30 as 7564d6845, production verifier PASS). Basecamp list: https://app.basecamp.com/3945211/buckets/47502609/todolists/10553095637

What it is: one workspace where admissions and academic operations staff see a student across app.colaberry, GHL and PaySimple without logging in to each, with an assistant (AURA) that answers, can guide the screen, and never acts on money or sends anything without a person approving.

Rules that hold everywhere:
- Nothing in this workspace sends an email, a text or a refund. Anything that would goes to **Approvals** and stops there.
- Every number names the system it came from and when it was read. A system that is not connected says **Not connected**; it is never guessed.
- Sample data is always labelled "Sample". Production shows real data or a plain empty state, never the sample, except the Students list and any `sample-*` Student 360 page, which are always the labelled sample.
- All times are Central.

## Part 1. One-page guide for Taiwo

**Your start page** is Today: https://enterprise.colaberry.ai/admin/admissions-ops. It tells you what needs attention, why, and where each item came from. Click an item to open the student.

**Finding someone:** type a name, email, phone, student ID, GHL contact ID or TFC contract in **Find a student** (top right) and press **Search**. Results come live from each connected system; systems that are not connected are listed as not searched.

**One student, one page:** Student 360 shows four separate statuses (Academic, Contract, Financial, Placement), the full history, and what is known versus not known. If records in other systems might be the same person, **Find in other systems** looks; you decide **Same person** or **Not this student**.

**Money:** Payments reconciles PaySimple against the platform when it opens. TFC is read from the CSV export you upload on **TFC audit**.

**Messages:** Communications shows GHL conversations. Write a draft, press **Check before sending**, then **Send to Approvals**. It waits there; nothing is sent.

**Reports:** Reports builds the daily, weekly and monthly figures. The Weekly Opportunity Report goes to leadership through **Send to leadership for approval**.

**AURA:** the strip at the bottom of every screen. Today it is in **Answer** mode and not yet connected to an agent. If leadership turns **Guide** on for you, AURA may move your screen and point things out, but it never changes data. **Stop** always returns you to Answer.

**If something looks wrong:** press **Report a problem** (bottom right) on that screen. It records the page you were on.

## Part 2. Test steps for every screen

Open each address signed in as someone with the Admissions & Ops section (Ali, Taiwo, or an owner/admin). Every screen has the header "Admissions & Academic Ops", the section bar, the search box, the AURA strip (except Ask AURA) and **Report a problem**. If a screen fails to load it says "<Screen> did not load." with **Try again**; that is a failure to report.

All addresses start with https://enterprise.colaberry.ai/admin/admissions-ops

| # | Screen | Address | Steps | Expected result |
|---|---|---|---|---|
| 1 | Today | (start page) | Open it. Click **Everything**, then each section filter. Click the button on one queue row. | "Morning briefing from AURA" at the top; the Enrollment target card (or "No enrollment target covers today." with a Setup link); a queue where every row says "Checked …, pulled …". Filters narrow the queue. The row button opens Student 360 or the related screen. With nothing open: "Nothing needs attention". |
| 2 | Admissions | /admissions | Open it. Click **Open the Pipeline page** and come back. | Count cards each name their source and when it was pulled. Sections Lifecycle, Follow-ups due, Open House, Exceptions today, Sales pipeline, Not read. The link opens the existing Pipeline page. Nothing can be edited here. |
| 3 | Students | /students | Pick a filter, tick **Needs attention only**, type a name in "Name these filters" and **Save**. Click the saved view, then **Delete** it. | The table narrows and shows "N of N students". This list is the labelled sample. The saved view appears, applies when clicked, and disappears on Delete. |
| 4 | Student 360 | /students/sample-renee-okafor | Open it. Click each History filter. | Heading "Renee Okafor", the "Sample person" label, four cards each with "Source: …", the line "These four are tracked separately…". History narrows per filter. |
| 5 | Academics | /academics | Open it. | Cohorts, Students who need a nudge, Completion, Student status, AI membership, Not read. Empty sections say so in words (for example "No one needs a nudge right now."). |
| 6 | Payments | /payments | Open it. Click **TFC audit**. | The Reconciliation table: each row shows what each system says and a result of Matches, Mismatch, Not checked or Could not check. Failed recurring payments and the plan breakdown below. |
| 7 | TFC audit | /payments/tfc-audit | Choose the TFC CSV export, set its date, **Upload**. Upload the same file again. | "Stored: N accounts as of <date>." The second time: "This file is already stored (…). Nothing was added." |
| 8 | Support | /support | Open it. | The note that Zendesk is not connected and what is needed; Open tickets; Paid, no access; By type. |
| 9 | Communications | /communications | Click **Unanswered**. Click a person. Write a short draft, **Check before sending**, then **Send to Approvals**. | The thread opens with "Before you send". After sending: "Waiting in Approvals. Nothing was sent." The Approvals badge goes up by one. |
| 10 | Compliance | /compliance | Log a test agency request (**Log the request**), then log the same one again. Press **Build the letter from records**. | "Logged." then "This request is already logged. Nothing was added." The letter text appears, built only from records. |
| 11 | Reports | /reports | Press **Weekly** on a row. Press it again. | "<Title>: built for <period>." then "…rebuilt for …". The run opens below with Figure / This period / Change / Source. |
| 12 | Weekly Opportunity Report | /reports/weekly-opportunity | Open it. Press **Send to leadership for approval**. Press it again after reloading. | The sections What happened, Decisions needed from leadership, Against target, Sources and upcoming. Then "Waiting in Approvals. Nothing was sent." Second time: "This week is already waiting in Approvals. Nothing new was created." |
| 13 | Ask AURA | /agent | Open it. | "You are in Answer mode." What you can ask (each item opens its screen), Your last run (or "AURA has not done anything for you yet."), The ten steps, Done today, What AURA may do (five levels). |
| 14 | Approvals | /approvals | Click **Waiting**, **Approved**, **Held**. Approve one item from step 9 or 12. | "Approved. Nothing was sent." The item moves to Approved and reads "Approved by <you>, <time>. Nothing was sent." |
| 15 | Knowledge | /knowledge | Type a question in "Ask what the current policy says", **Look it up**. **Add a document**, fill it in, **Save as a new version**. Click **History** on it. | A matching approved document, or "Not known: no current approved document says this." The new document appears with its version history. |
| 16 | Setup | /setup | Press **Check now** under Connected systems. Read the Audit log. | Each system shows ok, Not connected, or the error. The audit log lists recent agent requests with who sent them and the outcome; filters narrow it. |

## Part 3. The six journeys

**J1. Find a student**
1. In **Find a student** (top right), type a real student's last name. Leave "Search by" on Any. Press **Search**.
2. **Expected:** Students opens with a "Search: "<name>"" card listing matches from each connected system, and a line "Not connected, so not searched: …". A match not yet linked to a student says ", not linked to a student yet".
3. Click a linked match. **Expected:** that student's Student 360.

**J2. Read Student 360**
1. Open a real student from J1.
2. **Expected:** four cards (Academic, Contract, Financial, Placement), each with its source and last sync; "What is verified, what is not known"; History.
3. Press **Find in other systems**. **Expected:** one line per system (for example "GHL: linked."). If it offers a possible match, choose **Same person** or **Not this student**. **Expected:** "Linked." or "Rejected. It will not be linked."

**J3. Approve a draft**
1. Create something to approve (J5, or a Communications draft).
2. Open **Approvals**, **Waiting**, press **Approve**.
3. **Expected:** "Approved. Nothing was sent." It moves to **Approved**. A level 5 item (money) can only be approved by leadership; anyone else sees "A level 5 item needs a leadership approver."

**J4. Run a reconciliation**
1. Open **Payments**. The reconciliation runs as the page opens; there is no button.
2. **Expected:** every row shows each system's value and a result. A name under an exception opens that student.
3. For TFC, upload the latest export on **TFC audit**. **Expected:** "Stored: N accounts as of <date>." and an Exceptions to resolve list.

**J5. Build the weekly report**
1. Open **Reports**, press **Weekly** on the Weekly Opportunity Report row. **Expected:** "…built for <period>."
2. Click the link **Open the Weekly Opportunity Report**, then press **Send to leadership for approval**.
3. **Expected:** "Waiting in Approvals. Nothing was sent." and the button becomes "Sent for approval: waiting in Approvals." Approve it as in J3.

**J6. Stop the agent**
1. As an owner or admin, open **Setup**, then AURA controls. Type the tester's email, press **Turn Guide on**. **Expected:** "<email> is now in Guide mode."
2. As the tester, open any screen. **Expected:** the AURA strip says "Guide mode" and shows **Stop**.
3. Open **Ask AURA**, press **Stop**. **Expected:** "AURA stopped. You are in Answer mode." and the Stop button is gone.
4. For everyone at once: Setup, **Turn AURA off for everyone**. **Expected:** "AURA is off for everyone. Every request it sends is refused and logged." The strip says "Turned off". Turn it back on afterwards with **Turn AURA on**.

Note: AURA is not yet connected to an agent in production (the strip says so). Guide moving the screen was proven by the browser test with a test agent (AO9.3); in production it starts working when Taiwo's agent is connected through the contract in docs/admissions-ops/AGENT_INTEGRATION.md.

## Part 3b. Screenshots (capture list)

34 screenshots in docs/screenshots/2026-11-30-admissions-ops-local/, ledger in _summary.json there. Captured by the AO9.3 browser test (tests/systemV2/admissions-ops/admissionsOps.e2e.js, through scripts/captureHelpers.js) on 2026-11-30, 41 of 41 checks passing.
- Identity: the DEV_ONLY seeded owner (an example.invalid address) on the local stack. No real person's data.
- Code: 0c949916b, the head of PR #4524, identical in these screens to what is live.
- Why not production: Ali's saved session token had expired (2026-11-26) and was a learner token, and the safety system refuses minting a production token. To redo them on production, paste a fresh admin token into scripts/.ali_jwt.txt (never committed) and run the capture.
- The list: every one of the 16 screens at 1280 px (desktop) and 390 px (phone), plus approvals-decided.png (an item after Approve) and guide-after-stop.png (Guide, after Stop).

## Part 4. Baselines to capture before people rely on it

The spec asks for five measurements taken **before** the team switches to the workspace, so the improvement can be shown later. Take each one for a week on the old way of working, then again 30 days after the switch.

| # | Measure | What counts | How to capture it | Who |
|---|---|---|---|---|
| B1 | Investigation time | Minutes from "a student question arrives" to "I know the answer and where it came from" | For 10 real questions in a week, note start and finish times in a shared sheet (question type, minutes, systems opened). After the switch, the agent audit log shows the same run with its timestamps. | Taiwo |
| B2 | Logins per task | Separate systems opened to finish one task | In the same sheet, tick each system opened (GHL, PaySimple, app.colaberry, Gmail, Zendesk, TFC, Sheets, Retool). After the switch, count the systems a Student 360 or a reconciliation read (shown on screen as "checked"). | Taiwo |
| B3 | Response time | Hours from a student's message to our first reply | Before: GHL conversation timestamps for one week (first inbound to first outbound). After: the same from GHL, which Communications reads. | Ali or Taiwo |
| B4 | Follow-up completion | Share of follow-ups due this week that were done this week | Before: count due vs done from GHL tasks for one week. After: Today's follow-up list, closed vs open at week end. | Taiwo |
| B5 | Report preparation time | Minutes to prepare the weekly opportunity report | Before: time the next manual weekly report end to end. After: Reports, then Weekly Opportunity Report, build and send for approval (the run time is stored with the report run). | Taiwo |

Rule for all five: write the number down with the date and how it was measured. A number without a method cannot be compared later.

## Part 5. Decisions for milestone M4

Each decision has a recommendation. Nothing in this list has been changed in production; all of it waits for Ali.

| # | Decision | Options | Recommendation | Why |
|---|---|---|---|---|
| D1 | Fold the old pages into the workspace | A. Fold all ten now. B. Fold page by page after 30 days of use. C. Keep both permanently. | **B** | The workspace links to Student Story, My Day, Leads, Pipeline, Opportunities, Funnel, Refunds, Communications, Placement and Reports today. Fold a page only once Taiwo has worked a month without opening the old one; start with Refunds and Reports, which the workspace already covers best. |
| D2 | Connect the remaining systems | A. All five now. B. In order of use: Zendesk, then Gmail (Taiwo's mailbox), then TFC by API if TFC offers one; Retool and Sheets only when a task names them. C. None yet. | **B** | Only app.colaberry, GHL and PaySimple are read for real. Support questions are the most common investigation, so Zendesk helps most. TFC keeps working from CSV uploads meanwhile. Each new connection is read-only first. |
| D3 | The agent's identity | A. Keep acting as the signed-in person (staff session). B. Give Taiwo's agent its own machine identity with its own name in the log. | **A until Operate is approved, then B** | Today every agent action is logged against the person who asked, which is right while a person drives. A machine identity only matters once the agent acts on its own (Operate). |
| D4 | Operate mode (the agent acts without a person moving each step) | A. Build it now. B. Not yet: review after 30 days of Guide logs. C. Never. | **B** | Guide shipped today. Approve Operate only after the log shows a month of Guide use with no level-5 action that slipped past Approvals, and with D3 decided. |
| D5 | Morning briefing recipients | A. Ali. B. Ali and Taiwo. C. Off. | **B** | The job runs every morning but has nobody to brief, so it stores nothing. It is in-app only; nothing is emailed. Set in Setup, Briefing; the change is logged. |
| D6 | Read the GHL pipeline stage | A. Add a small ticket to read /pipelines. B. Leave it. | **A** | Student 360 shows "In GHL" and tags but no stage, because no code reads stages today. Admissions questions usually start with the stage. |

## Part 6. What still needs Ali signed in

These were proven from the deployed code and settings, not by a live signed-in request, because the safety system will not let Claude make a production token. Each takes about a minute in a browser.

1. Open https://enterprise.colaberry.ai/admin/admissions-ops/agent signed in as yourself. **Expected:** Ask AURA loads with the request library, the last run (or "has not done anything for you yet") and the five levels.
2. In Setup, AURA controls, type your own email and press **Turn Guide on**. **Expected:** "<your email> is now in Guide mode.", and the AURA strip on every screen says "Guide mode" with **Stop**. On Ask AURA press **Stop**. **Expected:** "AURA stopped. You are in Answer mode." (This also proves the live channel through nginx: the strip changes without a reload.) Guide moving the screen needs a connected agent, so it was proven by the browser test, not here.
3. Ask someone whose role has no Admissions & Ops section (for example a mentor or support login) to open https://enterprise.colaberry.ai/admin/admissions-ops. **Expected:** no Admissions & Ops link in their menu, and the page refuses them.
