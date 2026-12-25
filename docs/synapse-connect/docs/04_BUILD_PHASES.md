# 04. Build phases

Seven releases. Each ends at a gate Ali checks on his own phone. Do not start a release until the previous gate passes. Story IDs are `SC<release>.<n>`.

## R0. Read and design (no code)

Deliverables, committed under `docs/synapse-connect/`:

1. `R0_DESIGN_NOTE.md`
   - Every path in `03_ARCHITECTURE.md` checked, with corrections.
   - The exact `createLead` call for each lead type in `05_LEAD_SOURCES_AND_LEAD_FLOW.md`: which fields, which values, what `leadSchema` and `publicLeadSchema` require, what auto-enrollment does today and how card leads stay out of it.
   - How lead sources map onto `LeadSource`, `EntryPoint` and the lead source groups so the source is filterable in Admin leads. Recommend one of the options in `07_OPEN_DECISIONS.md` item 2.
   - What the existing image, transcription and research services can do as they are, and what is missing.
   - Whether `ExecutiveROICalculatorPage` or `AIWorkforceDesignerPage` hold an approved model or copy this should match.
   - Table and route names checked for collisions.
   - The flag name, the admin section used for `requireSection`, and the log line names.
   - Model class and expected cost per visitor and per captured contact.
2. A list of answers still needed from `07_OPEN_DECISIONS.md`.

**Gate:** Ali reads the note and answers the open decisions. Stop here.

## R1. Lead sources and the card's first screen

| Story | What | Tests |
|---|---|---|
| SC1.1 | Flag, `ensureSynapseConnectSchema`, migration, models | schema test, flag-off route test |
| SC1.2 | `leadSourceService`: create, list, activate, default, short code, QR | unit: slug and code uniqueness, same-name-same-day returns existing, one active |
| SC1.3 | Admin source routes and a minimal `/ali/connect` with: active source, create source, start a walk, show QR | route auth test, component tests |
| SC1.4 | `/ali` first screen: identity, actions, six offering tiles and their panels, live Open House date, published stories | component tests at 390 px, stories never include outside case studies |
| SC1.5 | Exchange: details and interests in, `connectLeadBridge` to `createLead`, activity entries | integration: exchange creates one lead with the source fields; repeat does not create a second |
| SC1.6 | Lead source visible and filterable in Admin leads | component and API test |
| SC1.7 | `directives/run-synapse-connect.md` first version | directive checklist |

**Gate:** Ali creates a source for a test event on his phone, shows its QR, scans it with a second phone, taps Exchange, and finds that person in Admin leads with the event as the source. No intake row, Basecamp list or campaign enrollment exists for them.

## R2. Synapse Express: opportunities and the blueprint

| Story | What | Tests |
|---|---|---|
| SC2.1 | Industry library loaded from `seed/industry_library.json` into a reviewed in-repo source of truth; `expressLibrary` | schema test on the library: every opportunity has four roles, four outputs, two approval points |
| SC2.2 | `expressMatcher`, ported from the reference script | unit tests with each industry's sample answer, the order-raised rule, the unknown-industry case |
| SC2.3 | `returnModel` on backend and the same formulas on the frontend | one shared table of cases run against both |
| SC2.4 | `expressAnalyzer`: model call, zod validation, race against the matcher, daily cap | unit with a fake client: valid, invalid JSON, timeout, cap reached |
| SC2.5 | Session routes: answer, select | integration, rate limit test |
| SC2.6 | Opportunities screen | component tests for the three tags and "different problem" |
| SC2.7 | Blueprint screen: hero with four units, facts, Split the Work, calculator | component tests: every figure follows the inputs |
| SC2.8 | Watch them work | component test: stops at each approval, completes, reduced motion path |
| SC2.9 | Get my AI Blueprint: saved link, optional email, lead on email | integration |

**Gate:** Ali scans his QR, speaks one sentence about a made-up business in three different industries, and each time reaches a blueprint he would be comfortable showing a stranger, in under a minute, without entering contact details.

## R3. Capture: he scans their card

| Story | What | Tests |
|---|---|---|
| SC3.1 | Capture upload config: content check, size cap, storage | unit |
| SC3.2 | `cardExtractor` with per-field confidence | unit with a fake client; fixtures of invented cards only |
| SC3.3 | `noteTranscriber` and typed note | unit |
| SC3.4 | Voice-only capture | unit: missing fields flagged |
| SC3.5 | `contactService`: confirm, edit, duplicate check | unit and integration |
| SC3.6 | Capture screens on `/ali/connect` | component tests; idempotent capture id |
| SC3.7 | Confirmed contact with email becomes a lead through the bridge | integration |

**Gate:** Ali photographs three real cards from his desk, adds a voice note to each, confirms them, and sees three leads under the active source. A card with no email is kept as a contact and says why it is not a lead yet.

## R4. Personalized card, review and send

| Story | What | Tests |
|---|---|---|
| SC4.1 | `contactResearch` with provenance, scoped small | unit with fakes; untrusted text fenced |
| SC4.2 | `offeringFit` rules | unit over the job-title table |
| SC4.3 | `personalizedCardService`: build, token, expiry | unit: recipient payload contains no private note, fit or score |
| SC4.4 | `followUpDrafter` | unit: invented-specifics check, copy rules |
| SC4.5 | Review screen with provenance tags, fit, draft, preview | component tests |
| SC4.6 | `followUpSender`: approved revision only, atomic claim | integration: double tap sends once; edit clears approval |
| SC4.7 | `/ali/p/:token` page with disclosure switch | component tests; expired token shows `/ali` |

**Gate:** Ali captures a colleague's card, reviews, edits one line, approves, and the colleague receives the email and opens a card that greets them by name with three ideas for their company. The colleague confirms nothing on it surprised them.

## R5. After the event and the hand-off

| Story | What | Tests |
|---|---|---|
| SC5.1 | Engagement events to `Activity` and `EventLedger`, honoring the switch | integration |
| SC5.2 | `sourceResults`: counts, priority score with reasons | unit: score is explainable and stable |
| SC5.3 | Results screen and briefing card | component tests |
| SC5.4 | `intakeHandoff`: reference, prefill, attach to the same lead, blueprint in Ali's brief | integration; regression: demo pilot without a reference is unchanged |
| SC5.5 | Directive completed: steps, signals, verification, edge cases, safety, retention | directive checklist |

**Gate:** After a real or rehearsed event, Ali opens the source's results, sees the ranked list, approves two follow-ups, and the next day sees which one was opened. A test lead taps "Build this with Ali" and arrives in the demo pilot prefilled, and after submitting appears in Enterprise clients attached to the same lead.

## R6. More ways to capture (later, each its own small release)

Conference badge scan, LinkedIn URL, email signature from an authorized email, contact import, `/ali/speaking` and `/ali/training` as direct landing pages. Each needs its own short design note because each has its own permission questions.

## Across all releases

- One story per PR where practical.
- Build, Break, Harden on every story.
- Session log and progress log per root `CLAUDE.md`.
- After each release, emit the build manifest per the telemetry skill.
- Screenshots of each new screen at 390 px wide in the session's review page.
