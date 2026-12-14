# Pipeline internals — the module map, the contracts, the flags

Module map re-verified against `origin/main` `2bbed9f0` (2026-09-09); the contract
and flag sections below still carry their 2026-08-13 pin at `4078338f` and are
marked where that matters. Everything in
`backend/src/services/sbp/` is pure or has a pure core; the I/O shells are named for it.

## Module map

| File | Pure? | What it owns |
|---|---|---|
| `sbpOrchestrator.ts` | I/O | **The spine.** `startBuild`, `getBuildState`, `publishBuild`, `scheduleFor`, `makeActiveProject`. Nothing else calls the chain. |
| `intakeLimits.ts` | pure | `INTAKE_IDEA_MAX` (60,000 since L12.2), the ONE idea cap shared by the questions, preview and start routes and the questions prompt, plus the 25 MB upload cap. Prevents the routes disagreeing: a student whose idea passes Sharpen it and is then refused at Confirm on a limit they were never shown. The wizard mirrors it as `IDEA_MAX` in `ProjectWizard.tsx`; `MAX_BRIEF_CHARS` in `decomposePrompt.ts` must stay above it, or the build quietly reads only part of an idea the interview read in full |
| `intakeDocument.ts` | I/O | Step 1 "Already scoped it?" upload (L12.2). Reads a PDF, DOCX, PPTX, TXT or MD file through the case-study extractor and returns the text; **stores nothing** (the wizard folds the text into `idea`). Served by `POST /api/portal/sbp/intake/extract`. Prevents an image-only PDF or a damaged file leaving the student with an empty box and no reason: each refusal is a student-worded sentence. Uploads over 1 MB need the route's own nginx location (26m) |
| `intakeQuestionsPrompt.ts` | pure | The interview: per-tier question targets, the ten designed angles, the fallback set |
| `intakeQuestionsService.ts` | I/O | The interview model call. **Never throws** — degrades to the generic set with `generated:false` |
| `decomposePrompt.ts` | pure | The decomposition system + user prompt |
| `decomposeService.ts` | I/O | The decomposition model call. 240s timeout, 1 SDK retry, 1 reshape attempt, then fails with an `error_class`. With `staged: true` (the orchestrator's default since L12.3) it hands off to `stagedGeneration.ts` AFTER the story gate, so enforcement is identical on both paths |
| `stagedGeneration.ts` | I/O | The live generation path since L12.3: requirements (`requirementExtraction`), a completeness audit (`requirementCoverage`), a release outline, then stories ONE RELEASE PER CALL (3 in flight), assembled in code (global STORY ids, r0 ungated, every r(n) story blocked by r(n-1)'s key story). Exists because the single call capped a plan at ~45 stories (gpt-4o's ~16k output tokens; ~270 tokens a story) and failed outright above it. The tier is a FLOOR on releases (`releaseCountFor`: one release per ~6 work requirements, max 10); the material decides above it. Kill switch: `SBP_STAGED_GENERATION=off` |
| `releaseStories.ts` | pure | Stage 4 of staged generation: the one-release story prompt (labels every other requirement with the release that owns it) and `keepStoriesInTheirRelease`, which strips citations of another release's requirement when that release already has a story for it and drops a story left citing only constraints. ShiftFill v8: r3, still named "Safety and Approval" after `pullGuardsForward` moved its guards, repeated REQ-007 and REQ-020 and buried REQ-019 |
| `storyTools.ts` | pure | `markUnnamedTools`: any "<name> API" whose name is not a word of a CONSTRAINT requirement, or an outside system by name (an acronym, a capitalised name, "… management"; "the HR system") gets one "Ask before building" note appended to `task_guidance`. Annotates, never rewrites. Runs after `adoptNamedPerson` on the staged path. ShiftFill v10: STORY-005 said "Use Google Maps API for commute distance" when the student named only Gmail, Slack, Google Sheets and Twilio SMS; v11: STORY-002 said "the HR system" |
| `contactGaps.ts` | pure | `uncontactedParties`: a SAFE requirement that gates a message to some party ("any message to a temp agency") when no other non-constraint requirement mentions that party. `requirementCoverage` then runs ONE focused audit round naming the party; anything it adds must still quote the source. ShiftFill v7, v9 and v12 kept the agency approval and dropped "Then our two temp agencies." |
| `requirementCoverage.ts` | I/O | `REQUIREMENT_CHECKLIST` (what counts as a requirement: numbers as NFR, approvals and never-rules as SAFE, every report asked for, every fallback in order: ShiftFill v7/v9 dropped "Then our two temp agencies.") sent to extraction, and an independent audit of the set against the source. Every addition must carry a VERBATIM quote, checked in code; an unquotable one is refused as invented. Additive only, max 2 rounds, never fails a build. Exists because ShiftFill (2026-11-19) lost 13 of 14 stated facts, its success numbers among them, and no gate compares the plan to the source |
| `modelJsonCall.ts` | I/O | ONE bounded, shape-checked, structured-output model call, shared by both generation stages. Extracted from `decomposeService.ts` (2026-10-12, P6-T2) when requirement extraction became its own stage: the duplicate would not have been the loop but the ERROR TAXONOMY, and two copies of "is this a timeout or is this broken" drift. `decomposeService`'s own tests pass unedited, which is the evidence the extraction preserved behavior |
| `requirementExtraction.ts` | I/O | STAGE A of generation (P6-T2): extracts and refines requirements and produces NO stories. Its schema is DERIVED from `BUILD_PLAN_JSON_SCHEMA` by reference, not copied, and its system prompt is composed from the same `PROMPT_SECTIONS` the full prompt uses minus the story and release rules. Needs no approval on purpose: refining requirements early is the point |
| `storyAuthorization.ts` | I/O | STAGE B's gate (P6-T2): may this project's requirements become AUTHORIZED stories? Asks the `planning` prerequisites rather than re-deciding what approved means. A no-op while `ENABLE_PROJECT_LIFECYCLE` is off. **A project with no lifecycle row is REFUSED**, so student-project lifecycle registration (P6-T1b) must land before the flag is flipped or every student build would be refused |
| `planContract.ts` | pure | `BuildPlan` types + `BUILD_PLAN_JSON_SCHEMA` for structured output. The contract between the model and everything downstream |
| `planFormFactor.ts` | pure | WHAT the plan builds, as opposed to the work of building it: `form_factor` (`web_app`, `portal`, `mobile_app`, `browser_extension`, `chat_bot`, `embedded_widget`, `headless_service`, `undecided`). Split out of `planContract.ts`, which was at the 500-line ceiling. **The failure it prevents:** a plan that reads as though somebody chose a web app when nobody was asked. Three states that a falsy check would merge — absent (plan predates the field), `undecided` (asked, brief did not say), and a real kind (decided) — must stay distinct, so `parseFormFactor` returns `null` on anything malformed rather than defaulting. Added 2026-12-10 |
| `fileOwnership.ts` | pure | **Who owns each path.** `plan.json` platform-generated (replaced only while provably unedited), `progress.json` co-owned (merged), `profile.json` student-owned (seeded once). Consulted by `repoWriter` at the moment of write |
| `activeProjectDrift.ts` | pure | The predicate: is this enrollment pointed at a project other than the one being built in |
| `activeProjectDriftService.ts` | I/O | The query behind it, and what the portal is told |
| `repoWriteAccess.ts` | I/O | Which repository, when an enrollment has more than one. Ordered, so the answer is not Postgres row order |
| `capabilityRepoReader.ts` | I/O | Resolves the capability inventory against `github_connections.file_tree_json`. **No GitHub calls** |
| `repoSignals.ts` | pure | What a file tree can honestly say: languages, shape, visible practices. **Structure only, never quality** |
| `capabilityInventory.ts` | pure | The capability declarations the labs and the portfolio both point at |
| `buildLabContract.ts` | pure | The invariants every Build Artifact(s) Lab must hold, checked without a database. `scripts/auditBuildLabs.ts` runs it against production |
| `repoConnect/` | I/O | The connect surface, including the front door for students who have work but no project |
| `buildTiers.ts` | pure | What `workflow` / `project` / `autonomous` actually mean |
| `planGate.ts` | pure | The traceability gate. 17 rules, 9 of them blocking |
| `planRepair.ts` | I/O | Targeted repair from the violations, max 3 attempts, monotone |
| `scopeAgents.ts` | I/O | The AI roster. Flagged, fail-soft. A SAFE requirement a person can release becomes an `approval_gates` entry and caps autonomy; one nobody can override ("never text anyone on leave") goes to `hard_rules` and does not make the agent wait |
| `planPeople.ts` | pure | `rolesFrom` (who the stories serve, named people included), `guardrailGate` (approval with approver, or hard rule) and `separateHardRules`, which re-sorts rosters scoped before hard rules existed so old projects are fixed on their next render. If a Command Center shows "never X" as something waiting for approval, the bug is here |
| `storyOwners.ts` | pure | Every story is owned by an agent ON the roster. `homeOrphanStories` gives a story the roster missed to the best-fitting agent (shared requirements, then shared words, then same release); `attachGuardrails` then gives that agent the story's approvals or hard rules. Runs inside `scopeAgents` and again at render (`rosterWithEveryStoryOwned`), so old plans are repaired. If a Command Center shows a story owned by an agent that is not in the roster ("AI Agent", ShiftFill v5), the bug is here |
| `waitingGates.ts` | pure | An agent at `acts_with_approval` with no approval gate takes the approval-type SAFE requirement its own escalation rules describe (shared content words; names and "approve" ignored). Runs at render after `separateHardRules`, in `planDocument` and `commandCenterTabSections`. Only adds a gate, never changes autonomy; no match leaves the Command Center's open question. ShiftFill v6: Shift Offer Sender's "Overtime approval required" now carries REQ-008 |
| `outlineAlignment.ts` | pure | Moves a measure to the release whose demo states its figure ("within 30 minutes"), when exactly one demo does and the figure is that measure's alone. Runs after `pullGuardsForward`. Symptom it prevents: a demo promising work the plan schedules in an earlier release (ShiftFill v3, r3 vs r1) |
| `planHash.ts` | pure | `hashPlan` — the sha the reviewer is shown |
| `planStore.ts` | I/O | `build_intake` + `build_plans`. Raw SQL; those tables have no Sequelize model |
| `buildSchedule.ts` | pure | Release weeks → real calendar dates, capacity, demo release, prep tasks |
| `scheduleHolidays.ts` | pure | `toWorkingDay` moves a due date off a weekend or New Year's Day, July 4, Thanksgiving or Christmas Day (to the nearest working day before it, or after if before is outside the window). ShiftFill v5 opened r2 on Christmas Day; v8 put STORY-008 on a Saturday |
| `commandCenterStory.ts` | pure | STORY-000: its id, title, acceptance, and prompt built from the student's own plan |
| `connectedDemoStory.ts` | pure | STORY-900: the Connected Demo story, its prompt and acceptance, from the student's own plan. It HARD-depends on `command-center/data-model.json`, which STORY-000 authors, so a student whose Command Center story never ran gets a demo story that cannot build. Check STORY-000 first when a demo task looks stuck |
| `productDemoStory.ts` | pure | STORY-950: the Product Demo story, the third surface. The Command Center says how a build gets made, the connected demo says what it looks like running, and this says what the thing IS — the presentation a client is actually sent. It is built LAST because it links to the other two; its board row is blocked by both. Its acceptance criteria are specific on purpose: each one is a defect that has shipped in a hand-built deck, including a client logo lifted off their site, a `0%` printed for a number nothing measured, and a print that stacked every three-column slide into one because the print engine lays the page out far narrower than the paper. If a product demo looks wrong, read the criteria before rewriting the brief |
| `planSurfaces.ts` | pure | What a plan is BUILDING, read off the plan rather than asked for. `form_factor` is answered at extraction time, so all 167 plans published before 12 Dec 2026 carry none and the product demo brief could only say "Not established" for them. True, and useless: Kahn Mechanical Contractors' plan names seven dashboards and one headless job, and the deck built from it still told the client nothing about what they were getting. This module counts what `StoryWorkspace.kind` already states - `workspace` is a person at a screen, `headless` is work with none - which is reading, not guessing. It deliberately will NOT tell a web app from a portal from a mobile app: `workspace.ref` is a place name, not a device, and inventing that distinction is the fabricated product decision `form_factor` exists to prevent. So every caller is told the answer is DERIVED, and the brief says so on the page. Also holds `workspaceStories` / `headlessStories`, moved here from `productDemoStory.ts` because they are the definition of a surface; note the headless test is `!== 'workspace'`, not `=== 'headless'`, since a story with no workspace at all is not a screen. Added 2026-12-13 |
| `planAudiences.ts` | pure | WHO opens the product, on what, and how they get in - and, more usefully, which of those three nobody has answered. `planSurfaces.ts` says how many screens; a count is not a product. **The split that is the design:** presence needs reading, absence is detectable. Pulling "dispatchers, technicians, office billing coordinators, service managers, ownership, and the customer's facility contact" out of Kahn's REQ-014 by regex would mean parsing English, so this module does NOT extract audiences - it POINTS at the requirements carrying them, by cluster and a closed keyword list, and the runner reads them. What it decides itself is whether the plan mentions a device, an access method or who answers an incoming call AT ALL, and that half is reliable. Measured on Kahn: phone 0, mobile 0, tablet 0, QR 0, browser 0, login 0, voice 0. Every term matches on a WORD BOUNDARY, because a substring scan reports voice 70, every one inside "invoice". Added 2026-12-14 |
| `productDemoDelivery.ts` | pure | The brief section built on `planAudiences`: who opens it, on what, how they get in, and management access as its own row. Ali, 13 Dec, on the deck the previous brief produced: "I still don't know if this is an app, a Voice Agent system - what are they walking away with? Will it be used on a phone, tablet, QR Code access?" Handles two cases without blurring them - evidence the runner should read, and a decision nobody has made - and for the second it requires the question ON the page as an open decision, never an answer. Its own module because it fails differently from `productDemoStory.ts`: that file fails by omitting a screen, this one fails by inventing a phone app that was never scoped. Added 2026-12-14 |
| `productDemoChrome.ts` | pure | The branding rule and the printing rule, lifted verbatim out of `productDemoStory.ts` when that file hit exactly the 500-line hard ceiling. Nothing was rewritten in the move and six option branches were diffed byte-for-byte before and after to prove it. Holds the rule that stops a runner inventing a Colaberry mark (it did, 12 Dec) and the one that stops a deck that only works on screen - page size in INCHES, because a pixel size larger than any real paper is discarded and the browser falls back to portrait Letter. Added 2026-12-14 |
| `roiDefaults.ts` | pure | The starting numbers the ROI tab opens with, so there is a baseline in the room instead of a blank page. **Two findings forced it.** The page was blank not from caution but because `commandCenterRoiTab.ts` seeded from `plan.derived.understanding.entries`, and 0 of 101 published plans carry a `derived` key at all - the source had never once been populated, so every ROI page ever rendered was empty. And Ali, 13 Dec: "we should try to fill out the defaults so we can at least discuss a baseline." **What is deliberately NOT here:** our own return estimate. `enterpriseIntakeRoi.ts` is stamped "INTERNAL ONLY... never reach the client" and stays that way, so this seeds INPUTS and never an outcome. Every default is a round number on purpose - 50 reads as a placeholder, 47 reads as research, and only one of those is true. `ourShareOfInputs` returns a COUNT, never a percent, because the tab's own test forbids `\d+%` anywhere and that blunt guard is worth more than the copy it rejected. Added 2026-12-14 |
| `colaberryMark.ts` | pure | The Colaberry Enterprise lockup as inline SVG a generated page can paste in, plus `pageCarriesEnterpriseMark` for the upload contract. **The failure it prevents:** a page that impersonates US. The three platform briefs asked for "our wordmark" and supplied none of them, so on 12 Dec 2026 an enterprise client's product demo shipped an invented arc glyph beside the Colaberry name. A brief that demands an asset it does not carry is answered with a forgery every time, because forging is the only available compliance, so the geometry now travels in the brief and `checkProductDemo` refuses a page without it. Duplicates the geometry of `frontend/src/components/publicV2/EnterpriseLockup.tsx` because one is TSX and the other is a string pasted into a prompt; `__tests__/colaberryMark.test.ts` reads the TSX off disk and fails if either copy moves. The cherry-pair mark in berry blue `#2E6A86` is ENTERPRISE; the red-and-green wordmark is Colaberry TRAINING and is wrong here. Added 2026-12-12 |
| `threeSurfaceStory.ts` | pure | STORY-000 as ONE story that builds all three surfaces, which is what Ali asked for on 11 Dec 2026: "Story 000 will build your Command Center, your Customer and Mgmt Demo". It COMPOSES — titles, narratives, criteria and prompts come from the three story modules unmodified, so the one-row shape and the three-row shape can never describe different work. Two things in it are load-bearing: all 19 criteria are carried, never summarised, because each surface has its own `Trust —` line saying a different thing and a student can satisfy one while failing the others; and BUILD order (Command Center → operating demo → product demo, a real dependency) is stated separately from PRESENT order (product demo first), because conflating them is what produced a client deck that opened with a build schedule |
| `story000Document.ts` | pure | `docs/stories/STORY-000.md`, in whichever shape the board row is in. ONE renderer serving both shapes, which is the point: the three-surface shape shipped on 11 Dec 2026 with the board row carrying a 64,466-character brief covering all three surfaces and all 19 criteria while `renderDocs` called the one-surface renderer with no knowledge of the shape, so the repo document came out byte-identical to the old version - 50,177 characters about one of the three. A student read "build your Command Center" and was graded on three. Two renderings of one story from different sources, one updated and one not: the #1490 class, non-convergent, so re-running never repaired it. A second renderer beside the first would reintroduce that one level up, so the structure lives in `renderStory000Doc` and the two shapes supply only their own content. Byte-identity for the one-surface document is a requirement, not a nicety: 82 repos hold the current bytes and `repoWriter` skips a write only on a content-hash match, so the extraction was verified by diffing all six option branches either side of it |
| `surfaceRenderPlan.ts` | pure | WHICH surface files a render produces, decided in one place. It was six booleans inline in `renderDocs`, each read by two or three places further down, and the one that chose the STORY-000 document renderer was simply never written - there was no single expression anybody could read to see the board row and the repo document disagreed. One distinction here is load-bearing: a story DOC and the demo ENGINE gate differently. The STORY-900 and STORY-950 docs must NOT render on the three-surface shape (those surfaces live inside STORY-000's document there and have no board row, so a doc is a brief for a story nobody can be graded on, linked from STORIES.md beside stories they can), while the four `docs/demo-kit/` files MUST (surface 2 of the three IS the operating demo, and suppressing them alongside the doc briefs a student to build a demo and hands them no engine) |
| `nextWorkingDay.ts` | pure | One working day after a date, skipping the weekend. A leaf with no imports, lifted out of `materializeTasks.ts` only so `legacySurfaceRows.ts` could use it without importing that file back and creating a cycle. If a surface row falls due on a Saturday it reads as late by Monday, and the overdue count is the first thing a student sees |
| `progressSeeds.ts` | pure | What `.colaberry/progress.json` is seeded with. Lifted out of `renderDocs.ts` when that file hit 511 lines against a 500-line ceiling. Seeding exists because without an entry per story the build agent AUTHORS each criterion sentence from scratch and the verifier then matches nothing it wrote. One rule is load-bearing: ONE seed for all three surfaces or three seeds, never both — three entries against one board row would have the portal grading three stories a student holds one task for, so the completion denominator would be triple the work they were asked to do. A build-specific override still wins, because its criteria are the ones that build is actually graded on |
| `demoKit.ts` | pure | The five kit files STORY-900 writes into the student's repo, as `RenderedFile[]` in a fixed order |
| `demoScaffold/events.ts` | pure | The trust-and-work timeline a scaffolded demo starts with. TypeScript because BOTH consumers need it: the platform imports it, and `scripts/lib/inlineScaffold.js` emits `demoKitAssets/scaffold-demo-events.mjs` from the same bytes for a student to run with node. `scaffoldInline.test.ts` runs both and compares, which is the only thing holding the one-source claim up |
| `demoKitAssets.generated.ts` | pure | The kit's bytes, inlined because `backend` builds with plain `tsc`, which does not copy non-TS files into `dist/` (same trap as `Dockerfile:63`). Regenerate with `node scripts/generateDemoKitAssets.js`. `demoKit.drift.test.ts` fails CI when it is stale, which is what stops the readable copy in `demoKitAssets/` and the shipped copy from drifting apart |
| `demoSpec/contract.ts` | pure | demo-spec v2: the seven-state action lifecycle, structured actor identity, and the accountable human. An invalid spec is refused rather than rendered, so a broken spec shows as a refusal and not as a demo that quietly lies |
| `connectedDemoSpec.ts` | pure | Plan + `command-center/data-model.json` to a demo spec. Seeded on the plan sha, so one plan always yields one demo. Throws `ConnectedDemoDataModelMissing` when STORY-000 has not run, which is the first thing to check when a student's demo task will not generate. It never receives the project row, which is how "no restricted project data reaches a demo" is a structural fact rather than a scan |
| `connectedDemoStore.ts` | I/O | Generates, validates, content-checks and persists to `projects.demo_spec`, minting `demo_share_token` once. It never writes `demo_share_enabled`: generating a demo and publishing one are different decisions. A student whose demo exists but whose link 404s has not published it. `persistConnectedDemoSpec` is the one writer of that column, takes `unknown` and narrows through the contract, so no caller anywhere can obtain a `DemoSpec` without having passed the shape and content gates |
| `demoVisual/visualRules.ts` | pure | The thresholds, caps and visual vocabulary the demo obeys, as named constants. They live here rather than inside the engine because `directives/demo-visual-rules.md` quotes them and a test compares the two in both directions, so the document cannot drift into a description of what the engine used to do. Each minimum is the point beneath which a picture says less than the table it would replace; each cap is the point beyond which it stops being readable |
| `demoVisual/specReaders.ts` | pure | Reads the loosely-typed half of a spec (`screens`, `entities`, `nav` arrive as `unknown`) without trusting it. Every reader narrows or omits and none throws: a malformed entity must not blank the whole demo, because the renderer already has a fallback for every block. Makes no decisions, which is what lets the rules be tested without a spec and the readers against broken specs without a rule in sight |
| `demoVisual/visualPlan.ts` | pure | Decides what the demo DRAWS, from the shape of the data alone: field types, reference structure, enum variation, timestamps and event causality, never a domain word. Returns a plan the engine renders, so a layout change cannot quietly change which chart appears. Refusals are first-class: every visual not drawn carries its cause and its fallback, so a missing timeline can be told from one that was never earned. The primary work entity is SCORED (events whose `work_id` matches a row, plus other entities pointing at it), never guessed |
| `platformDemoAdopt.ts` | I/O | How a PLATFORM-built project gets a permanent public demo link. Its demo is an artifact, served in the portal under `/api/platform-view/<token>/`, and that token expires in 12 hours, so it is not an address anybody can be given. This reads the stored `demo/demo-spec.json` and persists it through `persistConnectedDemoSpec`, which is what puts the project on the durable `/api/public/demo/:token` route. It ADOPTS rather than regenerates, because the stored spec is the demo the student has been looking at and rebuilding from the plan would publish a different one, and it is skipped whenever a spec already exists so a later build cannot swap a published demo. "No platform demo" is an answer that falls through to asking for a data model; "a demo we stored and cannot read" refuses and says so |
| `demoPublicProjection.ts` | pure | The named-field allow-list for the public demo route, enforced twice: as Sequelize `attributes` so no other column enters the process, and as a projection that names its fields rather than filtering a row. A new `projects` column is invisible to the public route until somebody adds it here on purpose |
| `demoRender.ts` | pure | Engine + spec to one servable HTML document. Refuses an invalid spec rather than serving a half-true page, escapes every `<` in the embedded JSON (strictly stronger than the kit's own `</` rule, because this one serves unauthenticated traffic), and sorts object keys so a JSONB read in any key order renders the same bytes |
| `connectedDemoFlag.ts` | I/O | Who gets STORY-900, and who keeps it. `connectedDemoEnabledFor` reads `SBP_CONNECTED_DEMO` (off / all / CSV of enrollment ids) and governs only whether a NEW build gets the story; every read path instead asks `connectedDemoMaterializedFor`, which answers from the board row. So turning the flag off stops new demos and never strands a student already building one. If a demo story looks unverified or unpaid, check that the `STORY-900` row exists before touching the env var: the row, not the flag, is what the verifier and the pricing follow |
| `productDemoFlag.ts` | I/O | Who gets STORY-950, and who keeps it. Same shape as `connectedDemoFlag.ts` and deliberately a parallel module rather than a shared helper, because two is not yet three. `productDemoEnabledFor` reads `SBP_PRODUCT_DEMO` (off / all / CSV of enrollment ids) and governs only whether a NEW build gets the story; every read path asks `productDemoMaterializedFor`, which answers from the board row, so turning the flag off never strands a student already building one. Two lookups, not one: the strict variant THROWS instead of answering false, for callers whose answer latches — a wrong false there marks a build complete with this story unverified, permanently |
| `threeSurfaceFlag.ts` | pure | Whether STORY-000 is written in the one-row three-surface shape. NOT a feature gate — a SHAPE gate on a story 82 projects already carry and 37 have completed. STORY-000's columns are drift-compared against each stored row and the backfill rewrites whatever drifts, so flipping this unconditionally would rewrite the prompt under 37 finished students. `off` is today's three-row shape byte for byte. It has no materialized-row lookup, unlike the other two flags, because every project has a STORY-000 row either way and a row is not evidence of a shape |
| `threeSurfaceShape.ts` | I/O | Whether THIS project's STORY-000 row already describes all three surfaces, answered by comparing the row's stored criteria against the composed nineteen. The READ-side companion to `threeSurfaceFlag.ts`, which answers only the WRITE question. It exists because without it `storyPoints.ts`, `buildVerificationService.ts` and `milestoneService.ts` all called `planStorySpecs` with three arguments, so `threeSurfaces` defaulted false in every production path — and with the flag on that graded a nineteen-criterion board row against the old five (a student who built the Command Center alone would have STORY-000 verified with neither demo written) while dividing the budget by the row count instead of the unit count (53 paid where three rows paid 141). Reading the env flag here instead would orphan every row already written in the new shape the moment the rollout narrowed, which is `connectedDemoFlag.ts`'s lesson one feature further on. The comparison is exact and ordered: a drifted row answers false, which grades and prices exactly as today while the backfill brings it back into step |
| `rolloutFlag.ts` | pure | The one parser for off / all / CSV-of-enrollment-ids, lifted when the third flag arrived exactly as `productDemoFlag.ts`'s header said it would be. `connectedDemoFlag.ts` deliberately still holds its own copy because it gates 10 live student rows and rewiring a shipped gate to tidy a duplication is the worse trade. Note that `true`, `on`, `1` and `yes` all mean OFF: a gate whose spelling can be guessed wrong in the permissive direction opens by accident |
| `legacySurfaceRows.ts` | I/O | STORY-900 and STORY-950 as their own board rows, moved here (not rewritten) when `materializeTasks.ts` hit 530 lines against a 500-line ceiling. They are the right piece to lift because a three-surface build is the one thing that does not create them. When that shape is on, this function creates nothing AND touches nothing: the 10 existing STORY-900 rows, 4 of them complete, are simply never visited again. No update, no delete, no migration |
| `demoLinkDirectory.ts` | I/O | Every live project's demo state for the admin Factory Command Center panel: `published`, `generated` (built, not shared) or `none`. A `url` comes back ONLY for a published demo, and the unpublished token is withheld by the SQL rather than filtered afterwards, so a broken link cannot be rendered. `event_count` is counted in Postgres with `jsonb_array_length`, guarded by `jsonb_typeof`, so hundreds of specs never enter the process |
| `demoSpec/publishReview.ts` | pure | WHAT THIS DEMO SAYS IN PUBLIC, held against what the client actually said. Exists because `contentPolicy` is blind on the path that serves enterprise clients: measured on 2026-12-06, its only live needle there is our own `organization_name`, because `buildProjectRow` takes that column from the HOLDING enrollment and a client's demo project is owned by `PLATFORM_BUILD_CLIENT_ENROLLMENT`, while the client's brief lives in `enterprise_intakes` and the understanding record, which the policy never reads. Making the brief another set of needles was considered and rejected: a demo built FROM a brief shares its vocabulary by construction, so needling the brief refuses the legitimate demo along with the leak, which is how a guard teaches people to route around it. So this refuses NOTHING. It finds literal reuse (runs of 5+ shared words, needing 2+ content words so function-word runs like "and then it goes to" are not reported) and puts the demo's own prose in front of the person publishing. The load-bearing field is `compared`, which is false both when overlaps were found AND when there was nothing to compare, so a review that could not run can never be rendered as a pass: the failure it prevents is a missing check reading as a green light. A mutation pass of 12 is clean; the twelfth deleted a maximality check that turned out to be dead code (the containment filter already dropped prefixes) and the check was removed rather than kept with a comment |
| `demoPublishReviewService.ts` | I/O | Assembles that review for one project, READ ONLY: it adopts, publishes and stores nothing, so opening the review never changes what is served. Reads the spec from `projects.demo_spec` when stored and otherwise from the active `demo` build artifact, because before the first publish there is no stored spec yet. Joins to the client's statements the OPPOSITE way from `clientDemo.projectOf` (which goes understanding to project): a record points at its project through `build_handoff.project_id` or, on older rows, `scope.build.project_id`, and BOTH are checked because missing the older shape would report "no statements" and look like a clean result. Calls `connectedDemoShareService.authorizeProjectForDemo` rather than repeating the 404-versus-403 rule, because an auth rule with two implementations is an auth rule that will drift |
| `demoSpec/contentPolicy.ts` | pure | The WRITE-boundary check keeping restricted `projects` fields out of a spec. It is at the write boundary, not the response boundary, because the spec is embedded in the served page: every value in it is readable by anyone holding the demo link, whether or not a screen renders it |
| `demoShape/operatingModel.ts` | pure | What KIND of business this is, and the proof. Carries the closed vocabulary of eight operating models and `validateOperatingModel`, which resolves every evidence citation against the spec's own entities and fields. It exists because every demo used to come out as the same app with different nouns: the engine knew six screen types and the generator emitted the same five of them whatever the business, so a dispatch operation, a clinic and a loan book all rendered alike. The rule that makes it honest is that a claimed shape is paid for with evidence the spec already carries, so claiming `dispatch` for records with no time is refused with the reason rather than rendering a map of nothing to a client. The vocabulary is closed on purpose: an unknown kind has no archetype in the engine and would silently fall back to tables, which is the defect it was written to end, so adding a kind means adding its evidence rule and its archetype together |
| `demoShape/attentionModel.ts` | pure | HOW THE PEOPLE HERE WATCH THE AGENTS, and what makes that claim checkable. Carries the closed vocabulary of six attention models (wallboard, gate, ledger, companion, sentinel, chronicle), the fourteen behavioral signals they are paid for with, and `validateAttentionModel`. It sits beside `operatingModel.ts` because that one says what shape the WORK is and this one says what shape the WATCHING is, and only the second answers the question a demo exists to answer. It is the thing the design layer derives from: the engine has 28 design tokens and exactly one varies per business, so every demo so far has come out in the same faces at the same scale, and the screens following the business changed the furniture without changing the room. The bar here is deliberately higher than its sibling's: evidence is a set of SIGNALS rather than paths, and the validator recomputes every one from the spec's own events rather than taking the claim's word for it, so a spec cannot claim `gate` because somebody wrote "approvals" in a sentence. Signals come from the EVENTS and from nothing else, because `DemoSpecSchema` is closed and has no `agents` key: a validator reading an agent roster reads a field the parse already threw away, which is the same trap that bit `kit_version` |
| `demoShape/designTokens.ts` | pure | THE DESIGN A SPEC MAY ASK FOR, and the values it may ask for it in. Carries the closed vocabulary of the 28 custom properties the engine's stylesheet actually defines, the closed set of typeface stacks, `validateDesign` and `resolveDesign`. This is the layer `attentionModel.ts` finally reaches: that one says what shape the watching is, and this turns it into a room that looks different. Measured before it landed, the published route had 28 tokens and ZERO varying per business, not one: `app.accent` was written by the scaffold, instructed by the platform build prompt and read by the engine's `boot()`, but was never declared in the closed `DemoSpecSchema`, so Zod stripped it and the store persisted a spec without it. The color was right in the student's folder and in `standalone.html`, which never meet the contract, and was the engine default on every link anyone shared. Both halves of the vocabulary are closed because a spec is untrusted input and a custom property is substituted wherever `var()` appears, so an open name-to-string map would be a stylesheet injection point with a feature's name on it. A typeface is chosen BY NAME from this repo's own table, never given as a stack, so no font bytes, network request or license enters the kit |
| `demoShape/designArchetypes.ts` | pure | THE ROOMS THEMSELVES, and the reasons each one is the way it is. Carries three complete 28-token palettes, one per attention model that has a room yet (wallboard, gate, chronicle), each with a written reason per token group that names what it REJECTED, plus `designForAttention`, the contrast math and the pairs the engine actually puts next to each other. `designTokens.ts` says what a spec may ask for; this says what the engine gives a spec that asked for nothing, which is the case every published demo is in. Two properties are proven here rather than asserted, because both had been asserted and were false: the rooms DIFFER, measured as differing token groups rather than differing tokens (a palette nudged one shade would score high on tokens while reading as the same room), and they are LEGIBLE, computed WCAG-style from the hex values on all ten adjacent pairs. The three unhoused models return null and fall back to the engine's own look rather than the nearest room, which is the whole point: dressing a ledger as a wallboard because wallboard is closest would produce a demo that looks decided when it was guessed, and that is the thing this ladder exists to end. An archetype is a DEFAULT and never an override: `demoRender.ts` drops the earned room entirely the moment a spec states its own design, because half an archetype is a room nobody designed |
| `demoShape/designContrast.ts` | pure | IS THIS PALETTE ACTUALLY LEGIBLE, computed rather than claimed. Carries WCAG relative luminance, `contrastRatio`, the AA bar, the ten foreground/background pairs the engine really does put next to each other, and `contrastFailures`, which returns the failing pairs with their ratios instead of a boolean. It left `designArchetypes.ts` when that file was about to take three more rooms and cross the 500-line ceiling, and the split was more than arithmetic: the registers need the same math and have nothing to do with archetypes, which is the usual sign a third module was missing. The pairs are the ones the STYLESHEET creates, not every pair that could be formed, because a palette checked against all 650 combinations fails on pairs no reader ever sees and the easiest way to make that green again is to loosen the bar. The channel weights are load bearing and were nearly never checked: replacing WCAG's 0.2126 / 0.7152 / 0.0722 with a flat average passed every test the archetypes had, black-on-white is 21 and white-on-white is 1 included, because black, white and gray have equal channels and cannot tell the formulas apart. The tests now assert the three primaries on white, which separate them, and any edit to `luminance` that breaks those is changing the meaning of every legibility claim downstream |
| `demoShape/designRegisters.ts` | pure | WHAT TRADE THIS IS, and what the spec has to show to claim one. Carries the closed vocabulary of eight registers (clinical, civic, industrial, financial, legal, logistics, hospitality, field), each with a marker vocabulary, the seven tokens it may set, and `validateRegister`. This exists because the archetypes alone were not enough: a dental practice and an airline ground crew are both watched from a wallboard, and under `designArchetypes.ts` by itself the two demos come out identical. A register owns both typefaces, the accent family and the chart series and NOTHING else, because those are what a reader registers as "what kind of place is this" before reading a word, while surfaces, text weights and status tones encode how the room BEHAVES, which is the archetype's subject. That split is also what keeps distinctness measurable: two registers on one archetype differ in three token groups (type, brand, chart) while two archetypes under one register differ in four (surface, text, status, and chart again), because chart and brand are each split down the middle on purpose, the register owning the chart series and the accent family while the room keeps the grid, the now-line, the chart text and the `demo` badge, which is the platform's mark rather than the business's; had the register owned one group fewer a dental wallboard and a freight wallboard would have scored as the same room. The proof is recomputed from the spec's own entity and screen KEYS, policy refs and action names, evidence and side-effect refs, and the persona role plus descriptor; the claim's own `evidence` prose is never read to decide anything. Four evidence sources were specified and only three exist in the contract: "the systems it plugs into" is not a declared field, so this reads `evidence_refs` and `side_effects`, where a system name actually lands, and says so rather than silently reading a field the parse already threw away, which is the mistake that has now cost this pipeline four times. The bar is two distinct markers across two distinct sources, because one word in one place is a coincidence and a repeated noun would clear any plain count. It only ever VERIFIES a stated claim; choosing one is `demoShape/designChoice.ts`'s job, and that separation is deliberate, because the bar and the pick are different decisions and only the bar belongs next to the vocabulary |
| `demoShape/designChoice.ts` | pure | WHICH room and WHICH trade a spec has earned when it states neither. Exists because of a measurement rather than a theory: on 4 Dec 2026 the live database held five published demo specs and ZERO stated an `attention_model`, a `register`, a `design` or an `accent`, so D1 through D3 were merged, live, and dressing nothing, because `scaffold-demo-spec.mjs` emits `operating_model` and stops and the brief never asks for an attention claim. The half that checks a claim was built and the half that supplies one was not. It lowers NO bar: a room is reachable only when every signal its rule requires is recomputed true by `computeSignals`, and a trade only at two markers across two sources, exactly as `validateRegister` demands. A stated claim still beats a derived one. The tie-break is the part worth reading: ties are ordinary, since a stream with autonomous agents, no approvals and few human actions satisfies wallboard and sentinel at once, so refusing on a tie would mean the engine default and therefore the sameness being fixed. A requirement resting on an ABSENCE (`no_approvals`, `human_rarely_acts`) never beats one resting on a presence, then `TIE_BREAK_ORDER` settles the rest by how directly the person is implicated; `all_reversible` is deliberately NOT an absence, since every event positively asserted it. Trades rank on marker count, then source count, then vocabulary order, because a trade's evidence is already a count and needs no judgment encoded. Every choice records what it beat and why, so D6 can show its working |
| `demoShape/designDistinctness.ts` | pure | WHETHER TWO DEMOS ACTUALLY LOOK DIFFERENT, which is the measurement every rung before it was missing. D1 through D4 each proved a demo COULD look different and not one of them could tell whether any two did, which is exactly how the sameness survived four merged tickets and a production deploy: a system passes every test about its pieces while producing one look. It also OWNS the precedence that used to sit inline in `demoRender.ts`, and the renderer now calls `resolveLook`, because a gate that reimplements the renderer's precedence measures a copy, and the copy drifts in the one direction that hides the bug, since whoever edits the renderer is not whoever maintains the gate. The order is stated design, then accent, then register, then archetype; a stated design drops BOTH inferred layers whole rather than merging over them, because a half-dressed room is one nobody designed, while a stated accent survives an inferred room so an inference never overrules the one lever that was real before any of this shipped. The bar is FOUR of six token groups, not a count of differing tokens: a palette nudged by one shade scores high on tokens and reads as the same room, and four is specifically a bar a one-axis change cannot clear, since two trades in one room differ in three groups (type, brand, chart) and two rooms under one trade in four. So it demands that two plans differ in BOTH how the work is watched and what trade it is, which is what "a different business" means. `derive: false` reproduces the engine as it behaved before the chooser and scores ZERO on the same corpus, which is the evidence the gate can fail at all; a gate written after a fix, which passes, is indistinguishable from a gate that asserts nothing |
| `demoShape/designRationale.ts` | pure | WHY THIS DESIGN, in reasons a reader can disagree with. Answers Ali's request of 4 Dec ("make the system justify their design instead of accepting everything, I want at least 25 reasons") and is deliberately NOT a model writing paragraphs at render time: every reason is assembled from evidence recorded when the decision was made, which is the only way "the evidence must resolve" is checkable rather than hoped for. Each reason carries four checked fields, a decision, a because, an `instead_of` and an `evidence`, and the five ANTI_THEATER rules are the substance of the module rather than the counting: it must name what it rejected (a reason that rejects nothing is a description), cite a locator a reader can follow (a closed set of forms, a dotted spec path, a bracketed path, a signal name, a skip reason, or a measurement, because the first version was a heuristic that passed "version 1." and refused `no_candidate_data: no enum field`), not repeat itself WITHIN a page (scoped per page on purpose, since the room's eight arguments are true of every page and forbidding that across scopes would forbid the truth, while a page padding itself is the cheapest way to pass a quota), be about something the page draws, and avoid a closed list of empty phrases. Run against the generator's own output it reported THIRTEEN instances of padding in code written to pass it, and every one was a real defect fixed rather than exempted. The counting is where it departs from the request, measured rather than asserted: 25 overall is met (43 on a rich spec, 30 on a thin one) and 3 per drawn component is met, but 25 per data page is not reachable (12 on an eight-field table, 6 on a three-field one) because a data page's decisions ARE its columns, so the count is a function of how many fields the business declared and a quota of 25 would fail a simple business for being simple; the two generated trust screens measure 4 and 1 because `who-does-what` draws one block and `rules` draws none. Per-page COMPLETENESS replaces the per-page count, every column justified or the gate fails, which is unpaddable where a count is not and scales with the spec; `ASKED_BUT_NOT_REACHABLE` keeps both original numbers in the code so the gap is visible, and the run's escalation.json carries the decision to Ali. Wiring the gate into `connectedDemoStore` then split the bar in two, and the split is the module's most load-bearing idea: it refused 27 existing tests at once, one of which was not a shape double but a spec the REAL generator produced from a one-table data model, scoring TEN against a floor of 25. A volume floor on a write path refuses to generate a demo for a simple business BECAUSE it is simple, the same mistake the per-page count was already dropped for, one level deeper in. So `volumeShortfalls` (at least N) is held only by `rationaleProblems`, which is what CI holds the engine to against fixtures that do not change, where the count measures OUR capacity to argue; `completenessShortfalls` (every X) is what `rationaleDefects` adds to the theater rules, and that is the bar the write path enforces, because it asks for a constant SHARE of the work rather than a constant amount, so a one-table demo and a fifty-column demo are held to the same standard and neither is punished for its size. A rule added to the wrong half fails a test that asserts the partition as a property rather than a list. `RATIONALE_ENFORCED` is the kill switch, documented with what flipping it costs, because a gate on a write path that needs a deploy to disable is a gate that will one day be why nobody can ship. Shortfalls fail the BUILD and never a published demo: breaking a client's live link to enforce our own promise would be charging them for our standards |
| `demoVisual/demoRecap.ts` | pure | THE STORY the demo opens with, three beats in one paragraph, assembled from the event stream. Answers the other half of Ali's 4 Dec note ("the human side has to be about story telling"): the rest of the engine DRAWS the operation and nothing told a reader what happened in it, so a person opening a demo met tiles and tables and had to assemble the narrative themselves, which they will not do for a tool they are evaluating in ninety seconds. The beats are what arrived, what a person decided, and what went wrong and what happened next, in that order, because that is the shape of the product's own claim: the agent carries the volume, the person carries the judgment, and the failures have somewhere to go. It is DERIVED and never stated, which is the decision that matters most here. A `story` field would have been easier and would have reached nothing, because five demos are already published and their specs are frozen in `projects.demo_spec`; a derived recap reaches all five the moment the engine ships, since the engine is composed at build time and the spec is read at load, so nothing is regenerated and nobody re-approves a link they already shared. It also keeps the door the rest of the ladder spent a week closing: `attention_model` and `register` both arrived as prose claims and both must now be re-derived before the engine acts on them, and a story is the most persuasive claim on a page, so it gets the strictest treatment rather than an exemption for being prose. Bounded three ways. A FLOOR: under 4 events, or with fewer than 2 beats that have something to say, there is no recap at all, not a shorter one, because padding beats out of nothing is the theater `designRationale` refuses one directory over and worse here, as a reader believes a sentence in a way they do not believe a tile. A CEILING of 420 characters, dropping the last beat rather than truncating mid-clause. And PROVENANCE: every figure records where a reader can recount it, `unprovenNumerals` re-reads the FINISHED PROSE and reports any numeral no figure accounts for, and `safeDemoRecap`, which is what the engine calls, returns null rather than a paragraph carrying one. That last check reads the output and not the inputs on purpose: checking the inputs proves the counting was right, and only checking the output proves the sentence says what the counting found, which is where the two come apart the moment somebody edits a template. Digits inside a business's own label are allowed and recorded as `quoted`, because a clinic called "Suite 24" puts a 24 in the prose this module did not compute, and flagging it would make the check unusable by exactly the clients most likely to have one. Inlined into the engine by `scripts/lib/inlineVisualRules.js` and compared browser-against-Node on every fixture, so the cover a reader quotes back is the one the tests verified |
| `demoSpec/strippedKeys.ts` | pure | CLOSES THE SILENT-STRIPPING CLASS: compares the producer's raw spec against the parsed one and names every key the parse removed. Every object in `DemoSpecSchema` is a closed Zod object, a closed Zod object STRIPS what it does not declare rather than complaining, and `persistConnectedDemoSpec` stores the parsed value, so a producer writing an undeclared field got no error, no warning and no field. Four instances over several months, each found weeks late by somebody noticing a page looked wrong: `app.accent` (the color was right in the student's folder and on standalone.html, which read the spec off disk and never met the schema, so the claim "28 tokens, one of which varies per business" was generous: on a published demo ZERO varied), `source` (the strip rendered "plan v undefined"), `kit_version`, and the agent roster. Four instances of one mechanism is a missing check, not bad luck. On its FIRST live run the check found EIGHT keys the shipped scaffold was still losing: `agents`, `people`, `guardrails`, `systems`, `coverage`, `app.clock`, `app.command_center_href` and `app.log`. All eight were read by the engine, so two whole screens of every platform-built demo were blank (`roster` draws agents and people, `rules` draws guardrails, systems and coverage) and the activity feed never moved (`logEvent` returns at its first line without `app.log`). `DEMO_SPEC_CONTRACT.md` had described all eight as part of the spec the whole time: the document, the producer and the engine agreed, and the only layer that actually decided disagreed silently. Two earlier diagnoses were wrong because of it, and both are corrected in the code: the visual audit's G8 failure on all ten screens was recorded as "no app.command_center_href in the live spec", true but caused here (the scaffold writes `../index.html` every time), and the justification gate recorded `who-does-what` and `rules` as "generated stubs" drawing one block and none, when their content was being deleted on the way to the database. A fix had even been applied to the roster's EMPTY STATE WORDING, which is the most expensive form of this defect: patching the symptom makes the symptom look intentional. Added keys are ignored (a Zod `.default()` legitimately adds, and a check that complained about defaults would be switched off within a week and rightly), changed values are ignored (a transform is a declared intention, a strip is an accident), and an `undefined` raw value is not a loss because nobody could have seen it. A refusal rather than a log line, because all four cases were already observable in the stored JSON and nobody was reading the stored JSON; a warning goes where nobody was looking, and a refusal goes to whoever is running the build while they are running it. The scaffold's output is now asserted to lose nothing in `demoKitScaffoldContract.test.ts`, which is the one line that would have caught all four. `STRIPPING_REFUSED` is the kill switch, and flipping it brings the whole class back |
| `demoSpec/sampleTension.ts` | pure | DOES THE SAMPLE REACH THE LINES THE SPEC DRAWS? Both real client demos were read field by field on 6 December 2026 to settle whether the brief's ceiling rule was being ignored. It was not: of 141 fields, 3 stated a ceiling and that was the CORRECT number, because the other 138 are money, counters, lengths and baselines and none of those has a limit. The diagnosis that had to be withdrawn is worth keeping, since it was reached from a ratio and would have been acted on: "the producer follows the brief two percent of the time" was a count that looked damning and a conclusion that was wrong, and only reading the fields one at a time showed it. The band still had no "how many are late" figure on either demo, and the rows were why. Millwork states twenty minutes for a first draft and every sample quote lands under it, so `rowsPastLimit` counts nothing, the tile is correctly dropped and the funnel loses nothing at any stage: a quiet morning at a system built to catch the other kind. So the brief now asks for a sample that crosses its own stated lines and this reports every ceiling the rows never approach. It calls `rowsPastLimit` rather than restating the rule, because the finding's whole warrant is that it predicts the tile, and a row sitting exactly ON the line is where a restatement would drift (`over` is strictly greater, so the sample is still flat and the finding still fires). A FINDING and never a refusal, recorded at the upload door beside the other two: a flat sample is a weak demo, not a false one, and `uploadContract`'s standing position is that throwing away a paid-for build over a chart is the worse trade. One exemption, found by running the check against the real Pay Application spec rather than against fixtures: a percentage capped at 100 is the SCALE the number is drawn on, not a promise anybody can break, and the first run told that spec to put a row over 100 percent complete, which is a check whose purpose is to stop invented data demanding some. A percentage capped at 80 is a real line and still earns the finding. Where the two cannot be told apart it says nothing, because a quality finding that is sometimes wrong is worse than one that is sometimes quiet |
| `demoScaffold/shapeToScreens.ts` | pure | Turns the operating-model claim into the SCREENS. The lead screen is the business's own question: a coverage business opens on the calendar, a staged business on the board, a decision business on the queue. Four of the eight models have no archetype in the engine yet and fall back to a list while recording the reason in `notes`, so a demo that could not be drawn properly can be told from one that was never meant to be; a silent fallback to tables is the defect this exists to end. The trust screens stay on every demo because they are the product's promise rather than the business's workflow, but the navigation groups are named after the work instead of Work, Records and System. WIRED into `scaffold-demo-spec.mjs`, which reads `operating_model` from the plan, resolves its evidence against the data model, and shapes the screens around it; a plan that states nothing still gets the old skeleton and the tool prints `shape: NOT applied` with the reason, because a silent fallback is the thing being fixed. Emitted to the kit as `scaffold-shape-to-screens.mjs` from these same bytes the way `scaffold-demo-events.mjs` already is, so the student scaffold and the platform cannot drift, and `SHAPE_KINDS` is checked against `OPERATING_MODELS` by a test so the one unavoidable copy of the vocabulary cannot either |
| `commandCenterTabs.ts` | pure | The ten tab specs inside the STORY-000 prompt: Source, honesty rules, and "What good looks like" per tab (release track, enforcement matrix, data flow, agent workflow, Gantt, traceability matrix, ER diagram). Split out of `commandCenterStory.ts` when the ShiftFill run produced a correct but shallow Command Center; richness is added beside the honesty rules, never instead of them |
| `commandCenterAgentsTab.ts` | pure | The AI agents tab, split from `commandCenterTabs.ts` at the 500-line ceiling. Shows approval gates, hard rules, and an agent that "waits for a person" with no named gate as an open question rather than an empty queue. `workflowArrows` folds hand-offs into one arrow per agent pair and `fanOuts` names agents feeding 3+, so the diagram brief can demand labels that never overlap (ShiftFill v5). The card brief demands labels above values (or a value column at least half the card), no mid-word breaks, and badges inside the card (ShiftFill v5b). Inputs no agent produces (`planDocumentInsights.unproducedInputs`, same name rule as `handoffsFor`) are listed as questions for the student, shown as a marker on the agent's node and never as an invented arrow (ShiftFill v7, "Shift acceptance") |
| `commandCenterRoiTab.ts` | pure | Tab 10, potential ROI and time savings, split from `commandCenterTabs.ts` at the 500-line ceiling. States NO return figure of its own: the only two quantities it treats as given are the ones the student stated at intake (volume, under `current_workflow`; today's cost in time, under `pain_points`), and every other input is a what-if control the reader moves and owns. Prevents the failure `buildPreviewService.ts` already embodies, where `roi_pct` and `manual_annual_cost` are produced by asking a model to make them 'reflect hiring 8-15 FTEs' with hardcoded fallbacks behind them, which `frontend/src/config/v2Lab.ts` and `caseStudyPublishClaimScan.ts` both forbid shipping. `humanTouch` counts `workspace` / `headless` / unstated stories as three separate bands so an unanswered story is never counted as automated (1,313 of 1,875 published stories carried no answer on 2026-12-09), and `reviewLoad` counts a gate named by two agents once, because it is one human decision. Because this tab reads `workspace`, a plan whose workspace answers change now re-renders STORY-000.md, which `planDocSections.references.test.ts` records deliberately |
| `commandCenterTabContext.ts` | pure | The context every tab section reads (`TabContext`) and the shared line helpers. No logic; if a tab reads the wrong roster, check how `commandCenterTabSections` builds this |
| `materializeTasks.ts` | I/O | Plan → `student_task_lists` + `student_tasks`, one transaction |
| `addStoryService.ts` | I/O | A student adds one story to a PUBLISHED build. Builds the revision (next `STORY-nnn` plus a `should` requirement it fulfils, so `dangling_requirement` never fires), gates it, saves it as the next draft, and hands it to `publishBuild` — the same path as the first publish, so the repo render and materialisation are inherited. Add only: editing a story's acceptance lines rewrites the verification contract. Nothing is written before the gate passes; a plan that predates a blocking rule is refused as `PlanPredatesGate`, not blamed on the student |
| `buildStoryPrompt.ts` | pure | The Claude Code prompt stored on each task's `build` column |
| `taskExecutionMode.ts` | pure | The AI-or-human call written onto `student_tasks.execution_mode` at materialize time, derived from the owning agent's `autonomy_level`. Prevents the failure where the plan knew whether an agent acted alone or waited for a person and the ROW did not, so the served project-tree payload carried null for every SBP task. Returns `null`, not `'human'`, when the plan was never agent-scoped: 'nobody has decided' and 'a person does it' are different facts and writing the second would assert it about every story on the 1,300-odd plans that predate scoping. Does NOT write the eleven factory allocation columns, which `StudentTask.ts:65-68` reserves for the factory's own vocabulary |
| `renderDocs.ts` | pure | The ~16-19 file document set + the path allowlist. The ORCHESTRATOR only since 2026-10-09: it assembles and hashes the set and owns the allowlist; the individual documents moved to `planDocSections.ts` when this file passed the 500-line ceiling |
| `planDocSections.ts` | pure | The individual documents `renderDocs` assembles — REQUIREMENTS.md, STORIES.md, each `stories/STORY-nnn.md`, TRACEABILITY.md and the student's CLAUDE.md body. Split out of `renderDocs.ts` (2026-10-09) because that file hit 554 lines and CLAUDE.md requires a split before the next addition. The dependency runs one way: this module declares the single context field it reads (`repoUrl`) rather than importing `RenderContext` back, so there is no circular import |
| `repoWriter.ts` | I/O | One GitHub commit, content-hash idempotent, allowlist enforced by throwing. Two co-owned files are merged rather than replaced: `CLAUDE.md` via `spliceManagedBlock`, `.colaberry/progress.json` via `mergeProgressFile` (#1463) |
| `managedBlock.ts` | pure | The delimited block inside the student's CLAUDE.md |
| `verification/progressContract.ts` | pure | `.colaberry/progress.json` — Zod schema, render, parse, and the merge that keeps the agent's `passed` flags across a republish |
| `verification/repoProgressReader.ts` | I/O | The read half: the progress file and the pushed commits, out of GitHub |
| `verification/verifyDecision.ts` | pure | Per story: verified / submitted / in_progress / not_started, plus why not |
| `verification/buildVerificationService.ts` | I/O | The loop end to end — writes `verification_json`, calls `markTaskVerifiedComplete`. Called from `POST /api/portal/workspace/repo/sync` |
| `verification/proposalStorySpecs.ts` | I/O | Gov boards only: the P1-P7 proposal stories the verifier judges, built from the board rows' own criteria. Judged OUTSIDE the pay list, so they complete but award nothing and never move the budget rate. P8 (mark submitted) is Ali's and is never judged from the repo. Before it existed no P story could verify at all, which locked the whole R1 ladder (TxDOT DebtBook, 2026-12-11). Fail-soft: a lookup error judges no P stories and logs `proposal_story_specs_lookup_failed` |
| `boundedQueue.ts` | I/O | Concurrency ceiling for generation |
| `workspaceRepo.ts` | I/O | `repoForProject(projectId)` — the single repo lookup shared by the HTTP publish route and auto-publish, extracted in #1462 so the two paths cannot drift. Returns null (never throws) when unprovisioned, which is currently **always** |

Schema: `backend/src/db/ensureSbpSchema.ts`, called once at boot from `server.ts:2422`,
**after** `ensureStudentTaskMergeSchema()` (2406) because it ALTERs `student_tasks`.

Routes: `backend/src/routes/sbpRoutes.ts`, mounted path-less at
`participantRoutes.ts:422`, itself mounted path-less at `server.ts:106`. The paths in
that file are already absolute.

Frontend: `frontend/src/services/sbpApi.ts` (typed-result client, never throws),
`frontend/src/pages/portal/projects/ProjectsPage.tsx` (`handleCreate`),
`ProjectWizard.tsx` (the interview), `projectsStore.ts` (localStorage),
`projectSync.ts` (mirror), `projectHydrate.ts` (reconcile).

---


### The rest of the map — added 2026-09-09

The table above covers the generate-and-publish spine. It described 34 of the 64 modules
in `services/sbp/`. These are the other 30, which is where most of the last six weeks of
work went: connecting a repository, reading it back, and deciding whether a story is done.

Descriptions are each module's own opening line, not a paraphrase, so this table cannot
drift into wishful thinking about what a module does.

#### `repoConnect/` — getting to a repository the student already has

| File | Pure? | What it owns |
|---|---|---|
| `repoConnectService.ts` | I/O | Connect a project to the repo the student **already has**. Not a repo the platform creates |
| `repoReference.ts` | pure | Turn whatever a student pastes into `{ owner, repo }`, or say why it cannot |
| `connectChallenge.ts` | I/O | Proof that the student can actually PUSH to the repo they named. A read succeeding proves nothing about write |
| `connectionAccess.ts` | pure | What the PLATFORM may do with one `github_connections` row |
| `connectErrors.ts` | pure | The classified failure vocabulary of the connect step |
| `githubRepoClient.ts` | I/O | The GitHub read boundary for connect |
| `repoInvitations.ts` | I/O | Accept the collaborator invitations students send us |
| `webhookSecretService.ts` | I/O | One webhook secret per student repo |
| `webhookSetupService.ts` | I/O | Everything a student needs to register their own push webhook |
| `pagesUrlService.ts` | I/O | Where a student's Command Center is actually published |

#### `verification/` — deciding whether a story is done

This subtree is the half that had never run in production when the runbook was last
written. It has now: **178 tasks carry `verified_at`.**

| File | Pure? | What it owns |
|---|---|---|
| `githubPushVerification.ts` | I/O | Turn a GitHub push into a story verification pass |
| `criterionIdentity.ts` | pure | When two sentences are the SAME acceptance criterion. An agent that invents a criterion matches nothing and is discarded rather than counted |
| `criterionPaths.ts` | pure | A criterion that NAMES a repo path requires that path to exist |
| `verificationLatch.ts` | pure | The rule that keeps a verified story verified. A later sync must not un-verify accepted work |
| `studentProgressMerge.ts` | pure | `mergeProgressFile`, made safe to hand to a student |
| `storyVerificationRead.ts` | I/O | The one story the workspace page has open |
| `rejectedClaimsSignal.ts` | I/O | Making `rejected_claims` reach a human, instead of resting in a column |
| `storyPoints.ts` | I/O | ONE answer to "what is a story worth": the `project_story_verified` budget split across the plan's stories + STORY-000. The verifier judges and pays from it; the project tree and the Today tile show it. Priced in one place so the number a student sees before building is the number paid after verification (2026-09-11). `taskPointsForProject()` merges these with the prep prices below into the one map every surface reads |
| `prepPoints.ts` | I/O | What a demo-prep task (`PREP-1…6`) pays: flat rates from `points_config` `demo` (PREP-1…5) and `presentation` (PREP-6), not from the story budget — there are always six prep tasks, so a flat rate is the honest one. A missing or zero row leaves its tasks unpriced (no badge, never "0 pts"). The completion path for these lives outside this directory in `services/projects/demoEvidenceService.ts` — student-submitted evidence for PREP-1…5, staff mark for Demo Day (2026-09-14) |

#### Command Center, documents, and the rest

| File | Pure? | What it owns |
|---|---|---|
| `commandCenterLocation.ts` | pure | WHERE the Command Center lives in a student's repo |
| `commandCenterProgressTemplate.ts` | pure | The `.colaberry/progress.json` template handed over in STORY-000 |
| `commandCenterTaskColumns.ts` | pure | The STORY-000 task-row columns that MUST move together |
| `planDocument.ts` | pure | `.colaberry/plan.json`, the file the Command Center reads at runtime. See H-13: generated by us, owned by them |
| `planDocumentInsights.ts` | pure | The `derived` fields that make a Command Center rich: `understanding` (the student's intake truth, quoted, with standing and the unanswered questions), `handoffs` (agent A's output is agent B's input, exact names only) and `artifacts` (every named thing agents move). Canonically sorted, no clock, so plan.json never churns |
| `studentProgressFile.ts` | pure | The commit the platform cannot make, handed over as a file |
| `progressContract.ts` | pure | The shape both sides of `progress.json` agree on |
| `studentDataContract.ts` | pure | `docs/DATA_CONTRACT.md`, the field-by-field spec shipped into the repo |
| `buildProgressSnapshot.ts` | pure | The server's view of a build, shaped for mirroring |
| `refreshRepoDocuments.ts` | I/O | Re-write the student's data files after a sync |
| `govPlanForSync.ts` | I/O | Publishes a **gov** build's plan on the sync path, before `refreshRepoDocuments` reads it. A gov plan is otherwise published only when the gov cockpit view opens (`ensureGovBuildPlanPublished` from `getStudentGovProjectView`), so a gov student who connected a repo, granted push, and clicked "Sync from GitHub" got `no_plan` forever: `build_plans` stayed empty and nothing was ever written to the repo. Gated to `project_variables.kind === 'gov'` (regular SBP builds also carry STORY tasks, so an unconditional publish would fabricate a gov plan for a non-gov project), idempotent, best-effort (never throws). Found diagnosing a live gov intern whose repo stayed empty after Sync (2026-10-28) |
| `docsBundle.ts` | pure | The same rendered document set, as a file the student downloads |
| `zipArchive.ts` | pure | A minimal, dependency-free ZIP writer |
| `skillInference.ts` | pure | The ten architecture skills, inferred from what was COMMITTED |
| `scheduleForEnrollment.ts` | I/O | Real cohort dates for one student's build |
| `scheduleFromBoard.ts` | pure core + I/O loader | A **gov** build's `plan.json` dates, read back FROM the board. `scheduleForEnrollment` is the cohort *forward*-scheduler; a gov build's tasks were *back*-scheduled to the submission deadline by `govSyntheticSchedule`, so dating a gov `plan.json` through the cohort scheduler made every release read the same wrong day and disagree with the task table the file is meant to mirror. `scheduleFromBoardTasks` (pure) rebuilds a `Schedule` from the board's own `student_tasks.due_on` (window from the min/max STORY due date, demo day from the last PREP task); `refreshRepoDocuments` calls it for gov builds and falls back to the cohort scheduler (or no dates) when it returns null. Found diagnosing a live gov intern whose synced `plan.json` showed a blank name, no requirements, and every release on one day (2026-10-29) |
| `intakeTruth.ts` | pure | The intake, as project truth. Maps each answer to an `UnderstandingItem` **by its angle**, never by reading the question wording, because a misfiled answer puts a student's words under a heading they did not mean. Only ever writes FACT on `source_message`; an unrecognised angle is reported unmapped rather than filed somewhere plausible. A guided-outline button ("Something arrives", "Flag it for me") is stored as the full sentence (`outlineStatement`), with the whole labelled line as its quote |
| `intakeTruthStore.ts` | I/O | Persists that truth as a `project_understandings` row keyed `(student_intake, projectId)`. **No new column**: `lead_id` is nullable and that pair is already UNIQUE, so a student project needs no migration against a table AI Flotation and CPN also read, and re-running intake updates one row instead of creating a second understanding. Refuses outright when an item carries a human confirmation - see H-13, platform-generated is not platform-owned |
| `intakeReview.ts` | pure | The confirmation gate: what was understood, grouped so a student can tell a fact from an inference, plus `applyCorrection`. **Only a contradiction blocks** - a gate that blocks on "you have not confirmed everything" teaches students to click through it, and then it protects nothing. A recorded unknown is its own group, not a gap, because nobody should have to invent a baseline to continue |
| `intakePreview.ts` | pure | The confirmation gate BEFORE anything is stored. The wizard's review step runs ahead of `startBuild`, which is where the truth row is written, so at the moment a student is asked "is this what you meant" there is no row to show them. Writing the row earlier is the wrong fix (a student who goes back and changes an answer leaves a row that disagrees with what they finally submit); instead this runs the SAME `itemsFromIntake` + `buildIntakeReview` the store will run, so what is shown is exactly what will be written. Served by `POST /api/portal/sbp/intake/preview`, participant-scoped, no DB. Reports unmapped answers as a count rather than hiding them |
| `storyEnrichmentContract.ts` | pure | What a story may say it learned: the Zod shape of `.colaberry/enrichment/<STORY-ID>.json` (fact proposals with **required evidence**, decisions, limitations, demonstration and measurement references), `parseEnrichment` with an error class per failure, and `enrichmentIdempotencyKey`: a hash of the content that could change the truth, so the same file pushed twice or the same delivery retried applies once. No free-form field a conclusion could hide in |
| `enrichmentMerge.ts` | pure | What a story's evidence does to the truth: **additive, deterministic, idempotent, conflict-aware**. Appends what is new as `repo_evidence`; turns a word-for-word matched ASSUMPTION into a FACT and keeps the guess in the item's `history`; files a disagreement with a human-confirmed value as a QUESTION naming both, never a replacement; leaves what is already there alone. Refusals come from the contract (`REPO_EVIDENCE_NEVER_FACT_DIMENSIONS`: a repo cannot establish success, desired outcome or pain) and are reported, never softened. Measurement events never become truth: an outcome is recorded against an approved measurement definition (`projectMeasurement.ts`), never merged from a story's own report of it |
| `storyEnrichmentService.ts` | I/O | Apply one event exactly once: ledger lookup (replay = no-op), read truth, merge, save under **compare-and-set on the revision** with one re-merge on loss, then the ledger receipt (`story_truth_enrichments`, UNIQUE on the key; a race reports `replay`). Merge before receipt on purpose: a crash between them leaves truth updated and a retry finds nothing to change. Never throws |
| `storyEnrichmentReader.ts` | I/O | Lists `.colaberry/enrichment/` on the verified branch (404 = normal), reads each `STORY-NNN.json` (bounded to 60 files, 64KB each, 10s per request), parses, applies. Runs from `githubPushVerification` after story verification and never affects the delivery's outcome. A file whose name and content disagree about the story is skipped |
| `enrichmentPromptBlock.ts` | pure | The one block every story prompt carries (STORY-000 included) telling the agent to write the enrichment file when acceptance passes: exact path, exact shape, evidence per entry, never a business result, contradictions still written (they become questions). `enrichmentPromptBlock.test.ts` holds every story in the pilot plan to it, so a story cannot opt out |
| `storyEnrichmentLedger.ts` | I/O | The read side of `story_truth_enrichments`: rows as written, in arrival order, nothing derived. What a row means for maturity is `caseStudyFoundation`'s decision, made where it can be tested without a database |
| `caseStudyFoundation.ts` | pure | Everything a case study could be built from, in **four sections that cannot be confused**: hypothesis (what the student said), buildEvidence (`repo_evidence` facts plus the per-story ledger), demonstrationEvidence (pointers a story made: a test, a file, a URL), outcomeEvidence (confirmed readings against approved measurement definitions; **was empty by construction** until 2026-11-03, when the type itself said `readonly never[]`). **Maturity is computed, never stored**: `story_hypothesis` by default, `build_record` on a verified story or a merged enrichment, `capability_demonstration` on a verified story plus a demonstration, `operational_result` on a confirmed outcome. **Not reachable from a build alone** is still the rule — an outcome needs a reading somebody took in real use, which is why `impact_case_study` remains unreturnable. `publishable: false` always |
| `caseStudyFoundationLoader.ts` | I/O | Five reads (truth at revision, published plan, enrichment ledger, story progress for the verified count, and the project's measurements) into the pure foundation; null when the intake never ran. `loadCaseStudyFoundationForGate` is the narrow form the Case Study OS publish gate uses: two numbers, maturity and open questions. **Both forms must pass the measurements**, or a project shows one rung on its own page and is refused at publish for another, with nothing to explain the disagreement. The gate rule itself lives in `services/caseStudy/caseStudyPublishMaturityRule.ts` and refuses anything below `operational_result` and anything with a story-raised question unsettled; both no-ops when a record has no linked project |
| `projectMeasurement.ts` | pure | **What counts as an outcome measured in real use** — the rule the entire publish gate turns on. An outcome counts when a reading is CONFIRMED against a definition APPROVED in advance, and neither signature is the author's own. The failure it prevents is the one that was live until 2026-11-03: `operational_result` was unreachable, so the gate refused EVERY case study linked to a student project, and a student who finished a real build could never have one published. All 37 live publication rows are unlinked repo collections for exactly this reason. `direction` is carried for presentation and never consulted when filtering: a measurement that went the wrong way is still an outcome, and a rung that only climbed on good news would be a marketing ladder |
| `projectMeasurementStore.ts` | I/O | Rows for the above, and nothing derived. **Reads fail SOFT and return `[]`**, because `loadCaseStudyFoundation` runs on every read of any project's foundation: a throw here, in the window between merging and the schema running at boot, would take out the foundation for every project on the platform to report that one optional section is empty. **Writes do not fail soft** — losing a measurement somebody recorded, silently, is worse than an error they can see. `approveMeasurementDefinition` and `confirmMeasurementOutcome` carry `LOWER(x) <> LOWER($actor)` in the WHERE so a self-signature returns no row and the caller reports a refusal rather than a constraint violation; the same rule is a CHECK on both tables, because a rule in one caller is a rule until somebody writes a second caller. Operator surface: `scripts/projectMeasurement.ts`, dry-run by default |
| `projectDiscoveryCall.ts` | pure | Whether to place the interview call, and why not. **Five named refusals**: no consent, no number, nothing left to ask, no configured agent, and no intake yet - the phone CONTINUES an interview, it does not open one. Dialling lives in `synthflowService`, which is what makes every refusal testable without a phone |
| `story000Truth.ts` | pure | What Story 000 says the platform understands, **and what it admits it does not**. The unanswered half is not a footnote: a Story 000 listing only what is known reads as complete, and the gap then surfaces as a surprise in week six instead of on day one. Renders nothing at all when there was no intake, rather than an empty heading that reads as something lost |
| `caseStudyHypothesis.ts` | pure | What a case study COULD say before anything has happened. A **projection** recomputed from the truth revision, never stored, so it cannot drift from the truth and there is nothing to publish. Maturity is the constant `story_hypothesis`; achieved results, testimonials, usage and impact are absent from the type rather than empty, so nobody can render a results block over a placeholder |
| `projectDiscoveryCallRequest.ts` | I/O | "Have an AI call me", end to end, **fail-closed by construction**: `decideProjectDiscoveryCall` refuses `no_agent_configured` while `SYNTHFLOW_PROJECT_DISCOVERY_AGENT_ID` is unset, and it is unset everywhere, so the dial branch is unreachable until an operator sets it; `triggerVoiceCall`'s kill switch, `ENABLE_VOICE_CALLS` and API-key guards still apply on top. Consent is recorded to `project_discovery_call_requests` (scoped to the project, **never to `consent_records`**, which the marketing voice gate would read as permission to sell) inside a transaction holding a per-project advisory lock, before anything is dialled; a row that cannot be written refuses the call. `callAvailability()` tells the wizard whether to show the option at all: no agent, no checkbox, rather than a checkbox that always fails. Served by `POST /api/portal/sbp/intake/:projectId/call` |
| `projectDiscoveryCallPrompt.ts` | pure | The call, built fresh per dial from stored truth and remaining angles. Never a prompt saved in a vendor dashboard, which is a second copy of the interview that nothing here tests |
| `projectDiscoveryTranscript.ts` | pure | A finished call as `voice_transcript` items. **Never `client_confirmed`**: speech recognition mishears names, and the costliest place to mishear one is the guardrail question, where it becomes the person who approves things. Deterministic, which is what makes webhook replay safe rather than hopeful |
| `projectNaming.ts` | pure | The one place that decides what a student's project is CALLED |

**Why this table exists at all.** On 2026-09-09 the runbook named 34 of 64 modules, and a
reader hitting a connect or verification failure would have found nothing here to follow.
`skillRunbookCoverage.test.ts` now fails when a module is added without a line, so this
table cannot silently fall behind again. It cannot check that a line is TRUE, only that
one exists, which is why every description above is quoted from the module itself.

## The chain, with the exact call order inside publish

```
startBuild ──► saveIntake(status='generating') ──► 202 to the caller
                              │
              (bounded queue, concurrency 3)
                              ▼
                        decomposeBuild ──► gateAndRepair ──► scopeAgents?
                              │
                     savePlanDraft(status='draft')
                              │
                setStatus('drafted' | 'gate_failed')
                              │
              if publishable: autoPublish(expectedSha)    ◄── PR #1462; cannot throw
```

Before PR #1462 the chain stopped at `setStatus`, with a `[review]` step in the comment
that had no UI on either end. `autoPublish` calls the same `publishBuild` below, passing
the draft's `plan_sha256` so a concurrent generation cannot substitute a plan this run
never graded, and swallowing every failure into `sbp_autopublish_failed` so a publish
problem is never reported as a generation failure.

```
publishBuild
  ├─ getPlan(projectId)                    latest version, any status
  ├─ blockingViolations(...) → 409 if any
  ├─ publishPlan(version, expectedSha?)    draft → published; older published → superseded
  ├─ WITH a repo:  renderDocs → writeDocsToRepo   (docs first, so prompts can cite paths)
  ├─ scheduleFor(enrollmentId)             cohorts.start_date, or null
  ├─ materializePlanAsTasks                lists + tasks + STORY-000 + prep, one transaction
  ├─ makeActiveProject                     enrollments.active_project_id
  └─ setStatus('published' | 'awaiting_repo')
```

`materializePlanAsTasks` has **no caller anywhere except these two branches of
`publishBuild`.** That is the whole reason STORY-000's absence is proof publish did not
run. `publishBuild` now has two callers: the HTTP route, and `autoPublish`.

**The repo branch has never executed in production.** `repoForProject()`
(`services/sbp/workspaceRepo.ts`, extracted in #1462 so the route and the auto path
cannot drift) queries `github_connections WHERE project_id = :projectId`.
`enrollment_id` on that table is `NOT NULL`; `project_id` was added later by the FR-037
re-key and is nullable. All 11 rows in production are legacy enrollment-keyed with a null
`project_id`, so the lookup returns null for all 31 projects and every publish takes the
`awaiting_repo` branch.

---

## Build statuses (`build_intake.status`)

| Status | Meaning | Terminal for the poller? |
|---|---|---|
| `captured` | intake saved, nothing generated | no |
| `generating` | a model call is in flight | no |
| `gate_failed` | generated, but has **blocking** violations — not publishable | yes |
| `drafted` | gate-clean and stored but not promoted. **Since PR #1462 this is a failure state, not a resting one** | yes |
| `published` | promoted, documents written | yes |
| `awaiting_repo` | promoted, tasks materialized, no repo to write into | yes |
| `failed` | generation itself threw; the intake is replayable | yes |

`DELIVERED_STATUSES` = `{published, awaiting_repo}` — exported from the orchestrator and
surfaced as `delivered` on the poll response. That boolean is the single honest answer to
"did the plan reach the student".

`drafted` and `awaiting_repo` are the two that get misread, in opposite directions.
`drafted` looks like success on the wire and means generated-but-not-promoted.
`awaiting_repo` looks like a failure and **is** finished as far as the student's task
list is concerned — and since no project has ever had a provisioned repo, it is the
normal terminal state of every successful build in production.

Plan statuses (`build_plans.status`) are separate: `draft` | `published` | `superseded`.

### The poll response (`BuildStateResponse`)

Declared as a type at the route boundary in #1462 and mirrored in
`frontend/src/services/sbpApi.ts` — changing either side without the other is a breaking
contract change.

```ts
{
  project_id, status, correlation_id,
  gate: { ok, violations, blocking, advisory } | null,
  delivered: boolean,        // DELIVERED_STATUSES.has(status)
  plan:  { version, sha256, status, requirements, releases[], stories[] } | null
}
```

Read `delivered` and `gate.blocking`. Do **not** read `gate.ok` as health (it is
`violations.length === 0`), and remember the `plan` block describes the **latest** plan,
which may be a newer draft than the published one.

---

## The gate

Pure, deterministic, no I/O, graded on untrusted model output so malformed input is a
violation rather than a crash. 17 rules; these nine **block**:

```
must_uncovered · dangling_requirement · dangling_release · dangling_blocked_by
malformed_requirement · malformed_story · r0_missing · r0_not_ungated · invented_vendor
```

The line is: *would this mislead the student about what they are building, or write
broken data?* Everything else is advisory and rides along on a published plan —
`acceptance_too_few`, `acceptance_no_trust_line`, `r0_no_trust_spine`, `story_is_layer`,
`story_redundant_scaffold`, `requirement_unfalsifiable`, `release_unbalanced`,
`release_empty`. A published plan with `gate_ok = false` is normal.

The split exists because it was once all-or-nothing: a single `story_redundant_scaffold`
— one story overlapping two others — left a student staring at an empty Projects page,
which is strictly worse than a plan with a slightly redundant story in it.

Rules worth understanding before you touch them:

- **`CONSTRAINT` requirements are exempt from coverage.** A named technology, vendor,
  datastore or protocol is context on the stories that use it, not a work item. Typing
  them `FUNC/must` is what manufactured the pilot's layer stories ("System connects to
  Postgres for data access").
- **`invented_vendor`** is a denylist of *observed* hallucinations (Stripe, PayPal,
  Salesforce, HIPAA, Okta, …) flagged only when they appear in the plan and in neither
  the brief nor the document. Deliberately not an attempt to detect novelty in general.
- **`release_unbalanced`** is `max > 2 × mean`, not `>50%`, because the pilot's 6-of-12
  skew would have passed a 50% rule.
- **`UNFALSIFIABLE_PATTERNS` are exported so a test can assert each one still matches
  the phrase it was written for.** Five of the seven were dead for a week: the file was
  first written through a shell heredoc that interpreted `\b`, leaving a literal 0x08
  byte in the source, so `/\bhigh[- ]quality\b/` demanded a control character. It
  rendered as correct source in every editor and diff. Never write source through a
  shell heredoc.

Repair (`planRepair.ts`) takes the violations verbatim and returns **edits** — stories to
add/replace/remove and requirements to rewrite — merged by id. Max 3 attempts. An attempt
that does not strictly reduce the violation count is **discarded** and the previous plan
kept, so repair can never hand back something worse than it received.

Before changing any gate rule, replay the corpus:
`backend/src/services/sbp/__tests__/gateReplay.manual.ts` runs every plan production has
stored through the current gate and prints the delta. Jest ignores it (`testMatch` is
`*.test.ts`) because it is a measurement tool, not a test.

---

## The schedule

Pure. The cohort shape is a constant, not a student choice:

```
week 1        cohort starts
week 4        capstone build starts        DEFAULT_START_WEEK
week 11       demo prep, one dedicated week DEFAULT_PREP_WEEK
week 12       presentations                 DEFAULT_DEMO_WEEK
```

Capacity is 1-2 tasks/week (`TASKS_PER_WEEK_LOW/HIGH`). Three fits, not two:

- `total <= low` — comfortable, no cut line
- `low < total <= high` — tight, no cut line, but the verdict says so
- `total > high` — the release that fits at the **conservative** estimate becomes the
  demo release; everything after is the post-class roadmap

Scope bends, the deadline does not. The plan is never cut — "your ambition is too big" is
a worse message than "here is where you'll be on stage, and here is what comes next".
There is a test asserting the verdict text never contains "too big", "cut" or "reduce".

Due dates land at the end of each release's proportional slice of the build window,
spread so tasks in one release do not all land the same day. `due_baseline_on` is written
**once** at first publish and never updated — a plan that silently rewrites its own
original deadlines hides exactly the lesson a slipping project should teach.

`prepTasks()` emits PREP-1..PREP-6, fixed not generated, ending on Demo Day. They
materialize into a `prep` cluster list. **No schedule ⇒ no prep list at all.**

---

## Documents written to the repo

Allowlist (`renderDocs.ts:41`), enforced twice — once at render, once by throwing in
`repoWriter` before any network call:

```
/^CLAUDE\.md$/    /^docs\/.+/    /^\.colaberry\/.+/
```

The set: `docs/REQUIREMENTS.md`, `docs/STORIES.md`, `docs/TRACEABILITY.md`, `CLAUDE.md`,
one `docs/stories/STORY-nnn.md` per story, `docs/stories/STORY-000.md`,
`.colaberry/plan.json`, `.colaberry/progress.json`, `.colaberry/manifest.json`,
`.colaberry/profile.json`.

`docs/stories/STORY-000.md` is listed separately on purpose: STORY-000 is
deliberately NOT in `plan.stories` (the traceability gate, the XP divisor and
materialize ordering all read that array), so it is appended at the RENDER layer
and the "one per story" clause above does not cover it.

The commit is authored by `Colaberry Build Bot <build-bot@colaberry.ai>` with the
message prefix `chore(colaberry):` so the push webhook can recognise its own writes and
skip them — otherwise our write triggers a sync that triggers a write. The ref update is
never forced: a concurrent human push must win, not be erased.

**Three of these paths are NOT ours to overwrite.** Count them by the table below, never
by position in the list above — the list grows. There are three distinct ownership rules,
which is exactly why there are three separate files rather than one.

| Path | Who owns what | Mechanism |
|---|---|---|
| `CLAUDE.md` | we own the delimited block, the student owns the rest of the file | `managedBlock.spliceManagedBlock` — see H-5 |
| `.colaberry/progress.json` | CO-OWNED, merged field by field. We own the story list, the exact criterion text, and the platform-owned `verification` / `totals` blocks; the agent owns `passed`, `files_touched`, `tests_added`, notes | `progressContract.mergeProgressFile` — see H-5's #1463 update |
| `.colaberry/profile.json` | SEED-ONCE. The STUDENT owns it outright. We write it exactly once, into a repo that does not have it, and never touch it again | `repoWriter` re-reads the repo and drops the file from the change set if it already exists |

`.colaberry/plan.json` and `.colaberry/manifest.json` are the ONLY files in `.colaberry/**`
that are platform bookkeeping and replaced wholesale. If you are about to describe
`.colaberry/**` as "overwritten on every sync", that sentence was true before #1463 and is
now wrong for three files in it — and overwriting `profile.json` destroys the student's
portfolio layer, which is the one surface they control and can redact.

---

## Environment

| Variable | Default | Effect |
|---|---|---|
| `SBP_PIPELINE_ENABLED` | off | **All five SBP endpoints 404 without it.** Deliberately its own flag, not `PROJECT_API_ENABLED`, so it can be turned off without breaking the projects API. Unsetting it is an instant rollback |
| `SBP_AUTO_PUBLISH` | **on** | The one default-ON flag in this subsystem, on purpose: a second default-OFF flag in front of the auto-publish fix would have shipped it and left production in the exact state it exists to end. `off` restores manual publish, and the build is then visibly `drafted` rather than silently stuck |
| `PROJECT_API_ENABLED` | — | `/api/portal/projects/active` and the task PATCHes 404 without it |
| `OPENAI_API_KEY` | — | absent ⇒ decomposition throws `ConfigError`; the interview degrades to the generic set |
| `GITHUB_TOKEN` | — | absent ⇒ no repo write; publish lands `awaiting_repo`, prompts inline their context instead of citing paths (FR-031). Tasks still materialize |
| `SBP_AGENT_SCOPING` | `off` | `off` \| `all` \| comma-separated enrollment ids |
| `SBP_PROVISION_CONCURRENCY` | 3 | Generation concurrency. 20 simultaneous students ⇒ the last waits ~237s |
| `SBP_PROVISION_MAX_DEPTH` | 100 | Queue depth; over it, `QueueFull` ⇒ HTTP 503 |
| `SBP_DECOMPOSE_MODEL` | `gpt-4o` | |
| `SBP_INTAKE_MODEL` | `gpt-4o` | |
| `SBP_AGENT_MODEL` | `gpt-4o` | |
| `CONTENT_PAGE_GATE_ENABLED` | off | when on, non-entitled participants get 402 on the projects surface |
| `BUILD_PAID_GATE_ENABLED` | off | same, for `/api/portal/project/*` |

---

## The browser side, and why it is confusing

`handleCreate` (`ProjectsPage.tsx:185-239`) writes an optimistic localStorage build
**unconditionally**, before any network call, and switches the view to `preview`
synchronously. Everything after that is best-effort:

```
createProjectFromAnswers(a)          ← always, ~10 tasks, 4 lists, ready after a 7s timer
resolveBackendProjectId()            ← !ok (including a 404 from the flag being off) ⇒ local, return
startServerBuild()                   ← !ok ⇒ local, return
pollBuild()                          ← !ok, incl. its own 25-min deadline ⇒ local, return
status === 'gate_failed'             ⇒ show the first 3 violations
otherwise                            ⇒ 'ready'
```

Three consequences a newcomer will not guess. All three were the reason nobody noticed
the H-1 incident for a whole evening; **PR #1462 fixes the first two:**

1. ~~**The degradation banner is effectively unreachable after a create.**~~ It was
   rendered only inside the `view.kind === 'wizard'` branch while `handleCreate` switches
   to `preview` before the first `await`, so every failure path set banner state on an
   unmounted component. **Fixed:** it renders on every Projects view, with real copy per
   outcome including the `drafted` case.
2. ~~**The local build is never deleted.**~~ **Fixed:** the placeholder claims its backend
   project via `pipelineProjectId` (persisted to localStorage so it survives a reload
   mid-generation), and `reconcileProjects` gained a `supersede` mode that replaces it in
   place. Guarded by `hasCompletedWork` — a placeholder the student has ticked work off is
   kept alongside rather than discarded, and both carry their `origin` chip. The
   reconciler's modes are now `overlay | hydrate | supersede | noop`.
3. **The real plan still appears only on reload.** `handleCreate` ends with
   `void syncProjectsWithBackend()`, but that function is one-shot per page session and
   the mount effect already ran it, so that call remains a no-op.

`origin: 'local' | 'pipeline'` is stamped at birth — `createProjectFromAnswers` sets
`local`, `backendTreeToProject` sets `pipeline` — and is the field to read when asking
which build a student is looking at.

The localStorage key is `te_projects_v1`. Reading it re-seeds the `sample-salon` demo
build, so the key is mutated even on a pure page load.

---

## Idempotency and replay, per CLAUDE.md

| Operation | Mechanism | Where |
|---|---|---|
| Intake | `ON CONFLICT (project_id) DO UPDATE` | `planStore.saveIntake` |
| Start a build already generating | returns immediately without re-queuing | `sbpOrchestrator.ts:104` |
| Plan versions | immutable; a regeneration is a new version, never an overwrite | unique index `(project_id, version)` |
| Publish | early-returns if already `published` | `planStore.publishPlan` |
| Materialize | `findOrCreate` on `(project_id, story_id)`; `complete` preserved; `due_baseline_on` written once | `materializeTasks.ts` |
| Repo write | content-hash comparison against the committed manifest | `repoWriter.changedFiles` — **but see H-10(a), the call site passes `null`** |
| Repo write over a co-owned file | merge, not replace, so a republish cannot discard what the student or their agent wrote | `spliceManagedBlock` (CLAUDE.md), `mergeProgressFile` (`.colaberry/progress.json`) |
| Active project | `WHERE active_project_id IS NULL OR <> $pid` | `makeActiveProject` |
| Verification | `verified_at = existing ?? now()` — a replay does not move the timestamp | `markTaskVerifiedComplete` |
| Re-verification | `verification_json` is deliberately **not** first-write-wins — it is the live verdict and is rewritten on every sync, while `verified_at` beside it never moves | `buildVerificationService` |

---

## Tests

23 suites in `backend/src/services/sbp/__tests__/`, 395 tests as of PR #1462, which adds
`sbpOrchestrator.autoPublish.test.ts` (a gate-clean plan reaches the student
automatically; a `must_uncovered` plan does not promote, materialize or commit; a publish
failure rests at `drafted` and never `failed`) and `materializeTasks.idempotency.test.ts`
(publishing twice creates nothing the second time; one Command Center across three runs;
`due_baseline_on` survives a cohort date slip while `due_on` moves) — proven against an
in-memory model layer rather than call counts. The
fixture `fixtures/pilot-dryrun-plan.json` is the real plan the pilot produced; the gate
rules are asserted against it, and asserted **not** to catch the genuine slices
alongside the four layer stories.

What the suite cannot tell you, in its own words:

- mocked `sequelize.query` accepts any SQL string, including one Postgres would reject —
  it cannot see a column name (H-7)
- `ensureSbpSchema.test.ts:147` deliberately proves the function **resolves when the
  ALTER fails**
- mocked GitHub passed 22 repoWriter tests while the manifest-churn bug was live; the
  live check found it in one run

The two live harnesses, neither of which touches production data:

```bash
cd backend
GITHUB_TOKEN=… npx ts-node src/scripts/sbpLiveEndToEnd.ts [--keep]
OPENAI_API_KEY=… npx ts-node src/scripts/sbpCompareToPilot.ts <brief.txt> <document.md>
```

`sbpLiveEndToEnd` creates a scratch repo under `GITHUB_WORKSPACE_ORG`, renders, commits,
clones, and opens every path the prompt cites — the only check that can prove the
prompt's paths resolve. It deletes the repo unless `--keep`; note the `gh` token has
historically lacked `delete_repo`, so check for orphaned `sbp-live-check-*` repos after.

## The platform build (L13.1): the Command Center and Demo, built and hosted by us

Only for builds started with `setupMode: 'platform'` (client demos, `clientDemo.ts`) while the master
switch `SBP_PLATFORM_BUILD=on`. **Student builds are always `'student'`: STORY-000 and STORY-900 are
their tasks, because each platform build costs us about $2 (Ali, 2026-11-25).** After publish, the platform (not the student's
Claude Code, not their repo) builds the Command Center and Demo and serves them on our site.
Runbook: `directives/enable-platform-build.md`.

| Module | What it does | The failure it prevents |
|---|---|---|
| `renderProjectDocs` | gathers every render input once, for the repo sync and the platform build | the hosted Command Center and the repo copy rendering different files for one project |
| `buildBriefText` | the decomposer's brief, split out of the over-ceiling orchestrator | none student-visible; a size split |
| `setupStories` | L13.4: a platform-built project has no STORY-000 / STORY-900 (row, doc, seed, spec, price); a project that already has the row keeps it | a student told to build pages the platform already built, or losing a verified story |
| `clientDemo` | L13.7: the client door. Starts a build in platform mode, refuses before spending (switch, cap, config), reports status and links | a paid build for a student, or an unbounded bill from a public form |
| `platformBuild/queue` | publish's one call; never throws, never awaited | a slow GitHub dispatch holding up a student's publish |
| `platformBuild/runStore` | the run state machine; one live run per project; stale runs failed after 120 min | a republish starting a second paid run; a lost dispatch blocking a project forever |
| `platformBuild/dispatch` | starts the runner workflow; 3 attempts on 5xx/429/network, none on 4xx | retrying a bad token forever |
| `platformBuild/runnerIdentity` | GitHub OIDC check: our repo, our workflow file, `main`, dispatch, GitHub-hosted | a fork, a branch edit or a self-hosted runner writing a student's Command Center |
| `platformBuild/bundle` | the runner's workspace and briefs; the live `.colaberry/*.json` (30 s cache) | a hosted Command Center showing stale progress |
| `platformBuild/prompts` | the unchanged STORY-000 / STORY-900 briefs behind an unattended-mode block | an unattended agent stopping to ask, pushing, or writing files nginx cannot route |
| `platformBuild/uploadContract` | what the runner may hand back: paths, types, sizes, the demo spec's shape | a model writing outside the two folders, or an image nginx would 404 |
| `platformBuild/artifactStore` | append-only versions, one active per kind, idempotent per run | a retried upload creating two versions; a lost previous version |
| `platformBuild/viewToken` | signed 12-hour links bound to one project | a new-tab link that cannot carry the portal's Bearer header |
| `platformBuild/serveMap` | the served layout, sandbox CSP, CORS for data, storage shim | model-written script reading a signed-in student's portal token |
| `platformBuild/portalView` | `platform_build` on the project read, with fresh links | an expired link on a story page |
| `platformBuild/walkthroughVideo` | the fourth surface's contract: the mp4 is stored base64 in the same JSONB `files` map the HTML uses, so the whole versioning machinery comes with it, and `bytes` records the DECODED size because that number is reported to people. `ftyp` at offset 4 is checked on the decoded buffer, never on the name: a file called video.mp4 is not an mp4 because of its name. "not base64" and "not an mp4" are kept apart on purpose, because they send an operator to two different places | a build storing a feature film; an HTML error page served to a client as a video and playing as nothing. Added 2026-12-14 |
| `platformBuild/walkthroughPlayer` | the page the Watch button opens, and the only page under a view link that we wrote rather than a model, so it is the one that can carry a nonce. Captions appear TWICE on purpose: a `<track>` element always fetches with CORS and this page runs in a sandbox with an opaque origin, so the track only arrives because the captions response carries `Access-Control-Allow-Origin: *`, and the same WebVTT is rendered server side as a readable transcript. `crossorigin` is set only when there IS a track, because setting it otherwise turns the video itself into a CORS request for nothing | a client handed a bare mp4 URL: a black rectangle with no title and no way back. Added 2026-12-14 |
| `platformBuild/attachWalkthroughVideo` | the door a walkthrough comes in by, because rendering one needs a browser, a speech voice and ffmpeg, none of which belong in the hardened credential-free agent runner. Governed, not a workaround: same byte checks, same versioned table, same partial unique index. Idempotent on CONTENT, keyed on the video's sha256, so re-running to check whether the first attach landed writes nothing | a second identical version every time an operator verifies their own work, which would make the safe move the expensive one. Added 2026-12-14 |

**Where it is visible:** every story page (`ProjectWorkspacePage`) shows "Command Center" and
"Demo" from `project.platformBuild`, falling back to the GitHub Pages `commandCenterUrl`. A
client sees their own two doors on `/ai-project`: Open, and a Watch button beside it that is
drawn ONLY when `walkthrough_video_url` is set, so a button never opens nothing.

**The walkthrough is not generated by the runner.** The three built surfaces arrive from the
build; the fourth is rendered by `scripts/walkthrough-video` from the built surfaces themselves
and attached with `node dist/scripts/attachWalkthroughVideo.js --project <id> --video <file>
--captions <file> --apply`. Run it without `--apply` first: it validates and writes nothing. The
admin client page says plainly when a ready engagement has no walkthrough, so a gap is visible
from our side rather than discovered by a client who sees no Watch button.

**Check a project:** `SELECT status, error_class, cost_usd FROM platform_build_runs WHERE project_id = '<id>' ORDER BY created_at DESC;`
