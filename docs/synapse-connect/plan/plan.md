# Plan: Synapse Connect (list 10636746475)

Generated from `.claude/skills/kit-to-ladder/examples/synapse-connect.js` (the published ladder). One task per Basecamp AI ticket; milestones listed last. Status column is maintained in state-ledger.json.

Order rule: earliest due date whose blockers are closed (`next_ticket.js`). Each task: implement the smallest complete change, BREAK pass, loop-task-verifier PASS (11/12, no zero), commit with the ticket id, session-log entry, two PDFs via closeout.js.

Adjustments from R0_DESIGN_NOTE.md applied to every task: flag `ENABLE_SYNAPSE_CONNECT`; send via `sendFirstContactAsAli`; card reading via its own vision call; fence via `untrustedBlock` (govUntrustedText.ts:8); voice via hireVideoTranscribe; `/ali` routes standalone in App.tsx; nginx noindex for /ali/b/ (SC4.4) and /ali/p/ (SC6.5) and 26 MB on /api/admin/connect/captures (SC5.1), each called out in its release PR for Ali's explicit OK (M1); bridge looks up the existing person first and sets source_id, entry_point_id, visitor_id on new leads only.

## SC0 - Control: stage the kit, R0 design note, plan audit

### SC0.1 (Release 1, due 2026-12-28; depends on none)
**Stage the kit in docs/synapse-connect and re-verify every path and symbol**

- Do: Copy the whole synapse-connect/ folder into the release branch at docs/synapse-connect/ (as the kit README says) and open the run directory. Re-check every path, type and behavior in 03_ARCHITECTURE.md and the Build Contract's Corrections against origin/main, symbol by symbol (createLead, leadSchema, sourcePriorityPairs, getLeadSourceGroups, the auto-enroll skip list, requireSection, FLAGS, the untrusted-text fence in openaiInstrumented, visualScanService's image call, the dossier, the Admin leads source filter).
- Facts, rollback, preconditions: Read origin/main, not the OneDrive checkout; Production reads are read only and print totals only
- Acceptance: Every fact has a status and a source; Any new correction is added to the Build Contract and commented here
- Tests: None (read only)
- Verify: `git cat-file -e origin/main:<path>` for each repo path; `git grep -n <symbol> origin/main` for each cited symbol
- Out of scope: Any behavior change

### SC0.2 (Release 1, due 2026-12-30; depends on SC0.1)
**R0 design note, execution contract and plan (independently audited)**

- Do: Write docs/synapse-connect/R0_DESIGN_NOTE.md exactly as kit 04_BUILD_PHASES.md R0 asks: every path checked with corrections; the exact createLead call per lead type (fields, values, which schema, how card leads stay out of auto-enrollment); how lead sources map onto LeadSource, EntryPoint and the source groups so Admin leads can filter them (recommend decision 2); what the image, transcription and research services can do as they are; whether ExecutiveROICalculatorPage or AIWorkforceDesignerPage hold an approved return model or copy to match; table and route collisions; the flag name, the section key and the log line names; model class and cost per visitor and per captured contact; how field_lead_sources of kind event will point at brand_events. Then execution-contract.md and plan.md (one task per ticket, the BREAK list), graded by `loop-plan-auditor`.
- Facts, rollback, preconditions: loop-plan-auditor grades a plan it did not write; PASS needed before SC1.1; directives/lead-ingestion.md is the lead path to extend; directives/run-enterprise-intake.md is the path not to touch
- Acceptance: Every R0 bullet in 04_BUILD_PHASES.md is answered with file and line; loop-plan-auditor PASS; Any M0 default applied is logged as an assumption
- Tests: None (design)
- Verify: The auditor report in the run directory
- Out of scope: Code

### SC0.3 (Release 1, due 2026-12-30; depends on SC0.2)
**Standing session log and ticket comments**

- Do: Open docs/sessions/CC-<id>.md for this list, and from here on every ticket gets a TAKEAWAY-first comment, a session-log entry and its two PDFs on close.
- Facts, rollback, preconditions: PROGRESS.md is sealed; the session log is the record
- Acceptance: The log exists on the branch with the list URL and run directory
- Tests: None
- Verify: `git log -1 -- docs/sessions/`
- Out of scope: Code


## SC1 - Release 1a: flag, tables and lead sources

### SC1.1 (Release 1, due 2027-01-04; depends on SC0.3)
**Flag, ensureSynapseConnectSchema, migration and models**

- Do: Add `synapseConnect: process.env.ENABLE_SYNAPSE_CONNECT === 'true'` to backend/src/config/featureFlags.ts (the repo ENABLE_* pattern, per R0_DESIGN_NOTE.md; off by default). Add db/ensureSynapseConnectSchema.ts creating field_lead_sources, connect_sessions, connect_contacts and connect_cards (columns as kit 03_ARCHITECTURE.md, adjusted by the design note), a matching migration under backend/src/seeds/migrations/, and Sequelize models.
- Facts, rollback, preconditions: Add-only tables; nullable columns only on existing tables; Unique keys: field_lead_sources.slug and .code, connect_contacts.capture_id and (field_lead_source_id, lower(email)), connect_cards.token, connect_sessions.blueprint_token; Rollback: the four tables are new and empty except seeds; flag off makes them unreachable; they are never dropped in a rollback
- Acceptance: Schema runs twice with no change; Model parity test passes; field_lead_sources has a nullable brand_event_id (no foreign key until brand_events exists; SC7.5 uses it); mountSynapseConnect(app) registers no router when the flag is off (route-level 404 tests land in SC1.3 and SC2.1)
- Tests: jest: schema twice, model parity, mount guard registers nothing when off and both routers when on
- Verify: jest ensureSynapseConnectSchema (new)
- Out of scope: Routes

### SC1.1a (Release 1, due 2027-01-04; depends on SC1.1)
**Seeds: the registry LeadSource row, five EntryPoint rows and the standing default source**

- Do: Seed idempotently from ensureSynapseConnectSchema: one registry LeadSource (slug synapse-connect, domain enterprise.colaberry.ai, no API key, source_type field), five EntryPoint rows (card_exchange, card_blueprint, captured_card, captured_voice, card_handoff), and the standing field_lead_sources row "Printed business card" (kind standing, is_default true).
- Facts, rollback, preconditions: Seeds by natural key (slug, entry key); running twice adds nothing; Rollback: seeded rows are left in place (harmless, unreachable with the flag off)
- Acceptance: Seed twice gives exactly one LeadSource, five EntryPoint and one default source row
- Tests: jest: seed twice, an existing row with the same slug is reused
- Verify: jest synapseConnectSeeds (new)
- Out of scope: Example sources from seed/lead_source_examples.json (preview data only, never production)

### SC1.2 (Release 1, due 2027-01-05; depends on SC1.1a)
**leadSourceService: create, list, activate, default, short code, QR**

