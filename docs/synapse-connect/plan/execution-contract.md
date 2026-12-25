# Execution contract: Synapse Connect (list 10636746475)

Session CC-20261210-86k5. Run dir `.loop-architect/runs/20261225-synapse-connect/` in worktree `C:/dev/wt-sc`. Written 2026-12-25 after SC0.1 (repo facts) and the R0 design note.

## Goal
Ship Ali's two-way business card as a sales process: public `/ali` (identity, six offerings, one question, three opportunities, the blueprint), private `/ali/connect` (lead sources, card photo and voice capture, research with provenance, personalized card, approved send, results), every completer a Lead in `leads` via `createLead`, attributed to a lead source; an event Ali says go to in the Brand Events Machine gets its own lead source. Spec: `docs/synapse-connect/` (kit) + `R0_DESIGN_NOTE.md` + `repo-facts.md`. Basecamp list is the task source of truth.

## Classification
Finite tasks: 43 AI tickets in 9 groups, 4 releases (ONE PR + ONE deploy each), 4 human milestones (M0 answered 2026-12-25: all defaults).

## Inputs and decisions (fixed)
- Ali M0: C1 A to C7 A (see repo-facts.md). Kit open decisions 2 to 20 take the kit defaults, as refined by R0_DESIGN_NOTE.md section 13.
- Design note decisions adopted: flag `synapseConnect: process.env.ENABLE_SYNAPSE_CONNECT === 'true'` (repo `ENABLE_*` pattern; replaces the kit's SYNAPSE_CONNECT_ENABLED); `source: 'synapse_connect'` added to `EXTERNAL_SOURCES`; leads via `leadSchema`; bridge looks up existing person first (export `findLeadByNormalizedPhone`, no behavior change); interests not written to `recommended_offer`; `field_lead_sources` + one registry `LeadSource` (slug `synapse-connect`) + five `EntryPoint` rows; source group entry `synapse_connect`; section key `synapse_connect` plus an email allowlist (default ali@colaberry.com); `/ali` routes standalone in `App.tsx`; follow-ups via `sendFirstContactAsAli` (`services/email/sendReplyAsAli.ts:130`) with `businessEventId = synapse-connect-followup-<contact_id>-r<revision>` and `statesRoiFigure` pre-send; Open House date from `getCurrentOpenHouseEvent()` with `is_free`/`price_label` dropped; Stories via the existing public case-study read path; card photos on `gpt-4o`, text calls on the repo default; 10 dollar daily cap = sum of `ai_events.cost_usd` for `workflow_id` like `synapse_connect%` since Central midnight, transcriber writes its own cost row; nginx: noindex for `/ali/p/` and `/ali/b/`, 26 MB on `/api/admin/connect/captures`.

## Success criteria (whole run)
1. Each release passes the quality gate, `loop-system-auditor` pre-deploy, is merged by Ali, deployed with `scripts/deploy-prod.sh` (registry mode, marker), and passes `loop-production-verifier`.
2. Each release's phone gate (kit 04_BUILD_PHASES.md) is prepared with a handoff Ali can follow.
3. A card lead never creates an `enterprise_intakes` row, Basecamp list, calendar event, sequence enrollment or unapproved email (test at every release).
4. Every figure a visitor sees comes from `returnModel`; the shared case (60/45/30/60%) gives 1,404 hours and $42,120 on backend and frontend.
5. Every write idempotent on its natural key; every external call has a timeout, capped retry and error class; zod on every route.

## Quality gates (real CI)
Backend `tsc --noEmit` (NODE_OPTIONS=--max-old-space-size=8192, backend's own TypeScript), test-file typecheck, backend jest (Test Suites line), Integration tier (Postgres), frontend typecheck and build, secret scan, per-file route-auth lint. SYNAPSE tickets: brand*test.js, checkFull/Intern/SchoolVsix on a COPY of the live source.

## Constraints
Worktree only, never the OneDrive checkout; never npm install in a worktree; explicit `git add`; no secrets; public repo (no client names, deal terms); copy rules (no em dashes, no emojis, never "free", Central times); Ali merges; session log `docs/sessions/CC-<id>.md` (PROGRESS.md sealed); each ticket closes with loop-task-verifier PASS (11/12, no zero) and two PDFs through closeout.js.

## Hard stops (escalate, write /tmp/escalation.json, comment, continue unblocked work)
Existing-table change beyond a nullable column; new paid or external service; model class other than repo default / gpt-4o for vision; any automatic send or campaign enrollment; flag on in production beyond C3; SC7.5 starting before `brand_events` is on main; 3 failed attempts on a task; a production deploy that the verifier fails twice.

## Caps
3 plan-audit cycles; 3 attempts per task; 2 production fix cycles per release. No time or cost cap set by Ali; target dates are the ticket due dates (R1 Jan 13, R2 Jan 26, R3 Feb 10, R4 Feb 19).

## Rollback
Revert the merge on main, wait for "Build images", run deploy-prod.sh. Add-only tables stay empty and harmless. Behavior: `ENABLE_SYNAPSE_CONNECT=false` (set the line, never delete it), then `DEPLOY_MODE=restart EXPECT_ENV=ENABLE_SYNAPSE_CONNECT=false bash scripts/deploy-prod.sh backend`.

## Assumptions logged
1. Production `AI_MODEL` value unread (no prod read in R0); `.env.example:39` says gpt-4o; cost estimates use gpt-4o (upper bound).
2. Stories may include anonymized published records (the existing public read path does).
3. Whisper price (about $0.006 a minute) is OpenAI's published figure, not a repo constant.
4. The email allowlist is the Ali-only mechanism because legacy admin tokens pass every section.
5. Exporting `findLeadByNormalizedPhone` is the only change to `leadService.ts` besides the `EXTERNAL_SOURCES` entry; `createLead` itself is unchanged.

## Plan-audit cycle 1 changes (2026-12-25)
- Ship tasks (SC2.5, SC4.5, SC6.6, SC7.8) now: migration safety (schema twice in the Integration tier) and rollback commands in deployment-log.md before deploying; a live journey run by the producer with Ali's test address (ali+connecttest@colaberry.com) and checked read-only by loop-production-verifier against the changed behavior; the R1 flag flip spelled out (`ENABLE_SYNAPSE_CONNECT=true` line, `DEPLOY_MODE=restart EXPECT_ENV=ENABLE_SYNAPSE_CONNECT=true bash scripts/deploy-prod.sh backend`); handoff.md with numbered phone-gate steps; BuildManifest telemetry; 390 px screenshots.
- Grounding fixes: R1 expects the seeded rows, not empty tables; R3 sends only to Ali's own test address through sendFirstContactAsAli (it has no test mode; CI uses an injected fake sender); the directive check is a concrete path-existence command plus a manual section checklist.
- Splits: SC1.1 / SC1.1a (seeds), SC2.1 / SC2.1a (live content), SC2.2 / SC2.2a (bridge vs exchange UI and limiter), SC7.4 / SC7.4a (backend vs demo-pilot page). connectSessionService starts in SC2.1.
- Added: SC5.5a (visitor card photo, PC-9), SC6.2a (background prepare worker, PR-1), SC7.7a (retention job and delete path, NF-7); EXIF strip (SC5.1); transcriber cost row and cap (SC5.3); cap on card and research calls (SC5.2, SC6.1); SSRF-safe fetchCompanyPage (SC6.1); allowlist and legacy-token 403 test (SC1.3); correlation_id log assertion in every checkpoint (NF-6); break-list.md mapping each BREAK item to a named test.
- Dependencies: brand_event_id is created nullable in SC1.1; SC7.5 has an explicit precondition (brand_events on origin/main) with the slip rule (escalate; R4 ships without SC7.5 and SC7.6 only after Ali agrees); SC7.5 reads, never writes, brand_event_results.
- Rollback lines added to SC1.1, SC1.1a, SC6.4, SC7.4, SC7.5, SC7.7a.
- Governance: nginx changes are called out in each release PR and asked on M1 (default: approve only on Ali's word); writing to another list's tables is an escalation.
- Public card voice: typed text or the phone keyboard's dictation; no public audio upload in this build (logged assumption 6).

