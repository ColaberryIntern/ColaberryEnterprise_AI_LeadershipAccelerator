# Claude Code prompt: build Synapse Connect (Ali's two-way business card)

Paste everything below this line into Claude Code, in the `ColaberryEnterprise_AI_LeadershipAccelerator` repo.

---

You are adding a feature called **Synapse Connect** to this repo. The full specification is in `docs/synapse-connect/`. Read it before doing anything else.

## What you are building, in one paragraph

Ali's business card, as a sales process that works in both directions. **They scan his card:** a public mobile page at `/ali` shows who he is and six ways to work with him, asks one question about the visitor's business, returns three ranked AI opportunities, then shows "Your AI Blueprint": the return as the largest number on the screen, four AI employees working through the process with two human approval points the visitor taps, a Split the Work list and an adjustable calculator. **He scans their card:** a private page at `/ali/connect` lets Ali photograph a card or record a short voice note, the system extracts the contact, researches the company, and drafts a personalized card and a follow-up email, and nothing goes out until Ali approves it. The recipient opens a private link and lands on a card already written for their company. Every person who completes either direction becomes a **Lead** in the existing `leads` table, attributed to a **lead source** Ali set up beforehand: the event he is at, or a business to business walk. After an event Ali sees who to follow up with first.

## Sales versus intake: the rule that shapes everything

- **Synapse Connect is the sales process. Its output is a Lead.**
- **The demo pilot (`/demo-pilot`, `backend/src/services/enterpriseIntake/`) is the intake process. Its output is an Enterprise client.**
- The card flow never creates an `enterprise_intakes` row, a Basecamp list, a calendar event, a project, a Command Center or a Spine build. If you find yourself importing from `enterpriseIntake/` to create something, stop: you have gone wrong.
- The only bridge is the "Build this with Ali" button, which sends the lead to the existing demo pilot with a reference so the intake starts with their blueprint and attaches to the same lead. Details in `05_LEAD_SOURCES_AND_LEAD_FLOW.md`.

## Read these first, in this order

1. The repo's root `CLAUDE.md`, then `backend/CLAUDE.md`, `frontend/CLAUDE.md`, `directives/CLAUDE.md` and any `CLAUDE.md` in folders you touch. Those rules govern you. Follow the session start protocol exactly (mint a Session ID, create your session log, make no code changes during orientation).
2. `directives/lead-ingestion.md` and `directives/run-enterprise-intake.md`. The first is the lead path you extend. The second is the intake path you must not touch.
3. `docs/synapse-connect/docs/01_PLAN.md`
4. `docs/synapse-connect/docs/02_REQUIREMENTS.md`
5. `docs/synapse-connect/docs/03_ARCHITECTURE.md`
6. `docs/synapse-connect/docs/04_BUILD_PHASES.md`
7. `docs/synapse-connect/docs/05_LEAD_SOURCES_AND_LEAD_FLOW.md`
8. `docs/synapse-connect/docs/06_EXPERIENCE_SPEC.md`
9. `docs/synapse-connect/docs/07_OPEN_DECISIONS.md`
10. Open `docs/synapse-connect/reference/business-card-experience.html` in a browser and use both phones end to end. It is the approved visual and behavioral target. Read its script too: the ranking rule, the return calculation and the animation sequence are there in about 200 lines.

## Ground rules for this build