- Do: services/synapseConnect/leadSourceService.ts: create a source with a name and kind (event, walk, meeting, standing) and optional fields; "Start a walk" names it from the area and today's Central date; slugs and short codes unique; same name on the same date returns the existing source; exactly one active source per admin; falls back to the seeded default source (SC1.1a) when none is active; QR as SVG from the qrcode package carrying only the short code.
- Facts, rollback, preconditions: The QR opens /ali?s=<code>; an unknown or inactive code attributes to the default source; Changing the active source never moves existing records
- Acceptance: Create twice returns one row; Activate B deactivates A; The QR decodes to the short code URL only
- Tests: jest: slug and code uniqueness, same-name-same-day, one active, walk naming at 23:59 and 00:01 Central, QR content
- Verify: jest leadSourceService (new)
- Out of scope: Screens

### SC1.3 (Release 1, due 2027-01-06; depends on SC1.2)
**Admin source routes and a minimal /ali/connect: active source, new source, start a walk, show QR**

- Do: routes/admin/connectRoutes.ts (own file for the route-auth lint) behind requireAdmin and a new requireSection key: GET/POST sources, POST sources/:id/activate, GET sources/:id/qr. Frontend /ali/connect (Ali only): the active source at the top, New lead source in one screen, Start a walk, Show my QR full screen, the amber "Synapse Connect, private" bar, a web app manifest scoped to /ali/connect.
- Facts, rollback, preconditions: Zod on every body and param; The section key synapse_connect is added to services/access/mgmtRoles.ts and kept out of the admin role; Legacy admin tokens pass every section (authMiddleware.ts:46), so an email allowlist (SYNAPSE_CONNECT_ADMINS, default ali@colaberry.com) is also required
- Acceptance: 401 without a session, 403 without the section, 403 for a legacy admin token not on the allowlist, 400 on a bad body; A source created at 390 px in one screen; Flag off: the routes answer 404 and the page does not render
- Tests: jest route auth matrix including a legacy all-sections admin token outside the allowlist; flag-off 404; RTL: create, activate, walk, QR at 390 px
- Verify: jest connectRoutes (new); RTL ConnectCapturePage (new)
- Out of scope: Capture tiles beyond Show my QR (Release 3)

### SC1.4 (Release 1, due 2027-01-06; depends on SC1.3)
**Checkpoint: full quality gate on the release branch (SC1)**

- Do: Run every gate in the Build Contract on the release branch for SC1. No PR, no deploy, no question.
- Acceptance: Every gate green; break-list.md in the run directory maps each BREAK item to the named test file and test name that reproduces it, and each named test exists and passes; A log-line test asserts correlation_id is present on this group's structured log events (NF-6)
- Tests: Covered by the tickets in this group, plus the correlation_id log assertion
- Verify: The gate log in the run directory; break-list.md: `git grep -n "<test name>"` for each row
- Out of scope: Opening the PR; Deploying


## SC2 - Release 1b: the card's first screen and Exchange

### SC2.1 (Release 1, due 2027-01-07; depends on SC1.4)
**/ali first screen: identity, actions, six offering tiles and their panels**

- Do: pages/ali/AliCardPage.tsx and components/ali/ (OfferingTiles, OfferingSheet): portrait or initials, name, title, the one-line statement, Save, LinkedIn, Exchange buttons, the six tiles all visible at 390 x 760, each panel over the card (talks, training, partnership chips; the FDE date line and the stories list are filled by SC2.1a). connectSessionService (create, get) and GET /api/ali/card?s=<code>, which returns the content and starts a session attributed to the source (unknown code: the default). Routes mounted standalone in App.tsx. Dark theme scoped to a root class, built from the Colaberry tokens. "Powered by Synapse" closes the card.
- Facts, rollback, preconditions: Stories: never outside (internal only) case studies; No emojis; RemixIcon only; never the word "free"; Closing a panel returns to the same scroll position
- Acceptance: Six tiles visible without scrolling at 390 x 760; No request for contact details on any panel; The card route twice for one visitor reuses the session; Flag off: /api/ali/card answers 404; Every selector in the card stylesheet is prefixed with the root class
- Tests: RTL at 390 px: tiles, panels, scroll restore; jest: card route, unknown code attributes to default, flag-off 404, a stylesheet test that every selector starts with the root class
- Verify: RTL AliCardPage (new); jest aliCardRoutes (new)
- Out of scope: The business question (Release 2 wires it; the box shows here); vCard, stories, Open House (SC2.1a)

### SC2.1a (Release 1, due 2027-01-07; depends on SC2.1)
**Card content from live sources: Save contact (vCard), published stories, the next Open House**

