import dotenv from 'dotenv';
import path from 'path';
import { resolveExplorerGrowthFlags } from './explorerGrowthFlags';
import { resolveGrowthJourneyFlags } from './growthJourneyFlags';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const NODE_ENV = process.env.NODE_ENV || 'development';

/**
 * Resolve the JWT signing secret. In production we refuse to fall back to a
 * predictable default — an unset JWT_SECRET there is an auth-bypass risk
 * (anyone could forge a valid admin token), so fail fast at boot instead.
 * Outside production the dev default is kept so local setup stays frictionless.
 */
function resolveJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.length > 0) return secret;
  if (NODE_ENV === 'production') {
    throw new Error('[env] JWT_SECRET must be set in production — refusing to start with a default secret.');
  }
  return 'dev-secret-change-me';
}

export const env = {
  nodeEnv: NODE_ENV,
  port: parseInt(process.env.PORT || '3001', 10),
  databaseUrl: process.env.DATABASE_URL || 'postgres://accelerator:accelerator@localhost:5432/accelerator_dev',

  // PaySimple
  paysimpleApiUser: process.env.PAYSIMPLE_API_USER || '',
  paysimpleApiKey: process.env.PAYSIMPLE_API_KEY || '',
  paysimpleEnv: (process.env.PAYSIMPLE_ENV || 'sandbox') as 'sandbox' | 'live',
  paysimpleWebhookSecret: process.env.PAYSIMPLE_WEBHOOK_SECRET || '',
  paymentMode: (process.env.PAYMENT_MODE || 'test') as 'test' | 'live',
  // Scheduled reconcile of our recorded PaySimple payments (settled -> revenue,
  // failed/reversed -> subtracted). OFF by default so it ships dark; turn on once
  // live READ credentials are set.
  paysimpleSyncEnabled: process.env.PAYSIMPLE_SYNC_ENABLED === 'true',
  // Safety-net reconcile for missed-webhook membership payments: for OUR OWN
  // checkout customers (enrollments carrying a paysimple_customer_id we stored) that
  // are still unpaid, find and link their live membership payment. Scoped strictly to
  // our stored customer ids, so shared-gateway/direct charges can never leak in. OFF
  // by default (ships dark).
  paysimpleAppReconcileEnabled: process.env.PAYSIMPLE_APP_RECONCILE_ENABLED === 'true',
  // Only look at payments on/after this date (membership program launch).
  paysimpleReconcileStart: process.env.PAYSIMPLE_RECONCILE_START || '2026-06-01',
  // ...and only the last N days of it (default 30). See reconcileSince.
  paysimpleReconcileLookbackDays: Number(process.env.PAYSIMPLE_RECONCILE_LOOKBACK_DAYS) || 30,
  // Daily renewal reminders: mail a student a checkout link before their
  // subscription period ends, because nothing on this platform charges them
  // automatically (docs/RECURRING_BILLING_EXPOSURE.md). OFF by default so it
  // ships dark. Turning this on starts mailing real paying customers about
  // their money, so it is a deliberate switch, not a default.
  renewalRemindersEnabled: process.env.RENEWAL_REMINDERS_ENABLED === 'true',

  // JWT
  jwtSecret: resolveJwtSecret(),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '4h',

  // Unsubscribe token signing — HMAC secret for one-click List-Unsubscribe links.
  // Falls back to the (prod-required) JWT secret so shipping needs no new env var;
  // the HMAC is domain-separated by a context prefix (see unsubscribeTokenService)
  // so an unsubscribe token can never be cross-used as a JWT and vice versa.
  unsubscribeSecret: process.env.UNSUBSCRIBE_SECRET || resolveJwtSecret(),

  // Cross-domain journey link signing — HMAC secret for the `jx` token that carries
  // visitor/lead/campaign context between ecosystem domains. Same fallback and same
  // domain-separation reasoning as unsubscribeSecret above (see journeyLinkService).
  // These tokens replace putting a raw email in a cross-domain URL, which is what the
  // tracker's `?email=` parameter does today.
  journeyLinkSecret: process.env.JOURNEY_LINK_SECRET || resolveJwtSecret(),

  // Pseudonymous-id signing — HMAC secret for the anonymous ids on domain-scoped
  // read surfaces, where a builder needs to group a visitor's rows together
  // without being told who the visitor is. Same fallback and same
  // domain-separation reasoning as the two above (see utils/hmac pseudonymousId).
  // It must be a SECRET and not a salt: an unkeyed hash of a visitor UUID is
  // reversible by anyone who can enumerate UUIDs.
  pseudonymSecret: process.env.PSEUDONYM_SECRET || resolveJwtSecret(),

  // Email (SMTP)
  smtpHost: process.env.SMTP_HOST || 'smtp.gmail.com',
  smtpPort: parseInt(process.env.SMTP_PORT || '587', 10),
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  emailFrom: process.env.EMAIL_FROM || 'enrollment@colaberry.com',

  // Synthflow Voice AI
  synthflowApiKey: process.env.SYNTHFLOW_API_KEY || '',
  synthflowWelcomeAgentId: process.env.SYNTHFLOW_WELCOME_AGENT_ID || '',
  synthflowInterestAgentId: process.env.SYNTHFLOW_INTEREST_AGENT_ID || '',
  // Agent that handles inbound "call me now" callbacks from training.colaberry.com
  // (the Cora Outbound Admissions agent, module 1b432b69-fcb1-4b70-9130-8a66e45eaff5).
  // Falls back to the interest agent in synthflowService if left unset.
  synthflowCallbackAgentId: process.env.SYNTHFLOW_CALLBACK_AGENT_ID || '',
  // AI Flotation's own callback agent. Deliberately NOT falling back to the shared
  // callback or interest agents: those speak for the bootcamp from their own knowledge
  // base, and an AI Flotation prospect answering the phone to a Colaberry bootcamp agent
  // is a worse outcome than no call at all. Unset means the voice path skips, loudly.
  synthflowAiFlotationAgentId: process.env.SYNTHFLOW_AI_FLOTATION_AGENT_ID || '',
  // W28: the Colaberry Enterprise intake interviewer, its own agent and number (Ali,
  // 2026-11-20, Q3 A). NO fallback onto the AI Flotation shell: an Enterprise prospect
  // must not see AI Flotation's caller ID. Unset means "Call me now" is not offered and
  // the call is skipped with `no_agent_id`; the typed interview still runs.
  synthflowEnterpriseIntakeAgentId: process.env.SYNTHFLOW_ENTERPRISE_INTAKE_AGENT_ID || '',
  // Agent comms tool: the Synthflow agent for place_ai_call. Unset = the AI Flotation shell agent.
  synthflowAgentToolAgentId: process.env.SYNTHFLOW_AGENT_TOOL_AGENT_ID || '',
  // W29: the Basecamp "Colaberry Enterprise Intake" project. Unset = no client lists are written.
  enterpriseIntakeBcProjectId: process.env.BASECAMP_ENTERPRISE_INTAKE_PROJECT_ID || '',
  // Q4 A (Ali, 2026-11-20): Ali owns every client list. His Basecamp person id.
  enterpriseIntakeBcOwnerId: process.env.BASECAMP_ENTERPRISE_INTAKE_OWNER_ID || '17454835',
  // OpportunityLift's own shell agent. Deliberately its own slot rather than reusing
  // the Colaberry callback agent: that one carries a saved training-site script, so a
  // scholarship applicant would have been answered by the bootcamp's callback agent.
  // Unset means resolveAgentId returns nothing and the call is skipped with
  // `no_agent_id` - a visible no-op, never a fallback onto someone else's script.
  synthflowCpnAgentId: process.env.SYNTHFLOW_CPN_AGENT_ID || '',
  // The AI Internship interviewer's own shell agent. Its own slot for the same
  // reason CPN has one: the Colaberry agents carry saved training-site and
  // bootcamp-callback scripts, and an internship applicant expecting a
  // qualification interview would instead be sold a bootcamp seat. Unset means
  // resolveAgentId returns nothing and the call is skipped with `no_agent_id` -
  // a visible no-op, never a fallback onto someone else's script.
  synthflowInternshipAgentId: process.env.SYNTHFLOW_INTERNSHIP_AGENT_ID || '',
  /*
   * Project discovery, for the student build interview. Unset means no call is
   * placed and the student is offered chat instead - never a borrowed agent.
   * Creating the agent in Synthflow is an operator action; the code is complete
   * and fails closed without it.
   */
  synthflowProjectDiscoveryAgentId: process.env.SYNTHFLOW_PROJECT_DISCOVERY_AGENT_ID || '',
  /*
   * OH1m: Maya's own Open House agent, used ONLY for Open House countdown calls
   * (callType 'open_house'). No fallback to any other agent: unset means the
   * countdown call is refused with an error naming this variable.
   */
  synthflowOpenHouseAgentId: process.env.SYNTHFLOW_OPEN_HOUSE_AGENT_ID || '',

  // Admin alert phone (for Cory health monitor voice alerts)
  adminAlertPhone: process.env.ADMIN_ALERT_PHONE || '',

  // OpenAI
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  aiModel: process.env.AI_MODEL || 'gpt-4o-mini',
  aiMaxTokens: parseInt(process.env.AI_MAX_TOKENS || '1024', 10),

  // Advisor Brain — Claude-backed idea→questions→requirements pipeline
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
  advisorClaudeModel: process.env.ADVISOR_CLAUDE_MODEL || 'claude-sonnet-4-6',

  // Apollo
  apolloApiKey: process.env.APOLLO_API_KEY || '',
  // Master kill switch — every Apollo call (search/enrich/phone-reveal) burns paid
  // credits, so ALL calls are OFF unless APOLLO_ENABLED=true is set explicitly.
  // Default off protects against the scheduled lead-gen agents draining credits
  // unattended. See CC-20260710-a9f2 (Apollo credit-leak audit).
  apolloEnabled: process.env.APOLLO_ENABLED === 'true',
  // Spend ceilings. APOLLO_ENABLED is an on/off valve, not a brake: once it is on,
  // nothing else limits volume, and fetchWithRetry RETRIES on 429 — so hitting the
  // rate limit spends more, not less. These are the brake.
  //   PER_DAY  persisted per UTC day, so it survives a restart. A runaway restarts.
  //   PER_RUN  per process, so one loop cannot drain the day's budget in a minute,
  //            which is the shape the original leak took.
  // Both default conservatively. Raise them deliberately, never by accident.
  apolloMaxCallsPerDay: Number(process.env.APOLLO_MAX_CALLS_PER_DAY || 250),
  apolloMaxCallsPerRun: Number(process.env.APOLLO_MAX_CALLS_PER_RUN || 50),
  // Fraction of the daily ceiling at which a once-per-day alert fires.
  apolloAlertFraction: Number(process.env.APOLLO_ALERT_FRACTION || 0.8),

  // Curriculum video link health check (daily). Default OFF so the job cannot
  // start raising alerts — which fan out to the catch-all alert subscription —
  // until someone deliberately turns it on and has watched one dry run.
  curriculumVideoHealthEnabled: process.env.CURRICULUM_VIDEO_HEALTH_ENABLED === 'true',

  // Mandrill
  mandrillWebhookKey: process.env.MANDRILL_WEBHOOK_KEY || '',
  // OH1h: Mandrill signs each webhook with ITS OWN key. The inbound (reply) webhook's key differs
  // from the outbound tracking webhook's, which is why every reply since July 29 was rejected 401.
  // Unset = the inbound route falls back to MANDRILL_WEBHOOK_KEY (the old behavior).
  mandrillInboundWebhookKey: process.env.MANDRILL_INBOUND_WEBHOOK_KEY || '',
  mandrillWebhookUrl: process.env.MANDRILL_WEBHOOK_URL || '',
  mandrillApiKey: process.env.MANDRILL_API_KEY || '',
  mandrillInboundDomain: process.env.MANDRILL_INBOUND_DOMAIN || 'reply.colaberry.ai',
  // Agent comms tool: the domain agents' From addresses show (Maya <maya@colaberry.com>). Replies go to
  // <slug>@<mandrillInboundDomain>, which Mandrill receives.
  agentEmailFromDomain: process.env.AGENT_EMAIL_FROM_DOMAIN || 'colaberry.com',

  // Google Calendar
  googleCalendarId: process.env.GOOGLE_CALENDAR_ID || '',
  googleServiceAccountEmail: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '',
  googlePrivateKey: (process.env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
  googleCalendarOwnerEmail: process.env.GOOGLE_CALENDAR_OWNER_EMAIL || '',
  // C90: admissions bookings (campus call, admissions agent, Maya) go on this calendar; unset = the calendar above.
  admissionsCalendarId: process.env.ADMISSIONS_CALENDAR_ID || '',
  admissionsCalendarOwnerEmail: process.env.ADMISSIONS_CALENDAR_OWNER_EMAIL || '',
  // Family Command Center V2: the "Family" calendar read for the daily briefing.
  // Discover its id with `node backend/src/scripts/discoverFamilyCalendar.js`.
  googleFamilyCalendarId: process.env.GOOGLE_FAMILY_CALENDAR_ID || '',

  // Zoom (Server-to-Server OAuth app) — replaces Google Meet as the class
  // video/recording provider; see zoomService.ts. zoomHostEmail is the Zoom
  // user every class meeting is created under (the account with Cloud
  // Recording + auto_recording enabled), not the app's own identity.
  zoomAccountId: process.env.ZOOM_ACCOUNT_ID || '',
  zoomClientId: process.env.ZOOM_CLIENT_ID || '',
  zoomClientSecret: process.env.ZOOM_CLIENT_SECRET || '',
  zoomWebhookSecretToken: process.env.ZOOM_WEBHOOK_SECRET_TOKEN || '',
  zoomHostEmail: process.env.ZOOM_HOST_EMAIL || '',

  // Feature Flags
  enableVoiceCalls: process.env.ENABLE_VOICE_CALLS === 'true',
  // Agent comms tool (2026-11-22): the call paths allowed to dial when ENABLE_VOICE_CALLS is on,
  // comma-separated path keys (brandSlug or callType). Unset = none (fail closed). See voice/voiceCallPaths.ts.
  voiceCallPaths: process.env.VOICE_CALL_PATHS || '',
  enableVoiceCallForOverview: process.env.ENABLE_VOICE_CALL_FOR_OVERVIEW === 'true',
  enableAutoEmail: process.env.ENABLE_AUTO_EMAIL !== 'false', // default on
  enableHighIntentAlert: process.env.ENABLE_HIGH_INTENT_ALERT === 'true',
  enableFollowUpScheduler: process.env.ENABLE_FOLLOWUP_SCHEDULER === 'true',
  enableVisitorTracking: process.env.ENABLE_VISITOR_TRACKING === 'true',
  visitorSessionTimeoutMinutes: parseInt(process.env.VISITOR_SESSION_TIMEOUT || '30', 10),
  enableChat: process.env.ENABLE_CHAT === 'true',
  // Explorer Growth OS (docs/EXPLORER_GROWTH_OS_PLAN.md §34). Resolved by the
  // pure helper rather than inlined here so the nine flags have ONE parse site
  // and cannot drift between this object and the accessor module. Every flag is
  // default OFF; sub-flags are subordinate to the master and must be read via
  // isExplorerFeatureEnabled(), never directly.
  explorerGrowth: resolveExplorerGrowthFlags(process.env),
  // Growth Journey OS (T209). Same shape as explorerGrowth - one parse site, every
  // flag default OFF, sub-flags subordinate to the master and read only via
  // isGrowthJourneyCapabilityEnabled(). Distinct property names from Explorer's
  // on purpose: the Explorer flag guard scans every file for Explorer's names.
  growthJourney: resolveGrowthJourneyFlags(process.env),
  // Today Timeline v2 — the never-ending engagement feed (Phase 1). Default OFF;
  // set TODAY_FEED_V2_ENABLED=true to expose GET /api/portal/runtime/today.
  todayFeedV2Enabled: process.env.TODAY_FEED_V2_ENABLED === 'true',
  // Project backend v2 — persisted student-projects read API (P1). Default OFF;
  // set PROJECT_API_ENABLED=true to expose GET /api/portal/projects.
  projectApiEnabled: process.env.PROJECT_API_ENABLED === 'true',
  // Project Presentation Studio — the six-stage workspace a student opens from a
  // demo-prep card (Learn/Prepare/Build/Practice/Present/Reflect & Share).
  // SEPARATE from projectApiEnabled deliberately, for the same reason
  // sbpPipelineEnabled is: projectApiEnabled is already true in production and
  // shared with projectsPortalRoutes, so reusing it would make the Studio live the
  // moment it deploys with no way to turn it off without breaking the existing
  // projects API. Default OFF, and flag-off is byte-identical to today — the PREP
  // cards keep rendering DemoEvidencePanel exactly as they do now. The Studio's
  // tables are created at boot regardless (empty, unread tables change nothing),
  // because the schema must exist before the flag can be turned on.
  presentationStudioEnabled: process.env.PRESENTATION_STUDIO_ENABLED === 'true',
  // Cert Prep (Claude Certified Architect readiness). Default OFF: deploying the
  // routes changes nothing until this is set, and the Week 7 fence inside the
  // service is a SEPARATE, always-on control — this flag decides whether the
  // feature exists at all, the fence decides who may use it once it does.
  certPrepEnabled: process.env.CERT_PREP_ENABLED === 'true',
  // Student Build Pipeline. SEPARATE from projectApiEnabled deliberately: that
  // flag is already true in production and shared with projectsPortalRoutes, so
  // reusing it would make the new pipeline live the moment it deploys and give
  // no way to turn it off without breaking the existing projects API. Defaults
  // OFF — deploying changes nothing until this is set.
  sbpPipelineEnabled: process.env.SBP_PIPELINE_ENABLED === 'true',
  // Who gets the scoped AI agent roster on their build. Adds a model call to
  // generation, so it rolls out by enrollment rather than to a whole cohort at
  // once: 'off' (default), 'all', or a comma-separated list of enrollment ids.
  // Deliberately NOT a boolean — the first audience for this is one account
  // being tested while a class is running on the same deployment.
  sbpAgentScoping: (process.env.SBP_AGENT_SCOPING ?? 'off').trim(),
  // Who gets the Connected Demo story (STORY-900) on their build: a simulated,
  // trust-instrumented walkthrough of the system they are building, generated from their own
  // plan and data model. 'off' (default), 'all', or a comma-separated list of enrollment ids.
  // Same three-way shape as SBP_AGENT_SCOPING above, for the same reason.
  //
  // OFF MEANS OFF FOR NEW BUILDS ONLY. Once a build has the row, it keeps it: see
  // services/sbp/connectedDemoFlag.ts for why a read path that consulted this variable instead
  // of the board would orphan a story the student had already been asked to build.
  sbpConnectedDemo: (process.env.SBP_CONNECTED_DEMO ?? 'off').trim(),
  // Who gets the Product Demo story (STORY-950) on their build: the presentation that shows the
  // client what is being built FOR them, as opposed to how it gets built (the Command Center) or
  // what it looks like running (the connected demo). Third of the three surfaces, and the last,
  // because it links to the other two. Same 'off' (default) / 'all' / enrollment-id shape, and
  // the same "off means off for NEW builds only" rule - see services/sbp/productDemoFlag.ts.
  sbpProductDemo: (process.env.SBP_PRODUCT_DEMO ?? 'off').trim(),
  // Who gets STORY-000 as ONE story that builds all three surfaces, instead of three separate
  // board rows (STORY-000, STORY-900, STORY-950). Ali's instruction on 11 Dec 2026: Story 000
  // builds the Command Center, the customer demo and the management demo.
  // This is NOT a new feature behind a flag - it CHANGES a story 82 projects already carry and
  // 37 have completed. STORY-000's prompt and criteria are drift-compared against each stored
  // row, so flipping this unconditionally would rewrite those 37 students' prompts. 'off' is
  // therefore today's three-row shape byte for byte - see services/sbp/threeSurfaceFlag.ts.
  sbpThreeSurfaces: (process.env.SBP_THREE_SURFACES ?? 'off').trim(),
  // L13.7: the MASTER SWITCH for platform-built Command Centers and demos: 'on', or anything else
  // for off. It does not choose projects. Each build says for itself whether the platform makes these
  // pages (`setupMode: 'platform'`, client demos only) or the student does (the default), because each
  // platform build costs about $2. The older 'all' and enrollment-id values mean off.
  sbpPlatformBuild: (process.env.SBP_PLATFORM_BUILD ?? 'off').trim(),
  // The most platform builds that may start in any 24 hours, all projects together. The client intake
  // is a public form, so this is what bounds the bill.
  platformBuildDailyMax: Math.max(0, parseInt(process.env.PLATFORM_BUILD_DAILY_MAX ?? '5', 10) || 0),
  // Whether a platform build also makes the product demo (STORY-950), its third surface. ON unless
  // set to 'off': Ali, 11 Dec 2026, the intake builds the Command Center, the customer demo and the
  // management demo. 'off' is the escape hatch if the extra agent run (~15 min, cents) misbehaves.
  platformBuildProductDemo: (process.env.PLATFORM_BUILD_PRODUCT_DEMO ?? 'on').trim().toLowerCase() !== 'off',
  // The one enrollment every client demo project is held under. Empty means client demos are refused.
  platformBuildClientEnrollment: (process.env.PLATFORM_BUILD_CLIENT_ENROLLMENT ?? '').trim(),
  // The repository whose workflow builds it. Our own repo: the runner must never be the
  // student's, or the platform would be "held hostage" by a repo it does not control.
  platformBuildRepo: (process.env.PLATFORM_BUILD_REPO
    ?? 'ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator').trim(),
  platformBuildWorkflow: (process.env.PLATFORM_BUILD_WORKFLOW ?? 'platform-build-runner.yml').trim(),
  // Review-and-approve gate. When a build publishes for an enrollment in scope,
  // the project is held in `pending_approval`: the student reviews the whole
  // build and must Approve before the workspace unlocks. 'off' (default), 'all',
  // or a comma-separated list of enrollment ids. Per-enrollment, NOT a boolean,
  // for the same reason as SBP_AGENT_SCOPING: this changes the student's core
  // flow, so its first audience is one test account while a class runs on the
  // same deployment, never the whole cohort at once. OFF means no project is
  // ever moved to pending_approval, so nothing is gated and existing students
  // are untouched even after this ships.
  projectApprovalGate: (process.env.PROJECT_APPROVAL_GATE ?? 'off').trim(),
  // Who may preview a Case Study on a surface OTHER than `enterprise` — the
  // admin four-lens surface lab. 'off' (default), 'all', or a comma-separated
  // list of admin user ids (the `sub` claim on the admin JWT).
  //
  // DEFAULT CLOSED, and the default is the important half. Three of the four
  // surfaces are `publishable: false` and have never been reviewed by the
  // product owner; the copy on two of them carries truthfulness constraints
  // ("AI Flotation must not imply it built this platform", "Refactored must not
  // imply it governed work predating it") that only a human can judge. An
  // unreviewed lens rendered by an operator who does not know that is how an
  // unreviewed claim gets screenshotted into a deck.
  //
  // IDS, NOT EMAILS, and not a hardcoded identifier of any kind. This repo's
  // `requireCoryAuthorized` hardcodes one person's email address in two files;
  // an identifier baked into a conditional is a permission that cannot be
  // granted, revoked or audited without a deploy. An env var can be all three.
  // Same 'off'/'all'/CSV shape as SBP_AGENT_SCOPING above, deliberately: one
  // parse convention for "narrow rollout to named accounts" in this codebase.
  caseStudySurfaceLabUserIds: (process.env.CASE_STUDY_SURFACE_LAB_USER_IDS ?? 'off').trim(),
  // Colaberry Campus (walkable-map portal navigation). off (default) | allowlist | all.
  // allowlist admits enrollments in CAMPUS_ENROLLMENT_IDS or cohorts in CAMPUS_COHORT_IDS
  // (CSV). Parsed by services/campus/campusFlag.ts; unknown values mean off.
  campusEnabled: (process.env.CAMPUS_ENABLED ?? 'off').trim(),
  campusEnrollmentIds: (process.env.CAMPUS_ENROLLMENT_IDS ?? '').trim(),
  campusCohortIds: (process.env.CAMPUS_COHORT_IDS ?? '').trim(),
  // WP-7: enrollments that may preview the campus as another account type (CSV). Empty (default) = campus staff only.
  // Parsed by services/campus/campusAudienceSwitch.ts.
  campusAudienceSwitchIds: (process.env.CAMPUS_AUDIENCE_SWITCH_IDS ?? '').trim(),
  // Today aggregation — blend Project + Community cards into the Today feed
  // (Phase 2). Default OFF; the feed stays Class-only until enabled.
  todayAggregateSources: process.env.TODAY_AGGREGATE_SOURCES === 'true',
  // Live Sessions Phase 4 — "you missed it" replay cards (a completed session +
  // AI recap) into the Today feed for absentees. Default OFF; matches the
  // per-source gating convention of the other aggregated Today sources.
  todaySessionReplays: process.env.TODAY_SESSION_REPLAYS === 'true',
  // Feed Control plane — config-driven cadence/providers + rule-based ranker +
  // per-card/type routing. Default OFF; flag-off keeps the legacy hardcoded
  // CADENCE=2 + fixed provider list + week→bucket→order behavior byte-identical.
  feedControlEnabled: process.env.FEED_CONTROL_ENABLED === 'true',
  // Feed Control type-level suppression — makes a curriculum type's
  // feed_frequency_cap/feed_cooldown_days (set via the Feed Control board's gear
  // icon) actually suppress candidates in gatherAnchored()/classCandidates(), for
  // both weekBound and evergreenByType. Today these fields only affect the admin
  // simulate() preview, never a real student's feed (see feedTypeExposureService.ts).
  // Default OFF everywhere including production — flag-off keeps gatherAnchored()
  // byte-identical to before (see todayAnchoredSources.suppression.test.ts). Not
  // documented in .env.example, matching the FEED_CONTROL_ENABLED/
  // CAPE_LEARNING_VALUE_RANKER_ENABLED inline-only convention.
  feedControlTypeSuppressionEnabled: process.env.FEED_CONTROL_TYPE_SUPPRESSION_ENABLED === 'true',
  // Feed Control ambient-provider suppression + backfill — extends the same
  // Freq cap/Cooldown fields Ali already edits on the Feed Control board (gear
  // icon) to blog/podcast/testimonial, which today are never read by
  // ambientPool.ts/extendFeed()'s ambient path (see ambientTypeExposureService.ts).
  // Paired with a cross-type slot backfill so suppressing an over-represented
  // provider gives its slot to a sibling evergreen type's genuine surplus
  // instead of just shrinking the page. Distinct from
  // feedControlTypeSuppressionEnabled (anchored types) — independently
  // rollback-able. Default OFF everywhere including production — flag-off keeps
  // extendFeed() byte-identical to before. Not documented in .env.example,
  // matching the inline-only convention for this flag family.
  feedControlAmbientSuppressionEnabled: process.env.FEED_CONTROL_AMBIENT_SUPPRESSION_ENABLED === 'true',
  // Today daily auto-refresh — once per Central-time calendar day, a student's
  // Today feed opportunistically tops up with a small batch of already-generated
  // content BEFORE serving, instead of only extending when the student scrolls
  // past everything already materialized (see todayDailyRefreshService.ts). Zero
  // new generation cost: only surfaces content the intel-pipeline crons already
  // produced on their own independent, capped daily budget. Default OFF
  // everywhere including production — flag-off keeps getTodayPage() byte-identical
  // to before. Not documented in .env.example, matching the FEED_CONTROL_ENABLED/
  // CAPE_LEARNING_VALUE_RANKER_ENABLED inline-only convention.
  todayDailyRefreshEnabled: process.env.TODAY_DAILY_REFRESH_ENABLED === 'true',
  // Bounded top-up size for the above — kept small and tunable so the feature
  // stays "economical" (Ali's own requirement) without a redeploy to retune it.
  todayDailyRefreshTopupSize: Number(process.env.TODAY_DAILY_REFRESH_TOPUP_SIZE || 4),
  // C107: five starter items before an Explorer's first win (todayStarterFeed.ts). Default ON; =false is the kill switch.
  todayExplorerStarterFeed: process.env.TODAY_EXPLORER_STARTER_FEED !== 'false',
  // CAPE Phase 4 — the learning-value ranker (design doc §9, §16 Phase 4). Reorders
  // the ANCHORED candidate queue in todayFeedComposer.ts by an explainable
  // skill-gap/prerequisite/goal-fit score instead of raw gatherAnchored() order.
  // Default OFF everywhere including production — flag-off keeps Today feed
  // ranking byte-identical to pre-Phase-4 behavior (see
  // todayFeedComposer.capeFlagOff.test.ts). Not documented in .env.example,
  // matching the established convention for this flag family (FEED_CONTROL_ENABLED/
  // TODAY_FEED_V2_ENABLED/TODAY_AGGREGATE_SOURCES are likewise inline-only).
  capeLearningValueRankerEnabled: process.env.CAPE_LEARNING_VALUE_RANKER_ENABLED === 'true',
  // CAPE Phase 5 — the finite "Today Plan" section, card-treatment chips (Why
  // this/Level/Proof), learner feedback controls, skill-detail drawer, and
  // real filter chips (design doc §10, §11, §16 Phase 5). Default OFF
  // everywhere including production — flag-off keeps the Today page byte-
  // identical to pre-Phase-5 behavior (see the flag-off regression tests
  // added for this phase). UNLIKE the Phase 4 ranker flag above, this one IS
  // documented in .env.example and exposed to the frontend via
  // portalFlagsService.getPortalFlags() -> GET /api/portal/flags, because it
  // gates a section students actually see (same convention as
  // PORTAL_TODAY_REDESIGN_ENABLED), not a silent backend-only reorder.
  capeTodayPlanEnabled: process.env.CAPE_TODAY_PLAN_ENABLED === 'true',
  // Content paywall — gate the full 12-week curriculum behind PAYMENT (paid /
  // admin-comp / staff / business-workspace), not just enrollment_type='explorer'.
  // Default OFF: flag-off preserves the legacy explorer-only Week-0 gate byte-for-
  // byte. Flip to true at launch (with the enrollment migration) so enrolled-but-
  // unpaid members see the free preview until they pay. See
  // services/access/contentEntitlement.ts.
  contentPaidGateEnabled: process.env.CONTENT_PAID_GATE_ENABLED === 'true',
  // Week-start gating — TODAY TIMELINE ONLY (does not affect Classroom): a
  // curriculum week's cards stay off the Today feed (except that week's own
  // first/entry card) until the student completes >=1 completable card in that
  // week. Classroom (`/portal/classroom`, timelineGatingService.evaluateCardLock)
  // is completely unaffected — this flag is only read inside
  // todayAnchoredSources.classCandidates. Default OFF: flag-off preserves the
  // legacy "everything visible" behavior byte-for-byte. See
  // todayFeedPlan.weekStartedForToday.
  timelineWeekStartGateEnabled: process.env.TIMELINE_WEEK_START_GATE_ENABLED === 'true',
  enableArtifactGraph: process.env.ENABLE_ARTIFACT_GRAPH !== 'false',
  enableArtifactCompiler: process.env.ENABLE_ARTIFACT_COMPILER !== 'false',
  enableRequirementsMatching: process.env.ENABLE_REQUIREMENTS_MATCHING !== 'false',
  // Portal engagement points: award StudentPointsEvent points when a student
  // completes a curriculum item (survey / knowledge check / card / lesson). These
  // feed the top-right HUD total. ON by default; set PORTAL_POINTS_AWARD_ENABLED=false
  // to dark-disable coursework awards (streak + RSVP awards are unaffected).
  portalPointsAwardEnabled: process.env.PORTAL_POINTS_AWARD_ENABLED !== 'false',
  // Monthly batch rollover: close the month that ended and open the incoming one, so
  // exactly one accelerator batch is ever `open` (directives/run-monthly-enrollment-
  // batches.md). ON by default, because the thing being automated is a step a human was
  // meant to remember on the 1st of every month and the failure mode of NOT running it is
  // that last month's batch quietly takes this month's signups. The kill switch exists
  // because this is the one scheduled job in the batch model that mutates a `cohorts` row
  // unattended: set BATCH_ROLLOVER_ENABLED=false to stop it without a code change. The
  // placement resolver is NOT gated - it only ever decides a column a payment writer was
  // already writing.
  batchRolloverEnabled: process.env.BATCH_ROLLOVER_ENABLED !== 'false',
  // Paid/entitlement gate on the build + evidence subsystem (/api/portal/project*).
  // Free "Explorer" accounts get HTTP 402 with an upgrade payload; paid / comped /
  // staff / sponsor-seat enrollments pass. Default OFF (inverted vs the points flag
  // above) so merging/deploying changes NOTHING until BUILD_PAID_GATE_ENABLED=true.
  buildPaidGateEnabled: process.env.BUILD_PAID_GATE_ENABLED === 'true',
  // Page-level content paywall — blocks whole pages (Classroom, Projects, Cert
  // Prep) behind a "preview + upsell" screen for anyone without full curriculum
  // access (see PageGate.tsx + services/access/contentEntitlement.resolveContentPageAccess).
  // Deliberately a SEPARATE flag from contentPaidGateEnabled above (which controls
  // the older week-filtering/card-lock enforcement): different blast radius,
  // independent rollback. Default OFF — dark-ships with zero behavior change.
  contentPageGateEnabled: process.env.CONTENT_PAGE_GATE_ENABLED === 'true',
  // Community level reconcile — fold the legacy CommunityMember.level tiers
  // (0/1500/2700/4200 in communityService.LEVEL_TIERS) onto the ONE canonical
  // points ladder (pointsService.levelForPoints, 0/150/400/900). Default OFF:
  // communityService.levelFor keeps its legacy tiers byte-identical. When ON,
  // levelFor defers to the canonical ladder, eliminating the A/B threshold
  // disagreement. Leaderboard ranking is unaffected — it reads the canonical
  // StudentPointsEvent total, not levelFor.
  communityLevelUseCanonical: process.env.COMMUNITY_LEVEL_USE_CANONICAL === 'true',
  // Anti-cheat daily point caps (progression/dailyCap.ts): clamp low-value
  // ambient-feed completions (AMBIENT_LEARNING_CAP/day) and community
  // post/comment/like awards (COMMUNITY_CAP/day) so neither category can be
  // farmed for unbounded points in a single Central day. Default OFF — flag off
  // is byte-identical to today (no clamping; every award fires at full value).
  pointsDailyCapsEnabled: process.env.POINTS_DAILY_CAPS_ENABLED === 'true',
  // Community post-quality gate: withhold a post's +5 creation reward until a
  // PEER (someone other than the author) likes it, so spam-posting earns
  // nothing. The +5 is released — idempotently, on the post's own event key —
  // on the first peer like (see communityService.toggleLike). Default OFF:
  // posts reward +5 on creation exactly as today.
  communityPostQualityGateEnabled: process.env.COMMUNITY_POST_QUALITY_GATE_ENABLED === 'true',
  // Five-band UI — the frontend re-skin to the canonical 5-band ladder (AI Aware →
  // AI Enabled → AI Builder → AI Architect) as the primary level identity, plus the
  // free-ceiling "Become an AI Builder" upgrade card. Surfaced to the client in the
  // GET /api/portal/points response (additive) so the SPA switches at runtime without
  // a rebuild. Default OFF: flag-off keeps the legacy "Level N · Apprentice/…/Principal"
  // HUD byte-identical.
  fiveBandUiEnabled: process.env.FIVE_BAND_UI_ENABLED === 'true',
  // Milestone ladder (docs/POINTS_LADDER_DECISIONS.md, Ali 2026-09-16): AI Builder
  // I–IV are earned by program milestones (curriculum complete + three verified
  // projects, any order) and AI Architect by a staff-approved certification,
  // replacing the nine-rank evidence-count gates nobody could pass. When ON,
  // promotionService evaluates milestones (recompute to the highest cleared rung,
  // latched, never lowered) and the read path reports milestone gaps. Default
  // OFF: the legacy evidence ladder runs byte-identically. Flip only after the
  // Phase 4 dry-run backfill has been reviewed.
  milestoneLadderEnabled: process.env.MILESTONE_LADDER_ENABLED === 'true',
  // Role-aware "People" right-rail panel. Staff/admin see cross-cohort presence
  // (online now) + a classes list + a sponsors/businesses list; students see their
  // class first, then recently-active people OUTSIDE their cohort. Default OFF:
  // flag-off makes GET /api/portal/people/panel return { enabled:false } and the rail
  // keeps its cohort-scoped presence behavior byte-identical (ships dark).
  peoplePanelRolesEnabled: process.env.PEOPLE_PANEL_ROLES_ENABLED === 'true',
  // Colaberry Commons — Community Rooms (rooms / bookings / RSVP / live-session
  // links). Master switch OFF by default: the community-room routes return 404,
  // the outbox drain cron no-ops, and createSession skips linked-room creation
  // until COMMUNITY_ROOMS_ENABLED=true is set explicitly in an environment.
  communityRoomsEnabled: process.env.COMMUNITY_ROOMS_ENABLED === 'true',
  // C10.18, the paid-member welcome sweep. OFF by default, and this one is not symmetry with the
  // flags around it: it is the only scheduled job in this subtree that sends unrecallable mail to
  // paying customers with no human in the loop. `BATCH_ROLLOVER_ENABLED` defaults ON because the
  // worst it does is move a cohort row's status, which an admin can put back. An email cannot be
  // put back. It stays off until somebody has read the rendered copy -
  // `scripts/previewPaidMemberWelcome.ts` renders it for exactly that, and the sweep's dry run
  // names every member it would mail without sending anything.
  paidMemberWelcomeEnabled: process.env.PAID_MEMBER_WELCOME_ENABLED === 'true',
  // ISO timestamp with a zone. Only members who FIRST pay at or after it are welcomed; with the
  // switch on and this missing, the sweep refuses to send (Ali, 2026-11-09: new payers only).
  paidMemberWelcomeSince: process.env.PAID_MEMBER_WELCOME_SINCE || null,
  // Colaberry Live — the broadcast surface. OFF by default so the routes 404 and the
  // feature ships dark, exactly as the community rooms above do. Deliberately its OWN flag
  // rather than riding COMMUNITY_ROOMS_ENABLED: the blast radii differ (this one gates a
  // paywalled media surface), so they need independent rollback.
  broadcastEnabled: process.env.BROADCAST_ENABLED === 'true',
  // Peer Wins — the Cohort Wins grid behind the community_discussion type. ON by
  // default; set PEER_WINS_ENABLED=false to revert the type to the plain 'community'
  // reading render (a full-stack kill switch — typeRegistry picks the render_band
  // from this, and the boot type-seed re-asserts it to the DB).
  peerWinsEnabled: process.env.PEER_WINS_ENABLED !== 'false',
  chatModel: process.env.CHAT_MODEL || 'gpt-4o-mini',
  chatMaxTokens: parseInt(process.env.CHAT_MAX_TOKENS || '512', 10),

  // Intelligence Engine
  intelligenceEngineUrl: process.env.INTELLIGENCE_ENGINE_URL || 'http://localhost:5000',

  // AI Project Architect
  aiProjectArchitectUrl: process.env.AI_PROJECT_ARCHITECT_URL || 'http://localhost:8000',

  // MSSQL (Alumni Data Source)
  mssqlHost: process.env.MSSQL_HOST || '',
  mssqlPort: parseInt(process.env.MSSQL_PORT || '1433', 10),
  mssqlUser: process.env.MSSQL_USER || '',
  mssqlPass: process.env.MSSQL_PASS || '',
  mssqlDatabase: process.env.MSSQL_DATABASE || 'CCPP',

  // Enterprise CRM service token. The ORIGINAL shared v1 credential, provisioned 2026-06-10
  // and held by training.colaberry.com (Sai's Cloud Run) and Repo2Reputation. It opens the
  // three v1 writes, so a read-only consumer must never be given it — see
  // middlewares/serviceAuthMiddleware.ts for why the routes are scoped per client.
  enterpriseCrmToken: process.env.ENTERPRISE_CRM_TOKEN || '',

  // Cora's own service token, for the Explorer call queue feed and nothing else. Separate from
  // the value above so it can be rotated without touching the training site, and so the recap
  // engine cannot create leads or ask Synthflow to dial anybody. Empty means the one route
  // scoped to Cora answers 401 to everybody, which is the right state before provisioning.
  coraServiceToken: process.env.CORA_SERVICE_TOKEN || '',

  // Branded welcome email for Open House / training.colaberry.com Explorer signups.
  // Sent by createExplorerEnrollment via emailService.sendTrainingWelcome. The
  // from-address stays on a Mandrill-verified domain (colaberry.com) but is
  // training-branded; flip TRAINING_WELCOME_FROM_EMAIL to an @training.colaberry.com
  // address only once that domain's SPF/DKIM is verified in Mandrill. The token TTL
  // is how long the emailed portal magic link stays valid.
  trainingWelcomeFromEmail: process.env.TRAINING_WELCOME_FROM_EMAIL || 'training@colaberry.com',
  trainingWelcomeFromName: process.env.TRAINING_WELCOME_FROM_NAME || 'Colaberry Training',
  trainingWelcomeTokenTtlDays: parseInt(process.env.TRAINING_WELCOME_TOKEN_TTL_DAYS || '30', 10),

  // App
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',

  // Public origin where the backend API is reachable from the internet (nginx-proxied).
  // Used to build absolute one-click unsubscribe links embedded in outbound campaign
  // email. Must be the public https host, not the internal container port.
  publicAppUrl: process.env.PUBLIC_APP_URL || 'https://enterprise.colaberry.ai',
  // Where the master copy of every landing page is kept (Ali, 2026-10-01: "There should be a git
  // repo stored somewhere for each one"). A DEDICATED repo, deliberately not this application's
  // own checkout at /opt/colaberry-accelerator - that tree is `git pull`ed by every deploy, and a
  // dirty tree makes a deploy silently ship stale code.
  landingPageRepoPath: process.env.LANDING_PAGE_REPO_PATH || '/opt/colaberry-landing-pages',
  // design_token_drift_scan reads the platform's own frontend at one commit, anonymously over HTTPS
  // (CC-20261218-cd73). The repository is public; the tool never uses a credential, so a private
  // repository fails as UpstreamUnavailable rather than reaching for a token.
  designTokenDriftRepoUrl: process.env.DESIGN_TOKEN_DRIFT_REPO_URL || 'https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator.git',
  // Optional. Unset, the archive is version history on one host: it survives a bad edit and a bad
  // deploy, not a lost disk. Setting this is the one change that makes it durable, and it is the
  // only thing standing between the current local repo and a GitHub one.
  landingPageRepoRemote: process.env.LANDING_PAGE_REPO_REMOTE || '',
  // Where Synthflow posts a call's completion. Sent on EVERY call we place, because the
  // per-agent dashboard setting it used to depend on was found unset for two agents in a
  // row (the internship interviewer, then AI Flotation) - and a call whose completion never
  // arrives is a conversation nobody ever reads. Empty string disables it.
  synthflowWebhookUrl: process.env.SYNTHFLOW_WEBHOOK_URL
    || `${process.env.PUBLIC_APP_URL || 'https://enterprise.colaberry.ai'}/api/webhook/synthflow/call-complete`,
  // OH1 security audit: the call-complete webhook is otherwise unauthenticated. When set,
  // every call we place carries ?token=<this> on its webhook URL, and a completion post
  // without the matching token is rejected. Empty = not enforced (prior behaviour).
  synthflowWebhookToken: process.env.SYNTHFLOW_WEBHOOK_TOKEN || '',

  // Shared secret in front of POST /api/webhook/ghl/sms-reply, which composes and
  // sends an SMS to a real lead and can process an opt-out, and which was open to
  // the internet until 2026-11-30. Unlike the Synthflow token above this does NOT
  // fail closed when empty, because that webhook's URL lives in a GoHighLevel
  // workflow we do not administer and cannot add a token to from here: failing
  // closed would take the live inbound reply path down on deploy. Empty = not
  // enforced, and the handler logs a warning on every request while it is. Set it
  // only AFTER the GHL workflow sends the same value as X-Webhook-Token (or
  // ?token=). See services/ghlWebhookAuth.ts for the whole sequence.
  ghlWebhookToken: process.env.GHL_WEBHOOK_TOKEN || '',

  // Open House landing/registration page (training.colaberry.com) — destination for the
  // Accelerator Open House campaign email CTAs. The page is owned by the landing-page work
  // (BC 9946499609); set the final URL via env once it is live. Default is a placeholder.
  openHouseLandingUrl: process.env.OPEN_HOUSE_LANDING_URL || 'https://training.colaberry.com/events/open-house',

  // Campaign Test Safety
  campaignTestEmailDomain: process.env.CAMPAIGN_TEST_EMAIL_DOMAIN || '@colaberry-test.local',

  // VA ERP Integration (STORY-001)
  vaErpTokenUrl: process.env.VA_ERP_TOKEN_URL || '',
  vaErpClientId: process.env.VA_ERP_CLIENT_ID || '',
  vaErpClientSecret: process.env.VA_ERP_CLIENT_SECRET || '',
  vaErpModuleConfigJson: process.env.VA_ERP_MODULE_CONFIG || '[]',
  vaErpRequestTimeoutMs: parseInt(process.env.VA_ERP_REQUEST_TIMEOUT_MS || '15000', 10),
  vaErpMaxRetries: parseInt(process.env.VA_ERP_MAX_RETRIES || '3', 10),
  vaErpBatchSize: parseInt(process.env.VA_ERP_BATCH_SIZE || '10', 10),
  vaErpBatchDelayMs: parseInt(process.env.VA_ERP_BATCH_DELAY_MS || '0', 10),
};
