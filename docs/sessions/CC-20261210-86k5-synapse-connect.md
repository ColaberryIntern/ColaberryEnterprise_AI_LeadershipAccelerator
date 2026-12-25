# Session CC-20261210-86k5: Synapse Connect build log

Standing log for the Synapse Connect build (Ali's two-way business card). It is kept apart from `CC-20261210-86k5.md` because that file is also being appended on another unmerged branch (the brand engine work); one file per stream avoids merge conflicts. PROGRESS.md is sealed; this log is the record.

- Basecamp list: https://app.basecamp.com/3945211/buckets/7463955/todolists/10636746475
- Build Contract: https://app.basecamp.com/3945211/buckets/7463955/documents/10636746470
- Docs and files: https://app.basecamp.com/3945211/buckets/7463955/vaults/10636746437
- Worktree and branch: `C:/dev/wt-sc`, `workstream/synapse-connect-r1` (from origin/main ddb954ab4)
- Run directory (git-ignored): `.loop-architect/runs/20261225-synapse-connect/`
- Plan and contract (committed copies): `docs/synapse-connect/plan/`
- Ladder spec: `.claude/skills/kit-to-ladder/examples/synapse-connect.js` (on branch workstream/brand-engine-r5 until it lands)

Every ticket from here on: loop-task-verifier PASS (11/12, no zero), a commit with the ticket id, an entry below, a TAKEAWAY-first comment and two PDFs through closeout.js.

## Entries

- [x] SC0.1 Stage the kit and re-verify every path and symbol
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: kit copied to docs/synapse-connect/ (12 files, byte-identical to the zip) plus repo-facts.md; 4 corrections that change the build (card reading, the untrusted fence, voice transcription, route mount point) written into the Build Contract and tickets SC2.1, SC5.2, SC5.3. Ali's M0 answer (all defaults, C1 to C7 = A) recorded.
  - Verification: loop-task-verifier PASS 11/12 on 88843acb0; its gap fixed in 818fafa03. Ticket closed with two PDFs.

- [x] SC0.2 R0 design note, execution contract and plan (independently audited)
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: docs/synapse-connect/R0_DESIGN_NOTE.md (sections 1 to 13, file:line evidence; 6816426cf, 6f53a8f3e); docs/synapse-connect/plan/ (execution contract and a 50-task plan generated from the ladder; 9c2025eff). Ladder republished: 7 tickets added, 47 updated (splits, PC-9, PR-1, NF-7 tasks, live journeys in every ship task).
  - Verification: loop-plan-auditor cycle 1 FAIL 11/20, cycle 2 PASS 18/20, cycle 3 on the final text PASS 19/20 (report saved with the plan sha256). loop-task-verifier attempt 1 FAIL 10/12 (no saved audit for the final text), attempt 2 PASS 12/12 on 6f53a8f3e. Ticket closed with two PDFs.
  - Notes: two non-blocking audit follow-ups carried to execution: rollback lines for SC2.2, SC6.2a, SC7.1; the IP-wide ceiling in SC2.2a's acceptance.

- [x] SC0.3 Standing session log and ticket comments
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: this file.
  - Verification: committed on the branch (see `git log -1 -- docs/sessions/`).

- [x] SC1.1 Flag, ensureSynapseConnectSchema, migration and models
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: featureFlags synapseConnect (ENABLE_SYNAPSE_CONNECT === 'true'); db/ensureSynapseConnectSchema.ts (4 add-only tables, 11 unique idempotency indexes, postcondition with SchemaInvariantViolation); seeds/migrations/add_synapse_connect_tables.sql (generated from the same statements); models/synapseConnectModels.ts; server.ts boot ensure; services/synapseConnect/mount.ts guard (cbfe8f8e0). Follow-up: kit correction recorded in R0_DESIGN_NOTE.md (no entry_point_id on field_lead_sources; entry point is stamped per lead) and the header comment fixed.
  - Verification: jest 2 suites / 26 tests pass; BREAK pass 7 of 7 mutations killed; tsc clean in touched files (37 pre-existing TS2307/TS7006 from modules absent in this worktree). loop-task-verifier attempt 1 PASS 11/12 on cbfe8f8e0. The entry_point_id follow-up is doc and comment only (no behavior change; tests rerun, 26 pass) and was not re-graded.
  - Notes: "runs twice" proven against a fake database; no local Postgres. Real-DB proof comes with the R1 deploy (SC2.5).

- [x] SC1.1a Seeds: the registry LeadSource row, five EntryPoint rows and the standing default source
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: db/synapseConnectSeeds.ts (ON CONFLICT DO NOTHING on lead_sources.slug, entry_points (source_id, slug), field_lead_sources slug/code/one-default; reuse, never edit; postcondition names gaps); ensureSynapseConnectSchema runs it and reports missingSeeds (ccdee657f). Follow-up: the shared fake DB reads the boolean literals from the SQL, so a flipped is_default/is_active is caught.
  - Verification: jest 3 suites / 39 tests pass; tsc clean in touched files; BREAK pass 9 of 9 mutations killed (two flag mutants added after the grade). loop-task-verifier attempt 1 PASS 11/12 on ccdee657f; the fake-DB follow-up is test-only and not re-graded.
  - Notes: assumptions logged: default short code 'card' (never printed); entry_type form/form/cta/intake/intake from models/EntryPoint.ts.

- [x] SC1.2 leadSourceService: create, list, activate, default, short code, QR
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: services/synapseConnect/leadSourceService.ts (Zod create; slug = name + Central date; walk naming; 6-char unambiguous codes with capped redraw; one active per admin, creator-only activate; default fallback; resolveCode; QR SVG of /ali?s=<code> only) and leadSourceStore.ts (Sequelize layer, conflict classification, one-transaction activate); types/qrcode.d.ts declares create() (979050190, 3a35819c7). Also 30b56a194: regenerated timerScan.ts, whose server.ts line pins SC1.1's two boot lines had shifted.
  - Verification: jest leadSourceService + leadSourceStore 43/43 (105/105 with kitSpec); tsc clean in touched files; BREAK pass 9 of 9 killed; loop-task-verifier attempt 1 PASS 11/12 on 3a35819c7 (point off: this entry was not yet written). scanTimers + buildFleet 47/47 after the regen.
  - Notes: known limit (grader): slugs are global, so a second admin creating the same name on the same day gets the first admin's row and cannot activate it; harmless while Ali is the only operator; revisit before adding operators.

- [x] Full backend regression after SC1.1 to SC1.2
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: two regressions fixed: timerScan.ts regenerated (30b56a194) and a banned word removed from leadSourceService.ts (see git log).
  - Verification: full jest: 4177 suites pass, 59 fail. 44 of the 59 are modules absent in this worktree's linked node_modules (exceljs, jsdom, axios, playwright); 14 fail identically on base ddb954ab4 in a clean worktree; 1 was ours (bannedWordOutboundCopy) and now passes.
  - Notes: from here, run the full backend jest before each checkpoint, not only the ticket's own suites.

- [x] SC1.3 Admin source routes and the private /ali/connect page
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: routes/admin/connectRoutes.ts (6 routes under /api/admin/connect: list, create 201/200, walk, deactivate-all, activate, QR svg private no-store; Zod in, sendValidated out, 400/403/404, generic 500) behind requireAdmin + requireSection('synapse_connect') + services/synapseConnect/connectAccess.ts (SYNAPSE_CONNECT_OPERATORS allowlist, default ali@colaberry.com); section key + PATH_SECTION row + role-editor label; accessIdentities fixture regenerated; mounted via mountSynapseConnect (flag off = 404); timerScan regenerated; frontend lazy standalone /ali/connect (ConnectCapturePage, ConnectSourceForm, ConnectQrOverlay, connect.css, connectCardAdminApi.ts, ali-connect.webmanifest) (4e1c037b7, 25ecac365; tag flex fix in the commit with this entry).
  - Verification: loop-task-verifier attempt 1 PASS 12/12 on 25ecac365 (re-ran backend 159/159, frontend 25 suites 625/625, both tsc, route-auth lint). Full backend jest: 14 failing suites, same set and counts as base ddb954ab4. BREAK pass 19 of 19 killed (one first-run survivor pinned by 25ecac365).
  - Notes: DEVIATION for the R1 PR description: the plan kept synapse_connect out of mgmt `admin`; that broke requireFullAdmin's BROAD set and AF2.3 (3 suites), so admin keeps the section and the operator allowlist is the privacy line (mgmt admin not on the list gets 403, tested). Grader notes: 390 px is nominal in jsdom (real viewport check at SC2.5 Playwright/screenshots); with the flag off on the real server an unsigned caller likely gets 401 from adminRoutes rather than 404, a signed-in operator 404; both read as a missing admin path.

- [x] SC1.4 Checkpoint: full quality gate on the release branch (SC1)
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: NF-6 correlation ids (981c56003): services/synapseConnect/connectLog.ts gives every Synapse Connect log line one shape with a required correlation_id (X-Correlation-ID honored only as a plain 8-64 char token, else a UUID; echoed in the response; boot ensure and seeds share one id per run); connectLogCorrelation.test.ts reads every console line and fails on one without an id. Run directory (gitignored): gate-log.md and break-list.md.
  - Verification: gate at 981c56003: backend tsc 0; test-file tsc 390 = base, per-file identical; full jest 14 failing suites, identical to base ddb954ab4; frontend tsc 0; frontend build PASS on rerun (first run failed on a /tmp output path, script fixed), /ali/connect in its own chunk; frontend touched-area tests 25 suites 625/625; route-auth lint OK; gitleaks 20 commits, no leaks. break-list.md: 48 of 48 BREAK items (SC1.1 to SC1.4) caught, mapped by re-running each mutant and recording the tests that newly fail; 71 test titles confirmed with git grep -F.
  - Notes: integration tier (Postgres) not run here: no database in this worktree; real-database proof is the R1 deploy at SC2.5. No PR, no deploy (checkpoint).

- [x] SC2.1 /ali first screen: identity, actions, six offering tiles and their panels
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: GET /api/ali/card (routes/aliPublicRoutes.ts: strict query, contract-validated, no-store, 120/min, correlation-id logs, generic 500) starting or resuming a visitor session attributed to the scanned source, default when unknown (services/synapseConnect/connectSessionService.ts, cardContent.ts), mounted through mountSynapseConnect (flag off = 404); frontend standalone lazy /ali (AliCardPage, components/ali/OfferingTiles + OfferingSheet, aliCardApi.ts, aliCard.css scoped to .ali-card) (dfa1d2d2d); card headings set their own color (390eb376a); client session persistence test (ed6bb5380).
  - Verification: loop-task-verifier attempt 1 PASS 12/12 on 390eb376a (re-ran 26/26 backend, 22/22 frontend, both tsc, 10 neighbor suites 187/187, route-auth lint, fresh render, two-visit browser reuse check). Full backend jest: the 14 base failures only. Frontend build PASS, /ali its own chunk. Render of the real build at 390x760: 6 tiles, last bottom 494 px, width 390, 0 panel inputs. BREAK 24/24 in copy worktree C:/dev/wt-sc-mut21.
  - Notes: the 390x760 render found the app-wide h1-h6 color making headings dark on dark (missed by jsdom tests); fixed and pinned by a stylesheet test. Assumptions: session reuse via the server-issued id in localStorage (no fingerprinting); inquiry actions and the question open an interim Exchange sheet (SC2.2a adds sharing, R2 the engine); samples row deferred to R2; Georgia fallback; Save -> /api/ali/vcard (SC2.1a).

- [x] SC2.1a Card content from live sources: Save contact (vCard), published stories, the next Open House
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: GET /api/ali/vcard (services/synapseConnect/cardVCard.ts: vCard 3.0 from the card identity, RFC 6350 escaping, CRLF, email/phone only from SYNAPSE_CONNECT_VCARD_* when valid), GET /api/ali/stories (cardStories.ts: the public case-study path on the Enterprise surface, isCandidatePubliclyVisible, outside imports removed by source_type, consent-resolved via projectPublicSummary, newest first, max 6), GET /api/ali/open-house (cardOpenHouse.ts: date/time/format only, is_free, price_label and RSVP dropped; none, error or 5 s hang -> null); frontend CardLiveContent.tsx (FDE date line, built story list, loaded on panel open, render nothing on empty or error) (de0e32631); open-house route guarded so a contract violation answers 500 instead of hanging (48504e846); BREAK survivors pinned (b4ce915b3); header comment corrected (this commit).
  - Verification: CORRECTED COUNTS (the de0e32631 commit body said "frontend 41/41"; that double-counted the client suite): at b4ce915b3 backend aliCardContent 21/21 + aliCardRoutes 14/14 = 35/35; frontend AliCardPage + aliCardCss 29 + aliCardApi 7 = 36/36 across 3 suites. Both tsc clean; route-auth lint OK; banned-word 17/17. Full backend jest at de0e32631: the 14 base failures (29 tests) only. Frontend build PASS; real-build render at 390x760 with labeled sample data shows the date line and story cards. BREAK in copy worktree: 24 of 25 caught, 1 equivalent (React 18 does not report setState after unmount). loop-task-verifier attempt 1 FAIL 10/12 (only for the miscounted record and the stale "Never 500" comment; acceptance met); re-graded after this fix.
  - Notes: the BREAK pass found a real hang (sendValidated throwing in an unguarded async handler). Assumptions: live panel content has its own routes so the first screen never waits on CCPP; no vCard photo until M2; email/phone are env config so nothing personal is committed; stories are not industry-filtered on the card until R2 supplies the visitor's industry (the route accepts ?industry=).

- [x] SC2.2 Lead bridge: a card exchange or capture becomes one lead in the shared pipeline
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: services/synapseConnect/connectLeadBridge.ts (buildLeadInput maps card input to leadSchema; bridgeToLead validates, looks up by email then phone, attaches or creates via createLead, attaches on the createLead race, stamps source_id / entry_point_id / visitor_id / industry on new leads, records one activity per correlation id); leadService.ts exports findLeadByNormalizedPhone and adds synapse_connect to EXTERNAL_SOURCES so these leads never enter warm nurture (4d176ca5a); replay-safe activity, industry boundary test, integration suite renamed to synapseConnectBridge.integration.test.ts (b73c7dc77); race-path activity asserted (12ecf0248); JSONB cast justified (eaa8ad487).
  - Verification: unit 17/17; integration 8 SKIPPED locally (no database; runs in the CI integration tier); backend tsc 0; test-config tsc 390 = base; route-auth lint OK; full backend jest at 4d176ca5a: the 14 base failures (29 tests) only. BREAK in copy worktree 19/19, delta 9/9 (one survivor found and killed by 12ecf0248). loop-task-verifier attempt 1 PASS 11/12 (4d176ca5a), attempt 2 PASS 11/12 (12ecf0248); point off both times: integration suite not run.
  - Notes: file named connectLeadBridge.ts rather than the plan's synapseConnectBridge (integration suite carries the plan name). Open hardening item: the activity guard is check-then-insert, so two truly concurrent calls with the same correlation id could both write an activity row (activity only, never an email or enrollment). SC2.5 must confirm the integration suite ran 8/8 in CI, not skipped.

- [x] SC2.2a Exchange and the six offering actions: the sheet, the routes, the limiter
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: POST /api/ali/session/:id/exchange (routes/aliExchangeRoutes.ts, mounted inside createAliPublicRouter so the flag governs it): strict Zod body via services/synapseConnect/cardExchange.ts (name, email, optional company/title/LinkedIn https linkedin.com, 1-6 unique interests, required updates box, message <= 1000), resolves the visit's field source, connectLeadBridge as card_exchange, links the visit to its first lead, answers { shared: true } only; limits 5 per 15 min per IP plus session, then 60 per hour per IP; bridge stamps linkedin_url on new leads and records every interest on the activity (0a033368e). Exchange takes no phone (f6fec907e). BREAK survivors pinned (6bbde9933). Inline optional hints and first-person thanks from the 390 px render (21d849fcc). Limiter comment corrected (7bfc9ce7b). Frontend: ExchangeSheet.tsx (Ali's contact first, form, six chips, unticked updates box, fine print, one request id reused on retry, disabled while sending); panel inquiries open it with the interest picked; the business question's words arrive as the message.
  - Verification: loop-task-verifier attempt 1 PASS 11/12 at 21d849fcc (re-ran backend 92 passed + 6 skipped, both backend tsc, frontend 46/46 + tsc, route-auth lint). Integration synapseConnectExchange 6 SKIPPED locally (no database; runs in CI). Full backend jest: 14 base failures plus watcherRetirement (load flake, passes alone) plus everyPhoneFormAsksPermission, which the phone removal fixed (re-run PASS). BREAK in copy worktree 37/37 (34 first run, 3 after 6bbde9933). Real production build at 390 x 760: panel 390 wide, updates box unticked, one POST with the right fields and an X-Correlation-ID, inquiry preselects Public speaking, no "free".
  - Notes: DEVIATION: no phone field on Exchange (the consent gate requires a public phone field to ask permission; wiring PHONE_CONSENT is Ali's call). OPEN for Ali before SC2.5 deploy: req.ip behind Cloudflare -> nginx with trust proxy 1 is probably the edge node, so the 60/hour per-IP ceiling may be shared by one edge (leadRateLimiter has the same behavior). Assumptions: inquiries reuse the one Exchange route; no chip picked sends staying_connected; first pick is interest_area; a second exchange by the same person adds an "attached" activity.

- [x] SC2.3 Lead source visible and filterable in Admin leads
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: ?field_source=<slug> on GET /api/admin/leads and the CSV export (leadAdminSchema slug or 400; buildLeadWhere ANDs source = synapse_connect and utm_campaign = slug); Synapse Connect lead group (enterprise, event tier); GET /api/admin/leads/field-sources and /:id/field-source (requireSalesOrAdmin, new controllers/adminLeadFieldSourceController.ts; services/synapseConnect/leadFieldSource.ts); frontend components/admin/lead/LeadFieldSource.tsx (filter, row badge, "Where Ali met them" card) wired into AdminLeadsPage / AdminLeadDetailPage, plus four card form types in the Form filter (46c5b18d0); page-level wiring test (2e51c4783).
  - Verification: loop-task-verifier attempt 1 PASS 11/12 at 2e51c4783 (re-ran backend 6 suites 97/97, frontend 14/14, both tsc, route-auth lint). Backend leadFieldSourceFilter 26/26; frontend LeadFieldSource 11/11 + AdminLeadsFieldSource 3/3. Full backend jest: 14 base failures plus watcherRetirement (full-run only; passes alone 27/27). BREAK in copy worktree 23/23.
  - Notes: point off: services/leadService.ts (792 lines) gained 10 lines without a split. FOLLOW-UP: move buildLeadWhere + LeadFilterParams to services/leads/leadWhere.ts on the next change to that file. Assumptions: the filter shows whenever field sources exist (not only with the Synapse Connect group selected); options from a sales-visible route rather than the operator-only connect list; "unknown slug lists none" proven at the where-clause level (no DB here).

- [x] SC2.4 directives/run-synapse-connect.md, first version
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: new run-book directives/run-synapse-connect.md (the seven required sections plus log line names): env, code paths, six steps with log signals, outputs, curl / read-only DB / test verification, edge cases, safety (no intake side effects without approval, private stays private, no phone until consent, M0 C2 return-figure exception, NF-7 retention deferred to SC7.7a, flag-off rollback) (13d58ee2d); copy-rule line reworded without the banned word (3f0b0e5a7).
  - Verification: ticket path check exit 0 (19 paths at HEAD); 7 of 7 sections; 0 em dashes, 0 banned words; claims checked against code. loop-task-verifier attempt 1 PASS 11/12 at 3f0b0e5a7.
  - Notes: point off: four boot failure log events (schema_stmt_skipped, seed_run_failed, schema_verify_failed, seed_failed) are missing from section 8, and there is no edge case for schema or seed failure at boot. FOLLOW-UP in SC2.5 before the PR.

- [ ] SC2.5 Ship Release 1 (IN PROGRESS: pre-PR work done, draft PR open, waiting on re-audit, then Ali's merge)
  - Date: 2026-12-25
  - Session: CC-20261210-86k5
  - What changed: schema twice-run and racing-run integration suite plus a static "only adds" check (d14808fec); run-book lists the boot failure logs and edge case, rollback carries EXPECT_ENV (01c021eed after the rebase onto 48fa8c704); migration test normalizes CRLF (5e38dcb3b); after the cycle-1 pre-deploy system audit (7/12 INCOMPLETE): people who were already leads show under the event where Ali met them (field_source filter OR connect_sessions.lead_id; lead page falls back to the latest card visit, "Already a lead, met through the card"), buildLeadWhere moved to services/leads/leadWhere.ts (leadService.ts 792 -> 662 lines), bridge comment and design-note race wording corrected (129ea2357); BREAK survivor test (b7f53c6a2); /ali/connect "In use" tag keeps its width (SC1.3 CSS specificity bug found by the grader: 162 px -> 45 px in Edge at 390 px) and fieldSourceClause typed WhereOptions (c5a5cdbfb). Draft PR https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4999.
  - Verification: CI at b7f53c6a2 (run 51832597406): Integration tier PASS with ensureSynapseConnectSchema.integration 4/4, synapseConnectBridge.integration 8/8, synapseConnectExchange.integration 8/8 RUN (grader read the job log; "all 161 suite(s) green"); backend/frontend typecheck, test-file typecheck, frontend build and unit tests, backend unit tests, secret scan, security scan all pass. Local at c5a5cdbfb: leadFieldSourceFilter "Tests: 31 passed, 31 total"; synapseConnect + lead "Test Suites: 2 skipped, 39 passed, 39 of 41 total / Tests: 16 skipped, 547 passed, 563 total"; full backend jest at b7f53c6a2 = the 14 base failures only; connect page frontend 2 suites / 21 tests. BREAK 196/196 (SC2.5 adds 12) plus the CSS test catches the old stylesheet. loop-task-verifier on the pre-PR fixes: attempt 1 FAIL 9/12 at b7f53c6a2 (code sound; criterion 6 = 0 for a wrong count in a commit body), re-grade pending at c5a5cdbfb.
  - Notes: CORRECTION to the 129ea2357 commit body: it says "leadFieldSourceFilter 32" and "related suites 36/522". The grader measured 30/30 at 129ea2357; it is 31/31 at b7f53c6a2 and c5a5cdbfb; the related-suite figure is replaced by the pasted 39 suites / 547 tests above. Scope changes logged in plan.md "Scope changes in Release 1" for Ali's OK in the PR (admin role holds the section; no phone on Exchange; deactivate-all route; attached-lead attribution).
  - Follow-up 1 (CI): integration failed at 384eb7c8d because activity rows were ordered by a UUID id, so "attached" and "created" could swap; 10e4695f7 reads them ORDER BY created_at, id and sorts outcomes before comparing (exchange and bridge suites). loop-task-verifier PASS 12/12 on the pre-PR fixes; CI fully green at 10e4695f7.
  - Follow-up 2 (Ali, 2026-12-25, after the cycle-2 system audit FAIL 8/12 found the SC2.3 Admin leads additions were not behind the flag): Ali chose (a) put them behind ENABLE_SYNAPSE_CONNECT, (b) approve the admin role holding the section as is, (c) sales and admins see it, (d) accept the rare createLead race and keep watching. 77f298969: field-source lookups answer 404 when off, list and CSV export drop ?field_source when off, Admin leads hides the filter and the four card form types when the lookups 404; directive flag and rollback lines updated. Local at 30078c828 (pasted): backend `node ../node_modules/jest/bin/jest.js 'services/synapseConnect|lead|Lead'` "Test Suites: 2 skipped, 39 passed, 39 of 41 total / Tests: 16 skipped, 553 passed, 569 total"; leadFieldSourceFilter "Tests: 37 passed, 37 total"; backend tsc 0; `node scripts/checkTestTypecheck.js` "390 error(s) across 139 file(s) / test typecheck baseline: matched exactly, in both directions"; frontend tsc (frontend's own TypeScript 5.9) 0; frontend `react-scripts test --watchAll=false 'admin|lead|synapseConnect|ali'` "Test Suites: 2 skipped, 420 passed, 420 of 422 total / Tests: 9 skipped, 5523 passed, 5532 total". CORRECTION to the 77f298969 commit body and the first version of this line: "551 passed" was wrong (553 is right: 547 + 6 new), and "248 suites / 3109 tests" came from an unrecorded pattern; both replaced by the pasted output above. BREAK on the gating, run in the copy C:/dev/wt-sc-mut21: 10/10 caught (lookups never 404, list or one not gated, helper keeps or drops everything, flag read once, list or export not stripped, card types always or never listed); unmutated baseline 37/37 and 5/5.