- Do: GET /api/ali/vcard (Ali's details from config; initials until M2 supplies more), GET /api/ali/stories?industry= through the existing public case-study read path (published, approved, enterprise surface; newest first; empty means the panel hides its list), and the FDE panel's next Open House from getCurrentOpenHouseEvent() with is_free and price_label dropped (no date line when none is scheduled).
- Facts, rollback, preconditions: Never outside (internal only) case studies; Never the word "free" anywhere on the card
- Acceptance: The stories route never returns a non-public or outside case study; No response field contains is_free or price_label; Open House unavailable: the panel renders without a date line
- Tests: jest: stories filter (private, anonymized policy, outside import), Open House none and error, vCard content type and fields
- Verify: jest aliCardContent (new)
- Out of scope: Writing new stories

### SC2.2 (Release 1, due 2027-01-08; depends on SC2.1)
**connectLeadBridge: one Lead out through createLead, no auto-enrollment, no intake side effects**

- Do: services/synapseConnect/connectLeadBridge.ts, the only caller of createLead in this feature: look up the person first (email, then phone via an exported findLeadByNormalizedPhone, no behavior change), then createLead with the fields in R0_DESIGN_NOTE.md section 2 (source synapse_connect, form_type the arrival method, utm business_card / in_person / source slug, interest_area the primary offering, consent_contact only from the box); set source_id, entry_point_id and visitor_id on new leads only, as leadIngestionService does. Add synapse_connect to EXTERNAL_SOURCES. Activity entries carry the lead source. Interests are not written to recommended_offer.
- Facts, rollback, preconditions: Use leadSchema (phone optional), not publicLeadSchema; Do not change createLead, submitLead or the advisory webhook path; Never import from services/enterpriseIntake/
- Acceptance: One call creates one lead with every source field; The same email twice, or the same phone, attaches to the same lead; An existing lead from another source is not enrolled by this call; No enterprise_intakes row, sequence enrollment or email is created; createLead and submitLead are unchanged (diff shows only the export and the EXTERNAL_SOURCES entry in leadService.ts)
- Tests: integration: create once and twice, same phone, existing lead from another source, no enrollment row, no intake row; jest: createLead validation failure keeps the caller informed (contact flagged, not thrown away)
- Verify: jest connectLeadBridge (new), integration synapseConnectBridge (new)
- Out of scope: Screens and routes (SC2.2a)

### SC2.2a (Release 1, due 2027-01-08; depends on SC2.2)
**Exchange and the six offering actions: the sheet, the routes, the limiter**

- Do: ExchangeSheet (details, LinkedIn URL, interests as chips, the separate unticked updates box; the card-photo option arrives in SC5.5a) and POST /api/ali/session/:id/exchange through connectLeadBridge (form_type card_exchange). Each offering panel's action submits a short inquiry through the same bridge with its interest. A limiter of 5 lead-creating calls per 15 minutes keyed on IP plus session, so one conference Wi-Fi address does not block a room, plus an IP-wide ceiling (60 lead-creating calls an hour per IP) so new sessions cannot be minted to get around it.
- Facts, rollback, preconditions: "You get Ali's contact either way. Yours is shared only when you tap Exchange."; Zod on every body
- Acceptance: Exchange twice creates one lead; The sixth call in 15 minutes from one IP and session answers 429, a second session on the same IP does not; A bad email answers 400 and creates nothing
- Tests: integration: exchange once and twice, offering inquiry, 429 per IP plus session, 429 at the IP-wide ceiling across many sessions, 400; RTL: sheet at 390 px, updates box unticked by default
- Verify: integration synapseConnectExchange (new); RTL ExchangeSheet (new)
- Out of scope: Card photo exchange (SC5.5a)

### SC2.3 (Release 1, due 2027-01-11; depends on SC2.2a)
**Lead source visible and filterable in Admin leads**

- Do: A lead source filter and a badge on each row in AdminLeadsPage; on AdminLeadDetailPage the source name, kind, date and how the lead arrived (scanned, exchanged, captured by Ali).
- Facts, rollback, preconditions: The existing source filter reads form_type; the new values must read well there
- Acceptance: Filter by an event shows only its leads; Leads from other sources are unchanged
- Tests: jest: filter param, an unknown source value answers an empty list not an error, a malformed value 400; RTL: badge and detail
- Verify: jest + RTL
- Out of scope: Redesigning Admin leads

### SC2.4 (Release 1, due 2027-01-11; depends on SC2.2a)
**directives/run-synapse-connect.md, first version**

- Do: Write the directive in the shape of directives/run-enterprise-intake.md: steps and signals, verification commands, edge cases, safety constraints (approval, private stays private, no intake side effects), the stated return-figure exception from M0 C2, retention, log line names.
- Facts, rollback, preconditions: Directives describe and verify; no business logic in them
- Acceptance: Every referenced file and script exists; Every referenced path exists (the verify command exits 0) and every required section in directives/CLAUDE.md is present
- Tests: Manual checklist against directives/CLAUDE.md (required sections), plus the path check command
- Verify: `grep -oE "(backend|frontend|scripts|directives|docs)/[A-Za-z0-9_./-]+" directives/run-synapse-connect.md | sort -u | xargs -n1 -I{} git cat-file -e HEAD:{}` exits 0
- Out of scope: Release 2 to 4 sections (filled as they ship)

### SC2.5 (Release 1, due 2027-01-13; depends on SC2.3, SC2.4)
**Ship Release 1: quality gate, ONE PR, deploy, independent production check**

- Do: Ship Release 1: lead sources, /ali/connect basics, the card's first screen, Exchange to a Lead, the Admin leads filter, the directive. In order: (1) pre-deploy: migration safety (the ensure schema is add-only and idempotent, run twice against a copy of the production schema shape in the Integration tier; no existing column changes except the nullable ones this release names) and rollback readiness (the revert command and the flag-off command written into deployment-log.md before deploying); (2) `loop-system-auditor` pre-deploy PASS; (3) open the ONE PR for Release 1 (body: what shipped, the BREAK list, any nginx change called out for Ali's explicit OK) and stop for Ali to merge (M1); (4) deploy with scripts/deploy-prod.sh in registry mode with a code marker (backend and nginx); (5) per M0 C3, turn the flag on: set ENABLE_SYNAPSE_CONNECT=true in the production .env (add the line if absent), then `DEPLOY_MODE=restart EXPECT_ENV=ENABLE_SYNAPSE_CONNECT=true bash scripts/deploy-prod.sh backend`; /ali then answers 200; (6) run the live journey: GET /api/ali/card, then one Exchange through POST /api/ali/session/:id/exchange with Ali's test address (ali+connecttest@colaberry.com), recorded with timestamps in deployment-log.md; (7) `loop-production-verifier` checks the live release read-only: images on the merge commit; the four tables present with only the seeded rows (one registry LeadSource, five EntryPoint, one default source) plus the journey's rows; the journey's lead has source synapse_connect, form_type card_exchange, the source fields set, and no enterprise_intakes row, no sequence enrollment and no email; (8) write handoff.md for the phone gate as numbered steps a non-developer can follow, post it here, and emit the BuildManifest telemetry. The phone gate: Ali creates a test event source on his phone, shows its QR, scans it with a second phone, taps Exchange, and finds that person in Admin leads under the event, with no intake row, Basecamp list or enrollment for them (kit R1 gate).
- Acceptance: The migration ran twice with no change in the Integration tier, and deployment-log.md holds the rollback and flag-off commands before the deploy line; All CI checks green; Ali merged it; deploy-prod.sh exit 0, the images match the merge commit and the marker is found; loop-production-verifier PASS: images on the merge commit; the four tables present with only the seeded rows (one registry LeadSource, five EntryPoint, one default source) plus the journey's rows; the journey's lead has source synapse_connect, form_type card_exchange, the source fields set, and no enterprise_intakes row, no sequence enrollment and no email; handoff.md has numbered steps and is posted here; telemetry emitted
- Tests: Covered by the tickets in this release; the live journey is the release-level test
- Verify: `gh pr checks <n>`; deployment-log.md; The verifier report path
- Out of scope: Anything not in Release 1; Turning the flag on without the M0 answer that allows it


## SC3 - Release 2a: Synapse Express (the engine)

### SC3.1 (Release 2, due 2027-01-14; depends on SC2.5)
**The industry library in the repo, and expressLibrary**

- Do: Bring seed/industry_library.json in as a reviewed in-repo source of truth (ten industries, three opportunities each, plus the general library) and services/synapseConnect/expressLibrary.ts with pure lookups. Mark every number as an illustrative default awaiting Ali's review (M2 C2).
- Facts, rollback, preconditions: Every opportunity: four AI roles, four outputs, two approval points, perWeek, minutesEach, recovery; No client names in any row (public repo)
- Acceptance: The schema test passes for all thirty plus the general library
- Tests: jest: library schema, lookups, unknown id
- Verify: jest expressLibrary (new)
- Out of scope: Changing the numbers (Ali decides at M2)

### SC3.2 (Release 2, due 2027-01-15; depends on SC3.1)
**expressMatcher: the deterministic matcher, ported from the reference**

- Do: Industry by keywords, problems by keywords, the ranking rule (raised first in the order raised, then library defaults by default annual return, exactly three, a custom problem first), and the general library when the industry is unknown. Same output shape as the analyzer.
- Facts, rollback, preconditions: Pure function, no I/O
- Acceptance: Each industry's sampleAnswer returns that industry and the raised problems first
- Tests: jest: every sample answer, order-raised, unknown industry, custom problem, empty answer
- Verify: jest expressMatcher (new)
- Out of scope: The model path

### SC3.3 (Release 2, due 2027-01-15; depends on SC3.1)
**returnModel on the backend and the same formulas on the frontend**