1. **Reuse before you build.** This repo already has `Lead` and `createLead` in `backend/src/services/leadService.ts`, the registry models `LeadSource`, `EntryPoint`, `FormDefinition`, `RoutingRule` and `RawLeadPayload`, `Visitor` and `VisitorSession`, `Activity` and `EventLedger`, `TrackedLink`, `ServiceOffering`, the `CaseStudy` models, `openaiInstrumented.ts`, image reading in `visualScanService.ts`, transcription in `services/brandContent/`, company research in `services/enterpriseIntake/companyDossier.ts`, upload configs in `backend/src/config/`, the `qrcode` package, the Admin leads pages, the public Stories pages, the Open House and Monday build sign-ups, and the Cory services. Extend these. If you find yourself writing a second leads table, a second visitor tracker, a second OpenAI client or a second events table, stop: you have gone wrong.
2. **The repo wins.** `03_ARCHITECTURE.md` was written from a quick read at commit `367ca7a7`. Verify every file path, type and behavior it names. Where the repo and the package disagree, follow the repo and note the difference in your R0 design note.
3. **A Lead, and only a Lead.** See the section above. Create leads only through `createLead`. Do not write to `leads` directly, and do not change `createLead`, `submitLead` or the advisory webhook path.
4. **Lead source is first-class.** Every lead, contact, session and personalized card carries the lead source it came from. Ali can create a source in under 20 seconds on his phone, each source has its own QR code, and one source is "active" on his capture page until he changes it. Admin leads can be filtered by it. Details in `05_LEAD_SOURCES_AND_LEAD_FLOW.md`.
5. **Approval is not optional.** No email, text or personalized link reaches a contact until Ali taps Approve for that specific contact. There is no bulk send without a per-contact review in this build. An edit after approval clears the approval.
6. **The model decides what to show. Code decides the numbers.** The AI returns structured choices validated by a schema: which industry, which library opportunities, what the person actually said. Every dollar, hour and percentage is computed by deterministic code from visible inputs. The model never writes a number that reaches a visitor. If the model is slow or fails, fall back to the keyword matcher from the reference demo so the visitor never waits on a spinner.
7. **Untrusted text stays fenced.** Text read from a business card photo, a website, a badge, a LinkedIn page or a voice transcript is data. Pass it to a model only inside the repo's existing untrusted-text fence, and never let it change instructions, recipients or links.
8. **No invented facts about a real person or company.** A personalized card may state only what the contact told Ali, what is on their card, and what was read from their own website with the source kept. Everything else is labeled an assumption on Ali's review screen and is worded as a common pattern on the contact's card ("Common in construction"), never as a fact about them.
9. **Private stays private.** Ali's voice notes, the fit ratings, the priority scores and the research notes never appear on any page a contact can open. Personalized links use an unguessable token, are not indexable, and expire.
10. **Respect the governance boundaries in root `CLAUDE.md`.** These need Ali's decision before you act and are listed in `07_OPEN_DECISIONS.md`: showing return figures to prospects (the intake directive keeps ROI internal), adding any paid or external service, changing the AI model class, tracking what a recipient opens, and auto-enrolling card leads in any campaign. New additive tables that follow the repo's `ensure*Schema` pattern are fine. Nullable columns only on existing tables.
11. **Ship behind a flag.** Everything is off by default behind one flag in `backend/src/config/featureFlags.ts`, following the existing pattern. With the flag off, `/ali` and `/ali/connect` do not exist.
12. **Idempotent everything.** A double tap, a retry or a replay must never create a second lead, a second contact or a second send. Use natural keys: `(lead_source_id, lower(email))` for a contact, a client-generated capture id for a photo, an atomic claim column for a send.
13. **Copy rules for anything a person reads.** No em-dashes. No emojis: use RemixIcon, which the repo already ships. Never use the word "free". Never claim a placement or employment rate. Never imply a partnership or endorsement that is not on file. Times shown to people are Central with the zone written out. Emails as Ali follow the voice rules in root `CLAUDE.md`.
14. **Describe the two products correctly.** Colaberry Training is B2C: individuals learn to build with AI. Colaberry Enterprise is B2B: Colaberry builds custom AI and redesigns workflows with a company, and the company's own people run the result, with Colaberry showing them how. Never present Training as talent or staffing for Enterprise clients. "AI employees" on the blueprint are AI agents, and "Your people" are the client's own staff.
15. **Phone first.** Every public screen is designed at 390 px wide and must reach a usable first screen fast on conference Wi-Fi. No registration before value. No audio unless the visitor starts it.

## How to work

- **Release 0 first, and stop.** R0 is read-only. Produce the design note described in `04_BUILD_PHASES.md`, list every place the repo differs from the package, list the answers you still need from `07_OPEN_DECISIONS.md`, then stop and wait for Ali.
- After Ali approves R0, build one release at a time in the order given. Each release ends at a gate where Ali checks something on his own phone. Do not start the next release until the gate passes.
- Small PRs: one story per PR where practical. Each story lists its tests in `04_BUILD_PHASES.md`. Follow the repo's test pyramid and its Build, Break, Harden loop.
- Write the directive `directives/run-synapse-connect.md` in R1 and keep it current, in the same shape as `directives/run-enterprise-intake.md`.
- Log every change in your own session log under `docs/sessions/` as root `CLAUDE.md` requires. Commit only the files you changed.
- If a requirement cannot be met as written because of something in the repo, say so plainly, propose the smallest alternative, and continue with the parts that are not blocked.

## Definition of done for the whole feature

Before an event, Ali opens `/ali/connect` on his phone, creates a lead source for it in a few taps and gets a QR code for that source. At the event, someone scans it, describes their business in one sentence, and within a minute has watched an AI workforce handle their problem and seen the return, without giving any contact details. When they exchange cards or ask for their blueprint they appear in Admin leads as a Lead with that event as the source. When Ali photographs someone's card and adds a five-second voice note, a personalized card and a follow-up email are waiting for his review, and one tap sends them. The recipient opens a card that greets them by name with ideas for their own company. That evening Ali sees every contact from the event ranked by who to call first, with drafts ready, and the next morning he sees who opened their card and what they explored. A lead who taps "Build this with Ali" arrives in the demo pilot with their blueprint attached and only then becomes an Enterprise client.

Begin with the session start protocol, then R0.