- Do: Pure functions for hours_all, current, recovered, remaining, hours, workdays and per_week, and the card range (0.65 and 1.25 of annual, to the nearest thousand), in services/synapseConnect/returnModel.ts and a frontend twin, both run against one shared case table.
- Facts, rollback, preconditions: Check case: 60 a week, 45 minutes, 30 an hour, 60 percent gives 1,404 hours and $42,120; Slider ranges: volume 1 to 400, minutes 2 to 240, rate 15 to 150, recovery 20 to 80 percent in steps of 5
- Acceptance: Backend and frontend give identical results on every case
- Tests: jest (backend) and jest (frontend) over the shared table, including range ends
- Verify: jest returnModel (new, both)
- Out of scope: Revenue figures

### SC3.4 (Release 2, due 2027-01-18; depends on SC3.2)
**expressAnalyzer: one model call, zod validation, race against the matcher, daily cap**

- Do: One call through openaiInstrumented.ts with the visitor's answer inside the untrusted-text fence, returning the Synapse Express contract (industry_id, size, place, problems with quotes, custom_problem) validated by zod. Race it against the matcher: no answer by 2.5 s, invalid JSON, an error or the daily cap reached means the matcher's result, logged as analyzer: matcher.
- Facts, rollback, preconditions: The model returns choices, never numbers; Model class and cap from M0 C6
- Acceptance: A fake slow model yields the matcher result at 2.5 s; Injection text in the answer cannot change the output shape
- Tests: jest with a fake client: valid, invalid JSON, timeout, error, cap reached, injection
- Verify: jest expressAnalyzer (new)
- Out of scope: A second OpenAI client

### SC3.5 (Release 2, due 2027-01-18; depends on SC3.3, SC3.4)
**Session routes: answer and select**

- Do: connectSessionService and POST /api/ali/session/:id/answer (answer in, profile and three opportunities out, with tags "You mentioned this" or "Common in your industry") and POST /api/ali/session/:id/select (selection and the four inputs), with limiters of the same shape as leadRoutes.ts (those are private to that file; define Connect's own per R0_DESIGN_NOTE.md section 12, keyed on IP plus session with an IP-wide ceiling) and a per-session model-call cap.
- Facts, rollback, preconditions: No identity is stored on a session until the person gives it
- Acceptance: Answer twice returns the same opportunities; Rate limit returns 429
- Tests: integration: answer, select, replay, unknown session 404, rate limit
- Verify: integration connectSession (new)
- Out of scope: Screens

### SC3.6 (Release 2, due 2027-01-19; depends on SC3.5)
**Checkpoint: full quality gate on the release branch (SC3)**

- Do: Run every gate in the Build Contract on the release branch for SC3. No PR, no deploy, no question.
- Acceptance: Every gate green; break-list.md in the run directory maps each BREAK item to the named test file and test name that reproduces it, and each named test exists and passes; A log-line test asserts correlation_id is present on this group's structured log events (NF-6)
- Tests: Covered by the tickets in this group, plus the correlation_id log assertion
- Verify: The gate log in the run directory; break-list.md: `git grep -n "<test name>"` for each row
- Out of scope: Opening the PR; Deploying


## SC4 - Release 2b: opportunities, the blueprint and Watch them work

### SC4.1 (Release 2, due 2027-01-20; depends on SC3.6)
**The business question and the opportunities screen**

- Do: BusinessQuestion (type, or the phone keyboard's own dictation with a mic hint; no public audio upload in this build; examples row) and OpportunityList: the visitor's sentence quoted with understood words highlighted, facts appearing one at a time, "I found 3 opportunities", three ranked cards with tag and range, "I have a different problem", and the illustrative-estimates line. What is being read shows while it waits; no bare spinner.
- Facts, rollback, preconditions: No audio unless the visitor starts it; Reduced motion respected
- Acceptance: The three tags render as specified; "Different problem" adds the visitor's own as the first card
- Tests: RTL: tags, different problem, unknown industry claims no industry, reduced motion
- Verify: RTL OpportunityList (new)
- Out of scope: The blueprint

### SC4.2 (Release 2, due 2027-01-21; depends on SC4.1)
**Your AI Blueprint: the return hero, three facts, Split the Work, the calculator**

- Do: BlueprintHero (the return as the largest element, Dollars / Hours / Workdays / Per week, the inputs in one line), the three facts, SplitTheWork (AI employees do, your people keep), ReturnCalculator (four sliders and the five-row table), and the three actions. The capacity line: "This is staff capacity, not cash savings or new revenue. Those are sized together in a discovery call."
- Facts, rollback, preconditions: Every figure follows the four inputs on the same screen; Figures shown per M0 C2
- Acceptance: Moving any slider updates every figure; The check case reads 1,404 hours and $42,120
- Tests: RTL: every figure follows the inputs, unit switch, keyboard on sliders, color never the only signal
- Verify: RTL BlueprintHero, ReturnCalculator (new)
- Out of scope: Revenue figures

### SC4.3 (Release 2, due 2027-01-22; depends on SC4.2)
**Watch them work: the eight-node run that stops at each human approval**

- Do: WorkforceRun: one tap plays item, AI employee 1, AI employee 2, your decision (stops until Approve), AI employee 3, your decision, AI employee 4, result; about 1.5 s per AI step, about 15 s excluding taps; finished AI nodes green, decisions amber with a dashed square; the result line and the return recount.
- Facts, rollback, preconditions: Reduced motion: states change without animation and the run still completes
- Acceptance: Nothing moves past a decision until Approve; The run completes with reduced motion
- Tests: RTL with fake timers: stops at each approval, completes, reduced-motion path
- Verify: RTL WorkforceRun (new)
- Out of scope: Audio

### SC4.4 (Release 2, due 2027-01-22; depends on SC4.2)
**Get my AI Blueprint: a saved private link, optional email, a Lead on email**

- Do: POST /api/ali/session/:id/blueprint saves to /ali/b/:token (unguessable, noindex, expiring); with an email it creates the lead through connectLeadBridge (form_type card_blueprint) and sends the link only, with no figures in the email.
- Facts, rollback, preconditions: Email is optional for the link and required for the email; Figures never appear in any email (M0 C2)
- Acceptance: Twice with the same email: one lead, one email; An expired token shows the standard card; The email send fails: the link still works, the failure is logged with its error class, and a retry sends once; /ali/b/ responses carry X-Robots-Tag noindex
- Tests: integration: link only, link plus email, replay, expired token, send failure then retry; nginx contract test for the noindex block
- Verify: integration connectBlueprint (new)
- Out of scope: Follow-ups by Ali (Release 3)

### SC4.5 (Release 2, due 2027-01-26; depends on SC4.3, SC4.4, M2)
**Ship Release 2: quality gate, ONE PR, deploy, independent production check**

- Do: Ship Release 2: the business question, three opportunities, the blueprint, Watch them work and Get my AI Blueprint. In order: (1) pre-deploy: migration safety (the ensure schema is add-only and idempotent, run twice against a copy of the production schema shape in the Integration tier; no existing column changes except the nullable ones this release names) and rollback readiness (the revert command and the flag-off command written into deployment-log.md before deploying); (2) `loop-system-auditor` pre-deploy PASS; (3) open the ONE PR for Release 2 (body: what shipped, the BREAK list, any nginx change called out for Ali's explicit OK) and stop for Ali to merge (M1); (4) deploy with scripts/deploy-prod.sh in registry mode with a code marker (backend and nginx); (5) no flag change in this release; (6) run the live journey: one answer through POST /api/ali/session/:id/answer with a made-up construction business sentence and one select, timed and recorded in deployment-log.md; (7) `loop-production-verifier` checks the live release read-only: images on the merge commit; the journey's session has three opportunities with the raised one first, analyzer logged as model or matcher, answer latency under 4 s, and no lead created (no contact details given); (8) write handoff.md for the phone gate as numbered steps a non-developer can follow, post it here, and emit the BuildManifest telemetry. The phone gate: Ali scans his QR, speaks one sentence about a made-up business in three industries, and each time reaches a blueprint he would show a stranger, in under a minute, without entering contact details (kit R2 gate).
- Acceptance: The migration ran twice with no change in the Integration tier, and deployment-log.md holds the rollback and flag-off commands before the deploy line; All CI checks green; Ali merged it; deploy-prod.sh exit 0, the images match the merge commit and the marker is found; loop-production-verifier PASS: images on the merge commit; the journey's session has three opportunities with the raised one first, analyzer logged as model or matcher, answer latency under 4 s, and no lead created (no contact details given); handoff.md has numbered steps and is posted here; telemetry emitted
- Tests: Covered by the tickets in this release; the live journey is the release-level test
- Verify: `gh pr checks <n>`; deployment-log.md; The verifier report path
- Out of scope: Anything not in Release 2; Turning the flag on without the M0 answer that allows it


## SC5 - Release 3a: capture, he scans their card

### SC5.1 (Release 3, due 2027-01-27; depends on SC4.5)
**Capture upload config: content check, size cap, storage**

- Do: backend/src/config/connectUpload.ts following the existing *Upload.ts pattern: images and short audio, checked by content not extension, size-capped, stored on the uploads volume; the nginx body limit for the capture route set and pinned by a test.
- Facts, rollback, preconditions: Retention: photos 90 days, audio until the transcript is confirmed
- Acceptance: A renamed non-image is refused; Over the cap returns 413; A stored photo carries no EXIF or GPS metadata
- Tests: jest: content check, size cap, EXIF stripped from a fixture with GPS tags; nginxUploadLimits contract test
- Verify: jest connectUpload (new)
- Out of scope: Reading the card

### SC5.2 (Release 3, due 2027-01-28; depends on SC5.1)
**cardExtractor: card photo to a contact with per-field confidence**

- Do: Read the card photo with one vision call through the instrumented client, the result fenced as untrusted text; return name, title, company, email, phone, website, address with confidence per field, and inferred industry and city marked as inferred. Unreadable: the photo with empty fields.
- Facts, rollback, preconditions: Test fixtures are invented cards only (public repo: no real person or company); Every call is recorded in ai_events with workflow_id synapse_connect_card through the instrumented client, and checks the 10 dollar daily cap first (C6)
- Acceptance: Low-confidence fields are marked; Card text that reads like an instruction changes nothing; Cap reached: no model call, the photo is shown with empty fields for Ali to type
- Tests: jest with a fake client: clean card, partial card, unreadable, injection text
- Verify: jest cardExtractor (new)
- Out of scope: Saving the contact

### SC5.3 (Release 3, due 2027-01-28; depends on SC5.1)
**noteTranscriber, typed notes and voice-only capture**

- Do: Wrap hireVideoTranscribe (the path the brand ideas inbox uses) for a private voice note (shown and editable), a typed note, and voice-only capture ("I just met Sarah Johnson, director of operations at ...") that builds a contact from the transcript and flags missing or ambiguous fields.
- Facts, rollback, preconditions: Transcription fails: keep the audio, show a text box; The private note never leaves admin routes; hireVideoTranscribe bypasses the instrumented client, so noteTranscriber writes its own ai_events cost row (workflow_id synapse_connect_voice, minutes times the published whisper rate) and checks the daily cap first
- Acceptance: Voice-only with no company flags it as missing; Each transcription writes one cost row; cap reached means a text box instead of a call
- Tests: jest with fakes: transcript ok, transcription fails, voice-only missing fields, one ai_events cost row per transcription, cap reached returns the text box without calling
- Verify: jest noteTranscriber (new)
- Out of scope: A second transcription client

### SC5.4 (Release 3, due 2027-01-29; depends on SC5.2, SC5.3)
**contactService: confirm, edit, duplicate check; a confirmed contact with email becomes a Lead**

- Do: Confirm and edit a captured contact; before saving, check leads and contacts by email, then phone, then name plus company, and offer to attach. On confirm with an email, connectLeadBridge creates or matches the lead (captured_card or captured_voice). With no email, keep it as a contact flagged "cannot be a lead yet" with the reason.
- Facts, rollback, preconditions: capture_id from the client makes capture idempotent
- Acceptance: The same capture twice is one contact; Confirm with an email is one lead under the active source
- Tests: integration: capture replay, duplicate by each key, no-email contact, confirm creates one lead
- Verify: integration connectContacts (new)
- Out of scope: Research and drafting

### SC5.5 (Release 3, due 2027-02-01; depends on SC5.4)
**Capture screens on /ali/connect: scan a card, record notes, add a contact, review and confirm**

- Do: The capture tiles (Scan business card primary, Record meeting notes, Add contact, Show my QR), "Contact identified" with the photo and fields appearing, Confirm and Edit, "What did you discuss?", and "Prepare his / her / their experience". Today's counts for the active source.
- Facts, rollback, preconditions: `<input type="file" accept="image/*" capture="environment">` and MediaRecorder with typed entry always offered
- Acceptance: A double tap on Confirm saves once; Low-confidence fields are visibly marked
- Tests: RTL: capture flow, idempotent capture id, no-email message
- Verify: RTL ConnectCapture (new)
- Out of scope: Paste LinkedIn URL and Scan their QR (kit R6)

### SC5.5a (Release 3, due 2027-02-01; depends on SC5.5)
**Exchange on the public card: the visitor photographs their own card**

- Do: Add "Photograph my business card" to ExchangeSheet: the photo goes to a public capture route (same upload config, EXIF stripped, the IP plus session limiter, the daily cap) and cardExtractor; the visitor sees and edits the fields, then taps Exchange (the photo is not kept after extraction unless they exchange).
- Facts, rollback, preconditions: Nothing is stored as a contact until the visitor taps Exchange; Rate limit and cap as the other public lead routes
- Acceptance: Photo then Exchange creates one lead with form_type card_exchange; Photo without Exchange stores nothing
- Tests: integration: photo plus exchange, photo then leave (nothing stored), 429 per IP plus session and at the IP-wide ceiling (20 photos an hour per IP), cap reached shows empty fields
- Verify: integration exchangeCardPhoto (new)
- Out of scope: Badge or QR scanning (kit R6)

### SC5.6 (Release 3, due 2027-02-02; depends on SC5.5a)
**Checkpoint: full quality gate on the release branch (SC5)**

- Do: Run every gate in the Build Contract on the release branch for SC5. No PR, no deploy, no question.
- Acceptance: Every gate green; break-list.md in the run directory maps each BREAK item to the named test file and test name that reproduces it, and each named test exists and passes; A log-line test asserts correlation_id is present on this group's structured log events (NF-6)
- Tests: Covered by the tickets in this group, plus the correlation_id log assertion
- Verify: The gate log in the run directory; break-list.md: `git grep -n "<test name>"` for each row
- Out of scope: Opening the PR; Deploying


## SC6 - Release 3b: the personalized card, review and send

### SC6.1 (Release 3, due 2027-02-03; depends on SC5.6)
**contactResearch with provenance, and offeringFit**

- Do: contactResearch: a small dossier-style pass over the contact's own company site (a few pages, after confirm), every statement tagged He / She told you, From the card, From their website (page kept) or Assumption, in the evidence order of PR-2. offeringFit: rate each offering High, Possible or Low from title, stated interests and notes using the fit-by-role table; stated interests always win.
- Facts, rollback, preconditions: Website blocked or empty: proceed and say "nothing read from the website"; Website text is fenced untrusted text; Pages are fetched only through the SSRF-safe fetchCompanyPage the dossier uses (no private addresses, redirects checked, timeout, size cap); The research call checks the daily cap and records ai_events with workflow_id synapse_connect_research
- Acceptance: Every statement carries an origin; Fit follows the role table and stated interests override it
- Tests: jest: provenance tags, blocked site, injection text, each role row, interest override, page fetches go through fetchCompanyPage, a private address (127.0.0.1, 10.x, 169.254.169.254) and a redirect to one are refused
- Verify: jest contactResearch, offeringFit (new)
- Out of scope: Any other lookup source

### SC6.2 (Release 3, due 2027-02-04; depends on SC6.1)
**personalizedCardService and followUpDrafter**

- Do: personalizedCardService: build the recipient-safe card (greeting, where they met, company, three prepared opportunities tagged "We talked about this" or "Common in <industry>", more ways to work together), a 128-bit token, expiry, revision. followUpDrafter: subject and body in Ali's voice naming only topics the contact raised, no figures, the real signature exactly once.
- Facts, rollback, preconditions: The recipient payload never contains the private note, fit or score; Emails as Ali are plain text
- Acceptance: The recipient payload passes a no-private-fields check; A draft with an invented specific fails the check
- Tests: jest: payload has no note, fit or score; invented-specifics check; copy rules (no em-dash, no "free")
- Verify: jest personalizedCard, followUpDrafter (new)
- Out of scope: Sending

### SC6.2a (Release 3, due 2027-02-04; depends on SC6.2)
**Prepare runs in the background: research, fit, card and draft as one claimed job**

- Do: POST /api/admin/connect/contacts/:id/prepare sets status preparing and returns at once; a worker claims preparing contacts atomically (claim column plus claimed_at), runs contactResearch, offeringFit, personalizedCardService and followUpDrafter, and sets ready. A stale claim (over 10 minutes) is reclaimed; at most 3 attempts, then status prepare_failed with the error class, visible on the review screen with a Retry button. Registered as a job (cron entry, agentRegistry row, timerScan) following the brand content crons.
- Facts, rollback, preconditions: Idempotent per contact and card revision; Each external call inside has its own timeout and capped retry
- Acceptance: Prepare twice runs once; A crashed run is reclaimed and finishes; The third failure leaves prepare_failed with a reason and a working Retry
- Tests: jest: claim race (two workers), stale reclaim, 3 failures, retry; cronRegistryReconciliation passes
- Verify: jest connectPrepareWorker (new)
- Out of scope: Bulk prepare

### SC6.3 (Release 3, due 2027-02-05; depends on SC6.2a)
**Review and send screen: provenance, fit, draft, preview, approve**

- Do: Five progress lines, then "Ready to connect": what is known with tags, "Where you can help" bars plus words, "His card includes", the editable follow-up, Preview his card, Approve and send, Save for later, and "Nothing reaches <name> until you approve it."
- Facts, rollback, preconditions: Color is never the only signal for the tags
- Acceptance: Preview shows exactly what the recipient will see
- Tests: RTL: tags, fit, edit, preview, save for later
- Verify: RTL ConnectReview (new)
- Out of scope: Bulk send

### SC6.4 (Release 3, due 2027-02-08; depends on SC6.3)
**followUpSender: approved revision only, one atomic send**

- Do: Send only when approved_revision equals revision, through the approved-email-as-Ali path the design note named, with an atomic send_claim so a second tap never sends twice; an edit after approval clears it; a failed send leaves the card ready with the error shown and a safe retry.
- Facts, rollback, preconditions: Plain text, from ali@colaberry.com, Ali bcc'd, via sendFirstContactAsAli (services/email/sendReplyAsAli.ts:130), businessEventId synapse-connect-followup-<contact_id>-r<revision>, statesRoiFigure checked before sending; sendFirstContactAsAli has no test mode (it only skips in development, line 146): unit and integration tests inject a fake sender; nothing in CI calls the real one; Rollback: a sent email cannot be recalled; flag off stops further sends; the email_send_ledger row prevents a resend on redeploy
- Acceptance: Double tap sends once; Edit after approval blocks the send until approved again
- Tests: integration: double tap, edit clears approval, send fails then retry, concurrent claims
- Verify: integration followUpSender (new)
- Out of scope: Texting

### SC6.5 (Release 3, due 2027-02-08; depends on SC6.2)
**/ali/p/:token: the personalized card with the disclosure switch**

- Do: AliPersonalCardPage: greeting by first name, where they met, company, three opportunities opening the same blueprint with the company in the breadcrumb, more ways to work together, and the disclosure "Ali can see which ideas you open, so his follow-up is useful to you." with a switch (per M0 C7). noindex; expired or unknown token shows the standard /ali card.
- Facts, rollback, preconditions: Switch off: keep only "opened"
- Acceptance: Expired token shows /ali; Nothing private is in the page or its API response
- Tests: RTL: greeting, blueprint with company, switch; jest: expired and unknown token, noindex header
- Verify: RTL AliPersonalCardPage (new)
- Out of scope: Engagement events (Release 4)

### SC6.6 (Release 3, due 2027-02-10; depends on SC6.4, SC6.5)
**Ship Release 3: quality gate, ONE PR, deploy, independent production check**

- Do: Ship Release 3: card photo and voice capture, contacts to Leads, research with provenance, the personalized card, review and approved send. In order: (1) pre-deploy: migration safety (the ensure schema is add-only and idempotent, run twice against a copy of the production schema shape in the Integration tier; no existing column changes except the nullable ones this release names) and rollback readiness (the revert command and the flag-off command written into deployment-log.md before deploying); (2) `loop-system-auditor` pre-deploy PASS; (3) open the ONE PR for Release 3 (body: what shipped, the BREAK list, any nginx change called out for Ali's explicit OK) and stop for Ali to merge (M1); (4) deploy with scripts/deploy-prod.sh in registry mode with a code marker (backend and nginx); (5) no flag change in this release; (6) run the live journey: capture one invented sample card photo as Ali, confirm it with Ali's own test address (ali+connecttest@colaberry.com), prepare, approve and send to that address only, then open the personalized link; recorded in deployment-log.md; (7) `loop-production-verifier` checks the live release read-only: images on the merge commit; the journey's contact is a lead under the active source; one email_send_ledger row and one sent follow-up to Ali's own test address; the personalized card API response carries no private note, fit or score; (8) write handoff.md for the phone gate as numbered steps a non-developer can follow, post it here, and emit the BuildManifest telemetry. The phone gate: Ali photographs three real cards from his desk with a voice note each, confirms them and sees three leads under the active source (a card with no email says why); then captures a colleague's card, edits one line, approves, and the colleague opens a card that greets them by name (kit R3 and R4 gates).
- Acceptance: The migration ran twice with no change in the Integration tier, and deployment-log.md holds the rollback and flag-off commands before the deploy line; All CI checks green; Ali merged it; deploy-prod.sh exit 0, the images match the merge commit and the marker is found; loop-production-verifier PASS: images on the merge commit; the journey's contact is a lead under the active source; one email_send_ledger row and one sent follow-up to Ali's own test address; the personalized card API response carries no private note, fit or score; handoff.md has numbered steps and is posted here; telemetry emitted
- Tests: Covered by the tickets in this release; the live journey is the release-level test
- Verify: `gh pr checks <n>`; deployment-log.md; The verifier report path
- Out of scope: Anything not in Release 3; Turning the flag on without the M0 answer that allows it


## SC7 - Release 4: after the event, the hand-off, and the join with Events and SYNAPSE

### SC7.1 (Release 4, due 2027-02-11; depends on SC6.6)
**Engagement events to Activity and EventLedger, honoring the switch**

- Do: Card opened, opportunities shown, blueprint viewed, exchanged, follow-up sent, personalized card opened, opportunity explored, workforce run, numbers changed: written to Activity (metadata.subtype) and EventLedger with the lead source. POST /api/ali/p/:token/event records only when sharing is on; off keeps only "opened".
- Facts, rollback, preconditions: Idempotent per (card, event, minute)
- Acceptance: Switch off: only one "opened" row ever
- Tests: integration: switch on and off, replay, unknown token
- Verify: integration connectEngagement (new)
- Out of scope: A tracking pixel in email

### SC7.2 (Release 4, due 2027-02-12; depends on SC7.1)
**sourceResults: counts and the explainable priority score**

- Do: Per source: people who opened the card, blueprints viewed, contacts, leads, interests by offering, drafts waiting, and the ranked follow-up list. Priority 0 to 100 from the weights in kit 06 (objective fit 30, stated problems 25, seniority 20, engagement 15, more than one fit 10), reasons stored.
- Facts, rollback, preconditions: Pure scoring; the same inputs give the same score
- Acceptance: Every score is explained by its reasons
- Tests: jest: each weight, ties, no engagement shared, stable order
- Verify: jest sourceResults (new)
- Out of scope: Automatic follow-ups

### SC7.3 (Release 4, due 2027-02-15; depends on SC7.2)
**Results screen and the engagement briefing card**

- Do: /ali/connect/source/:id: "Today's networking results", the briefing card when someone engaged (who, what they explored, one suggested action), "Who to follow up with first", Review the drafts.
- Facts, rollback, preconditions: Private: never reachable by a contact
- Acceptance: The list matches sourceResults order
- Tests: RTL: counts, briefing, ranked list, empty source
- Verify: RTL ConnectResultsPage (new)
- Out of scope: Changing the score rules

### SC7.4 (Release 4, due 2027-02-15; depends on SC7.1)
**intakeHandoff (backend): the reference, the intake attach and the brief section**

- Do: POST /api/ali/session/:id/handoff returns /demo-pilot?ref=<opaque> (short-lived, no personal data); a resolve route returns only the prefill fields; the intake row stores the ref in a new nullable column and attaches to the same lead; Ali's internal intake brief gains a section with the opportunity and inputs. Flag off: the resolve route answers 404 and the demo pilot ignores the ref.
- Facts, rollback, preconditions: No personal data in the URL; No change to the intake's steps, emails or safety constraints; return estimates stay out of client email; Rollback: the ref column is nullable and unused when the flag is off; reverting leaves it empty
- Acceptance: The intake attaches to the same lead; Regression: the demo pilot without a ref behaves exactly as today
- Tests: integration: valid, expired and unknown ref, same-lead attach; existing intake tests unchanged
- Verify: integration intakeHandoff (new) plus the existing enterpriseIntake suites
- Out of scope: Any other intake change; The demo pilot page (SC7.4a)

### SC7.4a (Release 4, due 2027-02-16; depends on SC7.4)
**Demo pilot page: prefill from a valid ref and "Your AI Blueprint comes with you."**

- Do: DemoPilotIntake reads ?ref, resolves it, prefills what the lead already gave and shows one line, then submits as today with the ref; an invalid, expired or flag-off ref changes nothing.
- Facts, rollback, preconditions: The page without a ref must render and submit exactly as today
- Acceptance: Valid ref prefills and submits with the ref; No ref, a bad ref or a resolve error: identical behavior to today
- Tests: RTL: valid ref, expired ref, resolve 404, no ref (snapshot equal to today)
- Verify: RTL DemoPilotIntake handoff (new) plus the existing DemoPilot tests
- Out of scope: Changing the intake steps

### SC7.5 (Release 4, due 2027-02-16; depends on SC7.2, M0)
**Join with the Brand Events Machine: a go event gets its own lead source; its results count the leads**

- Do: Per M0 C1, using the nullable brand_event_id from SC1.1: when an event moves to go in the Events Machine, its Connect lead source of kind event is created once (same slug, its QR ready on the event); sourceResults exports connectNumbersForEvent(brandEventId) (opened, leads, blueprints, follow-ups sent) for the Events Machine to read; this ticket does not write brand_event_results (owned by the Events Machine list); the admin Events tab event card links to its Connect results.
- Facts, rollback, preconditions: PRECONDITION: brand_events (Events Machine EM1.1) is on origin/main; check with `git grep -n brand_events origin/main -- backend/src`. If it is not there by 2027-02-12: do not build a second events table; write /tmp/escalation.json, comment here, and ship Release 4 without SC7.5 and SC7.6 (they move to a follow-up release) only after Ali agrees on this ticket; Idempotent on brand_event_id; Rollback: the on-go hook is behind the flag; flag off stops new sources; created sources stay and are harmless
- Acceptance: Go twice creates one source; An event's results show its Connect leads
- Tests: integration: go creates one source, replay, no-go creates none, results join
- Verify: integration connectEventsJoin (new)
- Out of scope: Changing the Events Machine stage rules

### SC7.6 (Release 4, due 2027-02-17; depends on SC7.5)
**SYNAPSE: each event card on the Brand tab shows its Connect results and opens /ali/connect**

- Do: Per M0 C5: on the SYNAPSE Brand tab event cards (from the Events Machine), add the Connect line (opened, leads, drafts waiting) and buttons to show the event's QR and open /ali/connect for it. Read through the board route with the approver check.
- Facts, rollback, preconditions: Stage a COPY of the current live source, apply only this change, run every brand*test.js, build with HOME and USERPROFILE set to the scratch folder, run checkFullVsix, checkInternVsix and checkSchoolVsix, copy back only the changed files; The intern and school builds never show Brand
- Acceptance: The card shows the numbers at 300 and 520 px; The board route failing or slow (over 5 s): the card shows "Connect numbers unavailable" and the rest of the tab works; All three VSIX checks pass
- Tests: brand*test.js plus new cases: the Connect line, a 500 from the board route, a timeout, the intern build has no Connect line
- Verify: node brand tests, checkFullVsix
- Out of scope: A separate Connect tab (unless M0 C5 says B)

### SC7.7a (Release 4, due 2027-02-16; depends on SC7.1)
**Retention and removal: photo and audio clean-up job, and delete a contact on request**

- Do: A daily job deletes card photos older than 90 days and audio whose transcript is confirmed, and clears photo_path; an admin route DELETE /api/admin/connect/contacts/:id removes the contact, its cards, photo, audio and engagement rows, and hands the lead to the existing lead deletion practice (named in the directive). Both logged with counts.
- Facts, rollback, preconditions: Idempotent: running the job twice deletes nothing more; deleting a deleted contact answers 404; Rollback: deletion is irreversible by design; the job is behind the flag
- Acceptance: A photo at 91 days is removed, at 89 days kept; Delete removes every Connect row and file for that contact and nothing else
- Tests: jest: retention boundary, audio after confirm, job twice, delete then delete again, files missing on disk
- Verify: jest connectRetention (new); cronRegistryReconciliation passes
- Out of scope: Deleting leads outside the existing practice

### SC7.7 (Release 4, due 2027-02-17; depends on SC7.4a, SC7.5, SC7.7a)
**Directive completed: steps, signals, verification, edge cases, safety, retention, removal**

- Do: Finish directives/run-synapse-connect.md: every step and log line, the delete path and retention job built in SC7.7a (how to run and verify them), the events join, and the hand-off.
- Facts, rollback, preconditions: Every referenced file exists
- Acceptance: Every referenced path exists (the verify command exits 0) and every required section in directives/CLAUDE.md is present
- Tests: Manual checklist against directives/CLAUDE.md (required sections), plus the path check command
- Verify: `grep -oE "(backend|frontend|scripts|directives|docs)/[A-Za-z0-9_./-]+" directives/run-synapse-connect.md | sort -u | xargs -n1 -I{} git cat-file -e HEAD:{}` exits 0
- Out of scope: Code

### SC7.8 (Release 4, due 2027-02-19; depends on SC7.3, SC7.6, SC7.7)
**Ship Release 4: quality gate, ONE PR, deploy, independent production check**

- Do: Ship Release 4: engagement, results and the follow-up ranking, the hand-off to the demo pilot, the Events Machine join and the SYNAPSE event card line. In order: (1) pre-deploy: migration safety (the ensure schema is add-only and idempotent, run twice against a copy of the production schema shape in the Integration tier; no existing column changes except the nullable ones this release names) and rollback readiness (the revert command and the flag-off command written into deployment-log.md before deploying); (2) `loop-system-auditor` pre-deploy PASS; (3) open the ONE PR for Release 4 (body: what shipped, the BREAK list, any nginx change called out for Ali's explicit OK) and stop for Ali to merge (M1); (4) deploy with scripts/deploy-prod.sh in registry mode with a code marker (backend and nginx); (5) no flag change in this release; (6) run the live journey: one handoff request for the R2 journey session, resolve it, and open /demo-pilot?ref= read-only (no intake submitted); recorded in deployment-log.md; (7) `loop-production-verifier` checks the live release read-only: images on the merge commit; the journey's handoff ref resolves and an expired one does not; the demo pilot without a ref renders as before; the retention job and the prepare worker are registered and logging; results for the test source list the R3 journey contact; (8) write handoff.md for the phone gate as numbered steps a non-developer can follow, post it here, and emit the BuildManifest telemetry. The phone gate: after a real or rehearsed event Ali opens the source's results, sees the ranked list, approves two follow-ups and the next day sees which was opened; a test lead taps Build this with Ali and arrives in the demo pilot prefilled, attached to the same lead (kit R5 gate).
- Acceptance: The migration ran twice with no change in the Integration tier, and deployment-log.md holds the rollback and flag-off commands before the deploy line; All CI checks green; Ali merged it; deploy-prod.sh exit 0, the images match the merge commit and the marker is found; loop-production-verifier PASS: images on the merge commit; the journey's handoff ref resolves and an expired one does not; the demo pilot without a ref renders as before; the retention job and the prepare worker are registered and logging; results for the test source list the R3 journey contact; handoff.md has numbered steps and is posted here; telemetry emitted
- Tests: Covered by the tickets in this release; the live journey is the release-level test
- Verify: `gh pr checks <n>`; deployment-log.md; The verifier report path
- Out of scope: Anything not in Release 4; Turning the flag on without the M0 answer that allows it


## MILESTONE APPROVALS (Ali)

- **M0** (Ali, due 2026-12-29, after none): The up-front questions (C1 to C7; defaults apply automatically)
- **M1** (Ali, due 2027-01-13, after SC2.5): Release reviews: merge each release PR, then the phone gate
- **M2** (Ali, due 2027-01-22, after SC3.1): Before strangers see it: your portrait, LinkedIn and contact details, and the thirty starting numbers
- **M4** (Ali, due 2027-02-26, after SC7.8): Open it up: print the card and use it at a real event

## BREAK list (run in every checkpoint and ship task)

- Double tap, retry and replay: no second lead, contact, card or send (natural keys and the send claim).
- Malformed, oversized and injection input in an answer, a card photo, a transcript, a website page.
- Model slow (over 2.5 s), erroring, returning invalid JSON, or daily cap reached: matcher result, logged analyzer: matcher.
- Rate limit hit on public routes (429), one conference IP with many visitors.
- Unknown, inactive or expired source code or token: default source or the standard card, never a 500.
- Flag off: /ali and /api/ali, /api/admin/connect do not exist (404).
- Auth: 401 without a session, 403 without the section or outside the allowlist, 400 on bad bodies.
- Existing lead by email or phone: attaches, no auto-enrollment, no intake row.
- Edit after approval: no send until re-approved; send failure leaves the card ready and retry safe.
- Central date at midnight and a DST week (walk names, daily cap window).

Totals: 50 AI tasks, 4 milestones.

## Plan audit
- Cycle 1: FAIL 11/20 (loop-plan-auditor).
- Cycle 2: PASS 18/20, no zero (loop-plan-auditor). AUTO-APPROVED (Ali answered M0 2026-12-25: all defaults; no routine approval between phases).
- Post-pass non-blocking fixes applied: facts/rollback/precondition lines now in plan.md; SC6.1 SSRF test; IP-wide ceilings on public lead and photo routes; SC5.3 cost-row and cap tests; SC3.5 limiter wording; ship step numbering.
