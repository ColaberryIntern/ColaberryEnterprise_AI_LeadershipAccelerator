import AiAgent from '../models/AiAgent';
import { Op } from 'sequelize';
import { seedReeseIdentity } from './reese/reeseIdentitySeed';
import { seedTicketCreatorIdentities } from './agentBlueprint/ticketCreatorIdentitySeed';
import { REESE_PERSONA_BLOCK } from './reese/reeseSystemPrompt';
import { seedDaraIdentity } from './curriculum/daraIdentitySeed';
import { seedMayaIdentity } from './mayaIdentitySeed';
import { MAYA_PERSONA_BLOCK } from './mayaPersona';
import { seedDomainAgentIdentities } from './agentDomain/domainAgentIdentitySeed';
import { DARA_PERSONA_BLOCK } from './curriculum/daraPersona';
import { repointCurriculumLegacyBehaviors } from './curriculum/repointLegacyBehaviors';
import { recordPersonaVersionChangeIfNeeded } from './agentPersonaVersionHistoryService';
import { classifyNewAgentAutonomyLevel, maybeReclassifyAutonomyLevel } from './agentAutonomyReclassificationService';
import { GROWTH_JOURNEY_AGENT_ENTRIES } from './agentRegistry/growthJourneyAgents';
import { AGENT_DOMAIN_PLAN_SYNC_ENTRIES } from './agentRegistry/agentDomainPlanSyncAgents';
import { BOARD_TICKET_SYNC_ENTRIES } from './agentRegistry/boardTicketSyncAgents';
import { GOV_PROGRESS_ENTRIES } from './agentRegistry/govProgressAgents';
import { BRAND_CONTENT_ENTRIES } from './agentRegistry/brandContentAgents';
import { SYNAPSE_CONNECT_ENTRIES } from './agentRegistry/synapseConnectAgents';
import { SPARK_DATE_PICKS_ENTRIES } from './agentRegistry/sparkDatePicksAgents';
import { INTAKE_PROGRESS_ENTRIES } from './agentRegistry/intakeProgressAgents';
import { MAYA_AUTO_APPROVE_ENTRIES } from './agentRegistry/mayaAutoApproveAgents';
import { WEEKLY_LIVE_BUZZ_WATCH_ENTRIES } from './agentRegistry/weeklyLiveBuzzWatchAgents';
import { WEEKLY_LIVE_RECAP_NUDGE_ENTRIES } from './agentRegistry/weeklyLiveRecapNudgeAgents';
import { MARKETPLACE_CONTENT_PURGE_ENTRIES } from './agentRegistry/marketplaceContentPurgeAgents';
import { FLEET_COVERAGE_WATCH_ENTRIES } from './agentRegistry/fleetCoverageWatchAgents';
import { DOMAIN_AGENT_ENTRIES } from './agentRegistry/domainAgents';
import { mergePreservedTools, readToolsGranted } from './agentDomain/seedToolPreservation';

import type { AgentSeedEntry } from './agentRegistry/agentSeedTypes';
import {
  auditAgentGroupMap,
  formatAgentGroupMapDefects,
  type AgentGroupMapDefects,
} from './agentRegistry/agentGroupMapIntegrity';
import type { ErrorClass } from '../utils/errorClassifier';

const AGENT_REGISTRY: AgentSeedEntry[] = [
  // --- schedulerService.ts cron jobs ---
  {
    agent_name: 'ExplorerContentSync',
    agent_type: 'scheduled_processor',
    module: 'runContentSync',
    source_file: 'backend/src/services/explorerGrowth/content/runContentSync.ts',
    trigger_type: 'cron',
    schedule: '50 2 * * *',
    category: 'behavioral',
    description:
      'Explorer Growth OS content registry sync. Projects published timeline cards into explorer_content_assets as POINTERS - title, summary and a portal URL - never as message copy, because the registry has no body column and the existing campaign engine renders at send time. PROJECTS ONLY: decides nothing, enqueues nothing, cannot send, and the no-send guard sweeps its directory. Idempotent by upsert against the partial unique index on (source_system, source_id), so two runs yield identical rows. Runs 30 minutes BEFORE ExplorerProfileRecompute, so also before ExplorerGovernorDecide, which resolves content at decision time - a registry refreshed after the Governor ran would serve yesterday catalogue for a day. Dark unless both EXPLORER_GROWTH_OS_ENABLED and EXPLORER_JOURNEY_INTELLIGENCE_ENABLED are on.',
  },
  {
    // OH1t (2026-11-20). Seeded rather than baselined, for the reason BatchRollover gives
    // below. `schedule` must stay equal to the cron expression in schedulerService.ts.
    agent_name: 'OpenHouseSessionSync',
    agent_type: 'scheduled_processor',
    module: 'syncOpenHouseCountdown',
    source_file: 'backend/src/services/openHouseSessionSync.ts',
    trigger_type: 'cron',
    schedule: '20 * * * *',
    category: 'operations',
    description:
      'Keeps the next announced Open House in live_sessions (create-or-update by Eventbrite id), gives it its community room and a platform-minted Zoom meeting when it has none (OH1v: never replaces an existing link), and books the countdown for any registrant of it who has no countdown row for that session in any status. Before this the session existed only after a manual script run, and anyone who registered earlier was enrolled with zero reminders: all 22 Dec 3 registrants on 2026-11-20. Grants only the event_reminder permission, never overwriting a person\'s own choice. Books only while the countdown campaign is active. OH1u: also books the follow-up after each Open House from the last 2 days (attended: thank-you + Today page; missed: replay when set + the next Open House), one per person per event, only while the open_house_followup campaign is active. Sends nothing itself; every send gate still decides each message.',
  },
  {
    // OH1w (2026-11-21). Seeded rather than baselined, for the reason BatchRollover gives
    // below. `schedule` must stay equal to the cron expression in schedulerService.ts.
    agent_name: 'CampaignExitSweep',
    agent_type: 'scheduled_processor',
    module: 'sweepFinishedMembers',
    source_file: 'backend/src/services/campaignMembership.ts',
    trigger_type: 'cron',
    schedule: '40 * * * *',
    category: 'operations',
    description:
      'Campaign membership exits (Ali, 2026-11-21: "once the campaign is over, you must be removed because Explorer Growth only reaches out to people that aren\'t in campaigns"). Hourly, finds members of a running campaign with nothing pending, the last message older than the campaign\'s exit grace (default 24 hours) and any event they were reminded about well past, marks them completed, and applies the campaign\'s "when someone finishes" setting: remove (default) or move to another campaign (the Open House countdown moves people into the Open House follow-up, booked by attendance). A failed move still finishes them, so nobody stays stuck. Sends nothing itself; a move is a normal, fully gated enrollment. Up to 500 members per run.',
  },
  {
    // Intern nudge cadence (2026-11-11). Seeded rather than added to cronRegistryBaseline.ts,
    // for the reason BatchRollover gives below: an instrumentCronJob() name with no ai_agents row
    // tracks its run_count and error_count against nothing, and the baseline is a ratchet that is
    // only allowed to shrink. `schedule` must stay equal to the cron expression in
    // schedulerService.ts or the reconciliation guard reports the disagreement.
    agent_name: 'InternNudgeCadence',
    agent_type: 'scheduled_processor',
    module: 'runCadence',
    source_file: 'backend/src/services/internship/nudgeBrief/cadenceRun.ts',
    trigger_type: 'cron',
    schedule: '0 14 * * *',
    category: 'behavioral',
    description:
      'The unattended intern outreach pass. Builds every intern brief, decides who should hear from us and why, and sends. Ali, 2026-11-11: if he detaches, communication continues at least every 48 hours, once across a weekend, and nobody slides through the cracks. A TIMER IS THE BACKSTOP, NEVER THE REASON: the triggers run hardest truth first - answer_owed, promise_open, deadline_near, build_stalled - and contact_floor only catches whoever none of them found, so a message always has a reason behind it rather than an elapsed clock. DRY UNLESS EXPLICITLY TOLD OTHERWISE: runCadence defaults to dryRun true and INTERN_NUDGE_CADENCE_SEND must be exactly "on" to send, because the failure mode of a loose check is mail reaching real interns nobody approved. An unattended send uses the DETERMINISTIC body; a model-written one is for the console where a person approves it. Three independent guards stop a double message: holdFor carries messaged_today, engagementState collapses Saturday and Sunday into one slot, and sendBrief is idempotent on intern-brief-(enrollment)-(central date). A hold is reported rather than swallowed, because "nobody slides through the cracks" is only true if the reason somebody got nothing is visible.',
  },
  {
    // Monthly batch rollover (2026-11-08, C10.13). Seeded rather than baselined: an
    // instrumentCronJob() name with no ai_agents row tracks its run_count and error_count
    // against nothing, so it is invisible to every health and staleness surface — and
    // adding it to cronRegistryBaseline.ts instead would be growing a ratchet that is only
    // allowed to shrink. The schedule here must stay equal to the cron expression in
    // schedulerService.ts, or the reconciliation guard reports the disagreement.
    agent_name: 'BatchRollover',
    agent_type: 'scheduled_processor',
    module: 'batchRolloverService',
    source_file: 'backend/src/services/batch/batchRolloverService.ts',
    trigger_type: 'cron',
    schedule: '10 0 * * *',
    category: 'operations',
    description:
      'Keeps exactly one monthly enrollment batch open: closes any accelerator batch whose ' +
      'month has passed and opens the current month\'s, per directives/run-monthly-enrollment-' +
      'batches.md. Runs daily at 00:10 Central rather than on the 1st because it is idempotent ' +
      'and a daily tick self-heals a rollover missed to a restart or a deploy. Changes one row ' +
      'at a time, by id, recording the previous status. REFUSES to close anything when the ' +
      'current month has no batch row, because zero open batches blocks enrollment outright ' +
      'while one stale batch still admits members. Closing never removes access: portal and ' +
      'curriculum gating read Enrollment.status and portal_enabled, never Cohort.status. ' +
      'Set BATCH_ROLLOVER_ENABLED=false to stop it without a deploy.',
  },
  {
    // C10.18 (2026-11-08). Seeded rather than added to cronRegistryBaseline.ts, because that
    // baseline is a ratchet allowed only to shrink and an instrumentCronJob name with no
    // ai_agents row tracks its run_count and error_count against nothing.
    agent_name: 'PaidMemberWelcome',
    agent_type: 'scheduled_processor',
    module: 'paidMemberWelcomeService',
    source_file: 'backend/src/services/welcome/paidMemberWelcomeService.ts',
    trigger_type: 'cron',
    schedule: '*/15 * * * *',
    category: 'operations',
    description:
      'Welcomes a new paying member into the batch C10.13 placed them in: names the batch, ' +
      'says the curriculum is self-paced so they can start the same day, links the batch\'s own ' +
      'private room (C10.14) and gives the orientation date. A SWEEP rather than a call in the ' +
      'payment path, so all four paid-status writers are covered without any of them importing a ' +
      'mail sender, and so a mail outage cannot affect a payment. Idempotent: a ' +
      'communication_logs row with metadata.event = paid_member_welcome IS the dedup, checked ' +
      'per member before each send, so re-running this or any reconciliation sweep sends ' +
      'nothing further. Deduped on that event ALONE and never on the sign-in-link welcome set, ' +
      'because a paying ex-Explorer already has open_house_welcome and would otherwise be ' +
      'silently skipped. Mails nobody whose placement has not landed. OFF unless ' +
      'PAID_MEMBER_WELCOME_ENABLED=true, because this is the one job here that sends ' +
      'unrecallable mail to paying customers with no human in the loop; ' +
      'scripts/previewPaidMemberWelcome.ts renders the copy for review first.',
  },
  {
    // Gov AI vetting catch-up (2026-11-04). Advisory: it writes only to gov_ai_vettings.
    agent_name: 'GovAiVettingCatchup',
    agent_type: 'scheduled_processor',
    module: 'govAiVetting',
    source_file: 'backend/src/services/factory/govAiVetting.ts',
    trigger_type: 'cron',
    schedule: '15 6 * * *',
    category: 'reporting',
    description:
      'Retries unfinished AI checks on uploaded government solicitation ZIPs and backfills up to 10 older ZIPs, ' +
      'ahead of the 7:30 morning sweep, so the email reflects them. Capped at 3 attempts per ZIP, then the bid ' +
      'shows as Needs your read. Never approves, establishes or assigns. A daily slot holds the cap across ' +
      'scheduler instances. No-ops unless ENABLE_GOV_AI_VETTING=true.',
  },
  {
    // Ad spend pull for the marketing profitability report (2026-11-02). Read-only against Meta.
    agent_name: 'MetaAdSpendSync',
    agent_type: 'scheduled_processor',
    module: 'metaSpendSync',
    source_file: 'backend/src/services/marketing/adSpend/metaSpendSync.ts',
    trigger_type: 'cron',
    schedule: '40 11 * * *',
    category: 'reporting',
    description:
      'Pulls daily campaign spend from the Meta Marketing API (/act_{id}/insights, level=campaign, ' +
      'publisher_platform breakdown, one row per day) into marketing_spend_facts for the ad ' +
      'profitability report on Marketing > Performance. Re-pulls the trailing 30 days each run because ' +
      'Meta revises recent days; idempotent by upsert on the fact identity. READ-ONLY at Meta: cannot ' +
      'change a campaign or a budget. 11:40 UTC (about 6 AM Central). Dormant until ' +
      'META_ADS_ACCESS_TOKEN and META_AD_ACCOUNT_ID are set. SHIPPED DISABLED: turn on here once the ' +
      'token exists. The Ad spend page has a Sync now button that works regardless.',
    // Honoured on first creation only, like the Growth Journey rows.
    enabled: false,
  },
  {
    // Keeps the landing-page snack bar alive (GEO-1, 2026-11-11). Writes only visitors.city/country.
    agent_name: 'VisitorGeoEnrichment',
    agent_type: 'scheduled_processor',
    module: 'enrichVisitorGeo',
    source_file: 'backend/src/scripts/enrichVisitorGeo.ts',
    trigger_type: 'cron',
    schedule: '35 9 * * *',
    category: 'behavioral',
    description:
      'Fills visitors.city and visitors.country from the IP already stored on each row, using the ' +
      'GeoLite2 City database baked into the backend image. Feeds the landing-page snack bar, whose ' +
      'feed only considers leads from the last 72 hours - so a one-off backfill goes dark in about ' +
      'three days and this is what keeps it current. Selects on city IS NULL and is idempotent, so a ' +
      'missed run is repaired by the next one and a double run is a no-op. Runs as a SHORT-LIVED ' +
      'CHILD PROCESS, never in the backend: the reader holds ~50MB open and this host OOM-kills. ' +
      'Rows whose IP is not public are re-selected every run by design, not stuck. 09:35 UTC ' +
      '(about 3:35 AM Central). Ships enabled - it needs no token and no configuration.',
  },
  {
    // Closes idle chat conversations (R4, 2026-11-11). The job that makes closing happen at all.
    agent_name: 'ChatCloseIdleConversations',
    agent_type: 'scheduled_processor',
    module: 'closeIdleConversations',
    source_file: 'backend/src/services/chat/closeIdleConversations.ts',
    trigger_type: 'cron',
    schedule: '*/10 * * * *',
    category: 'behavioral',
    description:
      'Closes chat conversations idle for 30 minutes. Nothing in the frontend calls POST /api/chat/close, ' +
      'so closeConversation() had never run in production: measured 2026-11-11, all 145 chat_conversations ' +
      'were status=active with zero ended_at and zero summaries since 2026-03-16, and the five with 3+ visitor ' +
      'messages had produced zero chat_engagement behavioral signals. Because closeConversation() is the only ' +
      'caller of saveConversationToMemory(), conversation_count was 0 on all 116 admissions_memory rows. ' +
      'A sweeper rather than a pagehide beacon: the widget restores its conversation from sessionStorage ' +
      'across page loads and sendMessage() throws on a non-active conversation, so closing on unload would ' +
      'break the visitor next message. Closing writes a summary, a memory row, a behavioral signal and a CRM ' +
      'tag. SENDS NOTHING to a lead. Bounded at 200 conversations per run; one row failing does not stop the ' +
      'sweep. SHIPPED ENABLED: every other effect of closing is already written and guarded, so shipping this ' +
      'disabled would leave the defect exactly where it is.',
    enabled: true,
  },
  {
    agent_name: 'ExplorerGovernorDecide',
    agent_type: 'scheduled_processor',
    module: 'runGovernor',
    source_file: 'backend/src/services/explorerGrowth/governor/runGovernor.ts',
    trigger_type: 'cron',
    schedule: '20 7 * * *',
    category: 'behavioral',
    description:
      'Explorer Growth OS Journey Governor. Decides one action per Explorer per day across section 9.1 priority tiers, writing explorer_journey_decisions with the chosen action AND every suppressed candidate with its reason. DECIDES AND RECORDS ONLY - enqueues nothing and sends nothing; every row is executed:false and execution is a separate epic. Runs when ExplorerProfileRecompute finishes, as the second step of one nightly sequence, because it reads the scores that job writes; it refuses any profile not scored by that same run. Dark unless both EXPLORER_GROWTH_OS_ENABLED and EXPLORER_JOURNEY_GOVERNOR_ENABLED are on.',
  },
  {
    agent_name: 'ExplorerDraftRender',
    agent_type: 'scheduled_processor',
    module: 'runDraftRender',
    source_file: 'backend/src/services/explorerGrowth/drafts/runDraftRender.ts',
    trigger_type: 'cron',
    schedule: '20 7 * * *',
    category: 'behavioral',
    description:
      'Explorer Growth OS draft render. Reads the shadow decisions ExplorerGovernorDecide wrote for the date and generates the email each one WOULD have sent, so shadow mode shows the actual message rather than only the chosen action. All 24 Explorer sequence steps ship a real subject and a real prose brief with an empty body_template by design - the body was deferred to send time, and send time never arrived - so before this job no Explorer message body had ever existed for anybody. RENDERS ONLY: drafts go to scheduled_emails with status explorer_draft, or explorer_draft_rejected when the send-time quality gate refuses the copy, and the sender claims only status pending in both its candidate SELECT and its claiming UPDATE, so nothing written here can be picked up and sent. Copy naming an ungrounded date, price or seat count is KEPT with the refusal reasons on the row rather than discarded, because a decision with no message and no stated reason is the confusion this job exists to remove. Idempotent: a decision already carrying a scheduled_email_id is skipped, and the draft insert plus the decision stamp commit in one transaction so a crash cannot leave an orphan that gets drafted twice. Capped at 2000 model calls per run, raised from 200 on 2026-12-05: a single decision_date holds ~1,356 rows of which ~997 are draftable, so 200 was truncating the run to a fifth of the work and the ORDER BY created_at made the same people win roughly twice as often as chance. cap_reached in the completion log is the signal to revisit the number. Runs when the Governor finishes, as the last step of one nightly sequence, because it reads what that job writes. Dark unless both EXPLORER_GROWTH_OS_ENABLED and EXPLORER_DRAFT_RENDER_ENABLED are on.',
  },
  {
    agent_name: 'ExplorerProfileRecompute',
    agent_type: 'scheduled_processor',
    module: 'explorerProfileService',
    source_file: 'backend/src/services/explorerGrowth/explorerProfileService.ts',
    trigger_type: 'cron',
    schedule: '20 7 * * *',
    // 'behavioral' rather than a new category: this scores learner behaviour,
    // and AiAgentCategory is a closed union - adding a member would widen a
    // contract several admin surfaces read from.
    category: 'behavioral',
    description:
      'Explorer Growth OS journey intelligence. Recomputes E/I/F scores, affinities, contactability and journey state for every Explorer, writing explorer_journey_profiles plus one explorer_score_snapshots row per learner per day. SCORES AND CLASSIFIES ONLY - decides nothing and sends nothing; the Journey Governor is a separate agent. Dark unless both EXPLORER_GROWTH_OS_ENABLED and EXPLORER_JOURNEY_INTELLIGENCE_ENABLED are on. Recompute is idempotent: two runs with the same as-of time produce identical scores.',
  },
  {
    agent_name: 'ProgressionLadderSweep',
    agent_type: 'scheduled_processor',
    module: 'milestoneSweep',
    source_file: 'backend/src/services/progression/milestoneSweep.ts',
    trigger_type: 'cron',
    schedule: '40 3 * * *',
    category: 'behavioral',
    description:
      'Build-ladder safety net (docs/POINTS_LADDER_DECISIONS.md). Re-evaluates every scored student against their program milestones (curriculum complete, verified projects, staff-approved certification) so a milestone that became true without an event firing is reflected by morning. With MILESTONE_LADDER_ENABLED off it runs the legacy evidence evaluator instead. Idempotent: milestones latch and ranks never lower, so a second pass changes nothing. One student at a time; a failing row is logged and skipped, never retried inside the pass.',
  },
  {
    agent_name: 'ScheduledActionsProcessor',
    agent_type: 'scheduled_processor',
    module: 'schedulerService',
    source_file: 'backend/src/services/schedulerService.ts',
    trigger_type: 'cron',
    schedule: '*/5 * * * *',
    category: 'outbound',
    description:
      'Processes pending ScheduledEmail records across all channels (email, voice, SMS). Applies AI content generation at send time, handles test mode overrides, and enforces pacing/rate limits per campaign.',
  },
  {
    agent_name: 'ApprovalRequestTimeoutSweep',
    agent_type: 'scheduled_processor',
    module: 'schedulerService',
    source_file: 'backend/src/services/workLedger/approvalRequestTimeoutJob.ts',
    trigger_type: 'cron',
    schedule: '*/15 * * * *',
    category: 'governance_ops',
    description:
      'Decides ApprovalRequest rows still pending past their review window. Outbound contact (outreach, welcomes, follow-ups, DM replies) is REJECTED as expired_not_reviewed and never sent (board request 970c63e6, 2026-12-13); a timeout never counts as a yes. Other types (internal escalations, ticket dispatch) are still approved through approveApprovalRequest().',
  },
  {
    agent_name: 'NoShowDetector',
    agent_type: 'scheduled_processor',
    module: 'schedulerService',
    source_file: 'backend/src/services/schedulerService.ts',
    trigger_type: 'cron',
    schedule: '*/15 * * * *',
    category: 'outbound',
    description:
      'Detects strategy calls >30 minutes past scheduled time still marked "scheduled". Marks as no_show, auto-completes CampaignLead, cancels prep nudges, and enrolls lead in recovery sequence.',
  },
  {
    agent_name: 'ICPInsightComputer',
    agent_type: 'insight_computer',
    module: 'schedulerService',
    source_file: 'backend/src/services/icpInsightService.ts',
    trigger_type: 'cron',
    schedule: '0 2 * * *',
    category: 'behavioral',
    description:
      'Computes aggregated ICP insights from 90 days of interaction data. Analyzes by industry, title, company size, and source type. Uses Wilson score confidence intervals. Auto-refreshes active ICP profile stats.',
  },
  {
    agent_name: 'BehavioralSignalDetector',
    agent_type: 'signal_detector',
    module: 'schedulerService',
    source_file: 'backend/src/services/behavioralSignalService.ts',
    trigger_type: 'cron',
    schedule: '*/10 * * * *',
    category: 'behavioral',
    description:
      'Detects 16 buying signal types from PageEvent data on closed visitor sessions. Signals include pricing page visits, enrollment CTA clicks, deep scrolls, form submissions, and multi-category research patterns.',
  },
  {
    agent_name: 'IntentScoreRecomputer',
    agent_type: 'intent_scorer',
    module: 'schedulerService',
    source_file: 'backend/src/services/intentScoringService.ts',
    trigger_type: 'cron',
    schedule: '7,22,37,52 * * * *',
    category: 'behavioral',
    description:
      'Recomputes intent scores for visitors with recent behavioral signals. Uses time-decay weighting (7-day half-life) to prioritize recent activity. Maps to intent levels: low, medium, high, very high.',
  },
  {
    agent_name: 'BehavioralTriggerEvaluator',
    agent_type: 'trigger_evaluator',
    module: 'schedulerService',
    source_file: 'backend/src/services/behavioralTriggerService.ts',
    trigger_type: 'cron',
    schedule: '5,15,25,35,45,55 * * * *',
    category: 'behavioral',
    description:
      'Evaluates behavioral trigger rules and automatically enrolls qualifying leads in behavior-triggered campaigns. Creates CampaignLead records and queues initial outreach actions.',
  },
  {
    agent_name: 'MandrillOpenClickPoll',
    agent_type: 'scheduled_processor',
    module: 'schedulerService',
    source_file: 'backend/src/services/mandrillEngagementPoll.ts',
    trigger_type: 'cron',
    schedule: '5,35 * * * *',
    category: 'outbound',
    description:
      'Mandrill open/click poll, the backstop for webhooks the school system consumes first. Every 30 minutes asks Mandrill for campaign-tagged mail (X-MC-Tags campaign-sequence) over a two-day window at the API cap of 1,000, attributes each open and click to the SENT EMAIL WHOSE SUBJECT MATCHES (never the most recent send - 40% of rows were mis-pinned before 2026-09-11), and records unmatched opens against the lead with no campaign. Dedup on (lead, outcome, subject, day). Registered here on 2026-09-11 so its runs, errors and misses are visible to cron-health alerting; until then it ran untracked.',
  },
  {
    agent_name: 'PageEventCleanup',
    agent_type: 'maintenance',
    module: 'schedulerService',
    source_file: 'backend/src/services/schedulerService.ts',
    trigger_type: 'cron',
    schedule: '0 3 * * *',
    category: 'maintenance',
    description:
      'Data retention: deletes PageEvent records older than 90 days to manage database size.',
  },
  {
    // BC #10099862873 P1: previously ran untracked, invisible to cron health alerting.
    agent_name: 'PreviewStackReaper',
    agent_type: 'maintenance',
    module: 'schedulerService',
    source_file: 'backend/src/services/previewStackReaper.ts',
    trigger_type: 'cron',
    schedule: '*/5 * * * *',
    category: 'maintenance',
    description: 'Stops preview Docker stacks untouched for 30+ minutes to free resources.',
  },
  {
    // BC #10099862873 P1: previously ran untracked, invisible to cron health alerting.
    agent_name: 'StaleActionRecovery',
    agent_type: 'maintenance',
    module: 'schedulerService',
    source_file: 'backend/src/services/schedulerService.ts',
    trigger_type: 'cron',
    schedule: '*/15 * * * *',
    category: 'maintenance',
    description: 'Recovers ScheduledAction rows stuck in "processing" past their max age.',
  },
  {
    // BC #10099862873 P1: previously ran untracked, invisible to cron health alerting.
    agent_name: 'AutonomousIngestInsights',
    agent_type: 'insight_computer',
    module: 'schedulerService',
    source_file: 'backend/src/jobs/autonomousIngestInsights.ts',
    trigger_type: 'cron',
    schedule: '0 */6 * * *',
    category: 'autonomous',
    description: 'Regenerates autonomous suggestion cards from ingest data. Never auto-applies.',
  },
  {
    agent_name: 'ChatMessageCleanup',
    agent_type: 'maintenance',
    module: 'schedulerService',
    source_file: 'backend/src/services/schedulerService.ts',
    trigger_type: 'cron',
    schedule: '30 3 * * *',
    category: 'maintenance',
    description:
      'Data retention: deletes ChatMessage records older than 180 days to manage database size.',
  },
  {
    agent_name: 'OpportunityScoreRecomputer',
    agent_type: 'opportunity_scorer',
    module: 'schedulerService',
    source_file: 'backend/src/services/opportunityScoringService.ts',
    trigger_type: 'cron',
    schedule: '3,23,43 * * * *',
    category: 'behavioral',
    description:
      'Recomputes opportunity scores for active leads based on behavioral signals, intent scores, ICP alignment, and campaign engagement metrics.',
  },
  {
    agent_name: 'EmailDigest',
    agent_type: 'digest',
    module: 'schedulerService',
    source_file: 'backend/src/services/schedulerService.ts',
    trigger_type: 'cron',
    schedule: '0 * * * *',
    category: 'outbound',
    description:
      'Checks if email digest is enabled. Compiles and sends daily/weekly digest emails at the configured hour and day to admin recipients.',
  },
  {
    agent_name: 'AiNewsRefresh',
    agent_type: 'scheduled_processor',
    module: 'schedulerService',
    source_file: 'backend/src/services/intel/aiNewsIngestionService.ts',
    trigger_type: 'cron',
    schedule: '15 3 * * *',
    category: 'accelerator',
    description:
      'AI News Flash intelligence pipeline. Daily 03:15 CT: fetches free AI-lab RSS feeds, dedup-upserts the library, materializes up to AI_NEWS_MAX_PER_RUN news cards (cost-gated by AI_NEWS_INGEST_ENABLED), then prunes generated cards older than 30 days. A boot catch-up recovers a run missed by a redeploy. Registering it here gives the cron run-history + failure tracking via instrumentCronJob.',
  },
  // Intelligence pipelines — the 9 generators beyond AI News Flash. Daily 03:45 CT
  // via the shared Intel cron loop; each cost-gated by its own <SLUG>_INGEST_ENABLED
  // flag (default OFF → ships dark) and tracked per-source via instrumentCronJob.
  {
    agent_name: 'Intel_ai_research_digest', agent_type: 'scheduled_processor', module: 'schedulerService',
    source_file: 'backend/src/services/intel/sources/ai_research_digest.ts', trigger_type: 'cron', schedule: '45 3 * * *', category: 'accelerator',
    description: 'AI Research Digest pipeline (arXiv API + Papers with Code RSS). Daily 03:45 CT; cost-gated by AI_RESEARCH_DIGEST_INGEST_ENABLED (default off).',
  },
  {
    agent_name: 'Intel_ai_architecture_breakdown', agent_type: 'scheduled_processor', module: 'schedulerService',
    source_file: 'backend/src/services/intel/sources/ai_architecture_breakdown.ts', trigger_type: 'cron', schedule: '45 3 * * *', category: 'accelerator',
    description: 'AI Architecture Breakdown pipeline (Netflix/AWS/Uber engineering blog RSS). Daily 03:45 CT; cost-gated by AI_ARCHITECTURE_BREAKDOWN_INGEST_ENABLED (default off).',
  },
  {
    agent_name: 'Intel_build_breakdown', agent_type: 'scheduled_processor', module: 'schedulerService',
    source_file: 'backend/src/services/intel/sources/build_breakdown.ts', trigger_type: 'cron', schedule: '45 3 * * *', category: 'accelerator',
    description: 'Build Breakdown pipeline (GitHub Blog + dev.to AI RSS). Daily 03:45 CT; cost-gated by BUILD_BREAKDOWN_INGEST_ENABLED (default off).',
  },
  {
    agent_name: 'Intel_ai_tool_of_the_day', agent_type: 'scheduled_processor', module: 'schedulerService',
    source_file: 'backend/src/services/intel/sources/ai_tool_of_the_day.ts', trigger_type: 'cron', schedule: '45 3 * * *', category: 'accelerator',
    description: 'AI Tool of the Day pipeline (curated tool seed + LLM profile). Daily 03:45 CT; cost-gated by AI_TOOL_OF_THE_DAY_INGEST_ENABLED (default off).',
  },
  {
    agent_name: 'Intel_ai_quote_of_the_day', agent_type: 'scheduled_processor', module: 'schedulerService',
    source_file: 'backend/src/services/intel/sources/ai_quote_of_the_day.ts', trigger_type: 'cron', schedule: '45 3 * * *', category: 'accelerator',
    description: 'AI Quote of the Day pipeline (curated quote seed + LLM). Daily 03:45 CT; cost-gated by AI_QUOTE_OF_THE_DAY_INGEST_ENABLED (default off).',
  },
  {
    agent_name: 'Intel_claude_code_technique', agent_type: 'scheduled_processor', module: 'schedulerService',
    source_file: 'backend/src/services/intel/sources/claude_code_technique.ts', trigger_type: 'cron', schedule: '45 3 * * *', category: 'accelerator',
    description: 'Claude Code Technique pipeline (curated technique seed + LLM). Daily 03:45 CT; cost-gated by CLAUDE_CODE_TECHNIQUE_INGEST_ENABLED (default off).',
  },
  {
    agent_name: 'Intel_mcp_server_spotlight', agent_type: 'scheduled_processor', module: 'schedulerService',
    source_file: 'backend/src/services/intel/sources/mcp_server_spotlight.ts', trigger_type: 'cron', schedule: '45 3 * * *', category: 'accelerator',
    description: 'MCP Server Spotlight pipeline (MCP registry README + curated fallback). Daily 03:45 CT; cost-gated by MCP_SERVER_SPOTLIGHT_INGEST_ENABLED (default off).',
  },
  {
    agent_name: 'Intel_ai_video_stream', agent_type: 'scheduled_processor', module: 'schedulerService',
    source_file: 'backend/src/services/intel/sources/aiVideoStreamSource.ts', trigger_type: 'cron', schedule: '45 3 * * *', category: 'accelerator',
    description: 'AI Video Stream pipeline (YouTube Data API; needs YOUTUBE_API_KEY, degrades to no-op if absent). Daily 03:45 CT; cost-gated by AI_VIDEO_STREAM_INGEST_ENABLED (default off).',
  },
  {
    agent_name: 'Intel_market_intelligence', agent_type: 'scheduled_processor', module: 'schedulerService',
    source_file: 'backend/src/services/intel/sources/marketIntelligenceSource.ts', trigger_type: 'cron', schedule: '45 3 * * *', category: 'accelerator',
    description: 'Market Intelligence pipeline (Opportunity Pulse REST; needs OPPORTUNITY_PULSE_URL, degrades to no-op if absent). Daily 03:45 CT; cost-gated by MARKET_INTELLIGENCE_INGEST_ENABLED (default off).',
  },
  {
    agent_name: 'SessionReminders',
    agent_type: 'reminder',
    module: 'schedulerService',
    source_file: 'backend/src/services/schedulerService.ts',
    trigger_type: 'cron',
    schedule: '*/30 * * * *',
    category: 'accelerator',
    description:
      'Sends 24-hour and 1-hour reminder emails to enrolled participants for upcoming live sessions.',
  },
  {
    agent_name: 'SessionLifecycle',
    agent_type: 'session_manager',
    module: 'schedulerService',
    source_file: 'backend/src/services/schedulerService.ts',
    trigger_type: 'cron',
    schedule: '*/5 * * * *',
    category: 'accelerator',
    description:
      'Manages session state transitions: marks sessions as "live" 15 min before start and "completed" 30 min after end. Post-completion: detects absent participants, sends session recaps, and recomputes readiness scores.',
  },
  // --- aiOpsScheduler.ts agents ---
  {
    agent_name: 'CampaignHealthScanner',
    agent_type: 'health_scanner',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/campaignHealthScanner.ts',
    trigger_type: 'cron',
    schedule: '*/15 * * * *',
    category: 'ai_ops',
    description:
      'Scans all active campaigns and computes health scores (0-100) based on channel connectivity, delivery rate, AI generation success, engagement metrics, and error rate. Upserts CampaignHealth records.',
  },
  {
    // LNK-1 (2026-12-05). Seeded rather than baselined: KNOWN_SCHEDULED_NAMES_WITH_NO_SEED_ROW
    // is a shrinking grandfather list and a job written today has no business joining it.
    // `schedule` must stay equal to the cron expression in aiOpsScheduler.ts.
    agent_name: 'MarketingChannelHealth',
    agent_type: 'health_scanner',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/marketing/channelHealthService.ts',
    trigger_type: 'cron',
    schedule: '35 */6 * * *',
    category: 'ai_ops',
    description:
      'Checks every connected social account and writes the answer to marketing_channel_accounts.last_health_check_at, last_health_ok and last_health_error_class - the three columns that sat NULL on every row from September to December 2026 because nothing ever wrote them. An already-expired access token is settled without a network call; otherwise the provider is asked with a read-only GET and a 10 second timeout, never a write, because a health check must not touch the brand public feed. Only TokenExpired, AuthError, ScopeDenied and CredentialMissing may change an account status, so a provider rate limit or outage is recorded without marking healthy accounts dead. Idempotent: it records the state of the world and writes no history.',
  },
  {
    agent_name: 'CampaignRepairAgent',
    agent_type: 'repair',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/agents/campaignRepairAgent.ts',
    trigger_type: 'cron',
    schedule: '8,28,48 * * * *',
    category: 'ai_ops',
    description:
      'Detects and repairs broken campaign automations. Retries failed ScheduledEmail sends (up to 3 attempts with 30min backoff). Detects stalled campaigns with active leads but no pending actions. Auto-resolves errors older than 7 days.',
    config: {
      auto_retry_enabled: true,
      max_retry_attempts: 3,
      retry_delay_minutes: 30,
      auto_resolve_stale_days: 7,
    },
  },
  {
    agent_name: 'ContentOptimizationAgent',
    agent_type: 'content_optimization',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/agents/contentOptimizationAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */6 * * *',
    category: 'ai_ops',
    description:
      'Detects campaigns with low engagement (open rate <10% or reply rate <1% over 48h) and rewrites pending email subjects and bodies using AI. Rate-limited to 10 rewrites per run with 6-hour cooldown.',
    config: {
      auto_rewrite_enabled: true,
      max_auto_actions_per_hour: 10,
      open_rate_threshold: 0.10,
      reply_rate_threshold: 0.01,
      min_sample_size: 10,
      cooldown_minutes: 360,
    },
  },
  {
    agent_name: 'ConversationOptimizationAgent',
    agent_type: 'conversation_optimization',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/agents/conversationOptimizationAgent.ts',
    trigger_type: 'cron',
    schedule: '0 4 * * *',
    category: 'ai_ops',
    description:
      'Detects step-level conversation dropoffs (>80% reply rate decline between steps) and enhances AI instructions for future sends. Rate-limited to 5 enhancements per run with 24-hour cooldown.',
    config: {
      auto_enhance_enabled: true,
      max_auto_actions_per_hour: 5,
      dropoff_threshold: 0.80,
      min_sent_per_step: 5,
      cooldown_minutes: 1440,
    },
  },
  // --- Orchestration monitoring agents ---
  {
    agent_name: 'OrchestrationHealthAgent',
    agent_type: 'orchestration_health',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/agents/orchestrationHealthAgent.ts',
    trigger_type: 'cron',
    schedule: '*/5 * * * *',
    category: 'accelerator',
    description:
      'Computes orchestration health score (0-100) from curriculum, prompt, artifact, student, and gating checks. Stores time-series snapshots and detects status changes (healthy/degraded/critical).',
  },
  {
    agent_name: 'StudentProgressMonitor',
    agent_type: 'student_monitor',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/agents/studentProgressMonitor.ts',
    trigger_type: 'cron',
    schedule: '*/2 * * * *',
    category: 'accelerator',
    description:
      'Monitors active enrollments for stuck students (>48h on a lesson), missing required artifacts, and gating deadlocks where prerequisites are met but gates remain locked.',
  },
  {
    agent_name: 'PromptMonitorAgent',
    agent_type: 'prompt_monitor',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/agents/promptMonitorAgent.ts',
    trigger_type: 'cron',
    schedule: '*/1 * * * *',
    category: 'accelerator',
    description:
      'Detects inactive prompts still referenced by mini-sections, broken FK references to non-existent prompt templates, and recent prompt execution errors.',
  },
  {
    agent_name: 'OrchestrationAutoRepairAgent',
    agent_type: 'orchestration_repair',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/agents/orchestrationAutoRepairAgent.ts',
    trigger_type: 'cron',
    schedule: '3,8,13,18,23,28,33,38,43,48,53,58 * * * *',
    category: 'accelerator',
    description:
      'Reads recent findings from monitoring agents and applies safe auto-repairs: re-activating inactive prompts still in use, nullifying broken FK references. Max 10 repairs per run.',
    config: {
      max_repairs_per_run: 10,
    },
  },
  // --- Campaign QA & Self-Healing agents ---
  {
    agent_name: 'CampaignQAAgent',
    agent_type: 'campaign_qa',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/agents/campaignQAAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */6 * * *',
    category: 'ai_ops',
    description:
      'Runs end-to-end tests on all active campaigns every 6 hours. Creates test leads, tests email/SMS/voice channels, verifies AI generation, and computes QA scores (0-100).',
  },
  {
    agent_name: 'AutonomousRampEvaluator',
    agent_type: 'scheduled_processor',
    module: 'schedulerService',
    source_file: 'backend/src/services/autonomousRampService.ts',
    trigger_type: 'cron',
    schedule: '0 */2 * * *',
    category: 'outbound',
    description:
      'Evaluates health scores for active autonomous campaigns every 2 hours. Advances ramp phases when health >= 70, holds at 50-69, and pauses for review below 50.',
  },
  {
    agent_name: 'CampaignEvolutionEngine',
    agent_type: 'scheduled_processor',
    module: 'schedulerService',
    source_file: 'backend/src/services/campaignEvolutionService.ts',
    trigger_type: 'cron',
    schedule: '0 */4 * * *',
    category: 'outbound',
    description:
      'Generates and evaluates AI message variants for autonomous campaigns every 4 hours. Creates A/B test variants, scores performance, promotes winners, and retires underperformers.',
  },
  {
    agent_name: 'ApolloLeadIntelligenceAgent',
    agent_type: 'lead_intelligence',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/agents/apolloLeadIntelligenceAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */6 * * *',
    category: 'outbound',
    description:
      'Discovers leads from Apollo using ICP profiles on autonomous campaigns. Creates lead recommendations pending admin approval. Scores program fit (0-100) and estimates ROI.',
    config: {
      max_leads_per_profile: 50,
      min_program_fit_score: 40,
      avg_deal_value: 25000,
    },
  },
  {
    agent_name: 'ApolloWeeklyEnrollmentAgent',
    agent_type: 'lead_intelligence',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/agents/apolloLeadIntelligenceAgent.ts',
    trigger_type: 'cron',
    schedule: '0 14 * * 1',
    category: 'outbound',
    description:
      'Weekly auto-enrollment: approves high-scoring Apollo recommendations (fit >= 50) and enrolls up to 300 into Cold Outbound Phase 1 every Monday at 9 AM CT.',
    config: {
      max_weekly_enrollment: 300,
      min_fit_score: 50,
    },
  },
  {
    agent_name: 'CampaignSelfHealingAgent',
    agent_type: 'self_healing',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/agents/campaignSelfHealingAgent.ts',
    trigger_type: 'cron',
    schedule: '15,45 * * * *',
    category: 'ai_ops',
    description:
      'Detects failures from QA test runs and attempts repairs: retries failed emails, re-triggers SMS/voice, and re-tests after repair. Runs every 30 minutes offset from repair agent.',
    config: {
      auto_heal_enabled: true,
      max_retry_attempts: 3,
    },
  },
  // --- Intelligence Layer Agents (Autonomous Operations) ---
  {
    agent_name: 'ProblemDiscoveryAgent',
    agent_type: 'problem_discovery',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/ProblemDiscoveryAgent.ts',
    trigger_type: 'cron',
    schedule: '5,15,25,35,45,55 * * * *',
    category: 'autonomous',
    description: 'Scans for anomalies, conversion drops, error spikes, and agent failures every 10 minutes.',
  },
  {
    agent_name: 'RootCauseAgent',
    agent_type: 'root_cause',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/RootCauseAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'autonomous',
    description: 'Root cause analysis via activity logs, knowledge graph, and vector memory. On-demand.',
  },
  {
    agent_name: 'ActionPlannerAgent',
    agent_type: 'action_planner',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/ActionPlannerAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'autonomous',
    description: 'Maps root causes to safe executable actions from an allowlist. On-demand.',
  },
  {
    agent_name: 'ImpactEstimatorAgent',
    agent_type: 'impact_estimator',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/ImpactEstimatorAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'autonomous',
    description: 'Predicts metric changes from proposed actions using historical outcomes. On-demand.',
  },
  {
    agent_name: 'RiskEvaluatorAgent',
    agent_type: 'risk_evaluator',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/RiskEvaluatorAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'autonomous',
    description: 'Deterministic risk + confidence scoring for action gating. On-demand.',
  },
  {
    agent_name: 'ExecutionAgent',
    agent_type: 'execution',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/ExecutionAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'autonomous',
    description: 'Execute safe actions with before/after state snapshots. On-demand.',
  },
  {
    agent_name: 'MonitorAgent',
    agent_type: 'monitor',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/MonitorAgent.ts',
    trigger_type: 'cron',
    schedule: '5,15,25,35,45,55 * * * *',
    category: 'autonomous',
    description: 'Track decision outcomes at 1h/6h/24h checkpoints with auto-rollback.',
  },
  {
    agent_name: 'AuditAgent',
    agent_type: 'audit',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/AuditAgent.ts',
    trigger_type: 'cron',
    schedule: '0 1 * * *',
    category: 'autonomous',
    description: 'Daily decision audit with success rate tracking and governance reporting.',
  },
  // --- Strategic Agents ---
  {
    agent_name: 'StrategicIntelligenceAgent',
    agent_type: 'strategic_intelligence',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/StrategicIntelligenceAgent.ts',
    trigger_type: 'cron',
    schedule: '0,30 * * * *',
    category: 'strategic',
    description: 'Cross-entity KPI aggregation and systemic pattern detection.',
  },
  {
    agent_name: 'RevenueOptimizationAgent',
    agent_type: 'revenue_optimization',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/RevenueOptimizationAgent.ts',
    trigger_type: 'cron',
    schedule: '0,30 * * * *',
    category: 'strategic',
    description: 'Lead → enrollment conversion funnel analysis and revenue optimization.',
  },
  {
    agent_name: 'CostOptimizationAgent',
    agent_type: 'cost_optimization',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/CostOptimizationAgent.ts',
    trigger_type: 'cron',
    schedule: '0,30 * * * *',
    category: 'strategic',
    description: 'Agent fleet efficiency analysis and cost optimization.',
  },
  {
    agent_name: 'GrowthExperimentAgent',
    agent_type: 'growth_experiment',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/GrowthExperimentAgent.ts',
    trigger_type: 'cron',
    schedule: '0,30 * * * *',
    category: 'strategic',
    description: 'Propose A/B tests from uncertain recommendations.',
  },
  {
    agent_name: 'GovernanceAgent',
    agent_type: 'governance',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/GovernanceAgent.ts',
    trigger_type: 'cron',
    schedule: '5,15,25,35,45,55 * * * *',
    category: 'strategic',
    description: 'Enforce guardrails: max actions/hour, risk budget, resource caps.',
  },
  // --- Memory Agents ---
  {
    agent_name: 'MemoryAgent',
    agent_type: 'memory',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/memory/vectorMemory.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'memory',
    description: 'Store and retrieve semantic memories via pgvector. On-demand.',
  },
  {
    agent_name: 'KnowledgeGraphAgent',
    agent_type: 'memory',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/knowledge/knowledgeGraph.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'memory',
    description: 'Business entity relationship graph built from DatasetRegistry. On-demand.',
  },
  {
    agent_name: 'LearningAgent',
    agent_type: 'memory',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/memory/learningEngine.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'memory',
    description: 'Updates knowledge and memory from decision outcomes. On-demand.',
  },
  // --- Meta-Agents ---
  {
    agent_name: 'PerformanceAgent',
    agent_type: 'performance_tracker',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/meta/performanceAgent.ts',
    trigger_type: 'cron',
    schedule: '2 * * * *',
    category: 'meta',
    description: 'Aggregate agent performance metrics and detect degrading trends. Hourly.',
  },
  {
    agent_name: 'ArchitectureAgent',
    agent_type: 'architecture_analyzer',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/meta/architectureAgent.ts',
    trigger_type: 'cron',
    schedule: '2 * * * *',
    category: 'meta',
    description: 'Analyze agent fleet for schedule overlaps, idle agents, and error cascades. Hourly.',
  },
  {
    agent_name: 'PromptOptimizationAgent',
    agent_type: 'prompt_optimizer',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/meta/promptOptimizationAgent.ts',
    trigger_type: 'cron',
    schedule: '2 * * * *',
    category: 'meta',
    description: 'Detect weak reasoning patterns and propose prompt improvements. Hourly.',
  },
  {
    agent_name: 'ExperimentAgent',
    agent_type: 'experiment_runner',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/meta/experimentAgent.ts',
    trigger_type: 'cron',
    schedule: '2 * * * *',
    category: 'meta',
    description: 'Controlled experiments with safety guardrails for agent improvement. Hourly.',
  },
  // --- Website Intelligence Agents ---
  {
    agent_name: 'WebsiteUIVisibilityAgent',
    agent_type: 'website_ui',
    module: 'websiteIntelligence',
    source_file: 'backend/src/services/agents/websiteUIVisibilityAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */6 * * *',
    category: 'website_intelligence',
    description:
      'Scans all public pages for accessibility issues: missing alt text, aria-hidden interactive content, unlabeled form fields, and low-contrast text.',
  },
  {
    agent_name: 'WebsiteBrokenLinkAgent',
    agent_type: 'website_links',
    module: 'websiteIntelligence',
    source_file: 'backend/src/services/agents/websiteBrokenLinkAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */6 * * *',
    category: 'website_intelligence',
    description:
      'Crawls all public pages checking internal links against known routes and external links via HEAD requests. Detects empty hrefs, unknown routes, and HTTP errors.',
  },
  {
    agent_name: 'WebsiteConversionFlowAgent',
    agent_type: 'website_conversion',
    module: 'websiteIntelligence',
    source_file: 'backend/src/services/agents/websiteConversionFlowAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */12 * * *',
    category: 'website_intelligence',
    description:
      'Maps CTA destinations per page and validates expected conversion flows. Detects dead-end pages, missing expected paths, and circular navigation loops.',
  },
  {
    agent_name: 'WebsiteUXHeuristicAgent',
    agent_type: 'website_ux',
    module: 'websiteIntelligence',
    source_file: 'backend/src/services/agents/websiteUXHeuristicAgent.ts',
    trigger_type: 'cron',
    schedule: '0 0 * * *',
    category: 'website_intelligence',
    description:
      'Evaluates pages against UX heuristics: form field count, CTA density, heading hierarchy, word count, and content depth.',
  },
  {
    agent_name: 'WebsiteBehaviorAgent',
    agent_type: 'website_behavior',
    module: 'websiteIntelligence',
    source_file: 'backend/src/services/agents/websiteBehaviorAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */12 * * *',
    category: 'website_intelligence',
    description:
      'Analyzes PageEvent data to detect low-traffic pages, form abandonment patterns, and engagement anomalies across the public website.',
  },
  {
    agent_name: 'WebsiteAutoRepairAgent',
    agent_type: 'website_repair',
    module: 'websiteIntelligence',
    source_file: 'backend/src/services/agents/websiteAutoRepairAgent.ts',
    trigger_type: 'event_driven',
    schedule: '',
    category: 'website_intelligence',
    description:
      'Processes open WebsiteIssue records. Routes through COO decision layer: auto-resolves high-confidence (>=0.95), COO approval (0.80-0.94), CEO review (<0.80).',
  },
  {
    agent_name: 'WebsiteImprovementStrategist',
    agent_type: 'website_strategist',
    module: 'websiteIntelligence',
    source_file: 'backend/src/services/agents/websiteImprovementStrategist.ts',
    trigger_type: 'cron',
    schedule: '0 0 * * *',
    category: 'website_intelligence',
    description:
      'Generates strategic improvement recommendations: missing social proof, weak CTA copy, absent trust signals, missing urgency, and SEO gaps.',
  },

  // --- Admissions Intelligence Agents ---
  {
    agent_name: 'AdmissionsVisitorIdentityAgent',
    agent_type: 'admissions_identity',
    module: 'admissionsIntelligence',
    source_file: 'backend/src/services/agents/admissions/admissionsVisitorIdentityAgent.ts',
    trigger_type: 'event_driven',
    schedule: '',
    category: 'admissions',
    description: 'Classifies visitor_type on AdmissionsMemory from lead data, email domain, and behavioral signals.',
  },
  {
    agent_name: 'AdmissionsVisitorActivityAgent',
    agent_type: 'admissions_activity',
    module: 'admissionsIntelligence',
    source_file: 'backend/src/services/agents/admissions/admissionsVisitorActivityAgent.ts',
    trigger_type: 'cron',
    schedule: '*/10 * * * *',
    category: 'admissions',
    description: 'Enriches PageEvents with admissions context and tags sessions with admissions interest signals.',
  },
  {
    agent_name: 'AdmissionsConversationMemoryAgent',
    agent_type: 'admissions_memory',
    module: 'admissionsIntelligence',
    source_file: 'backend/src/services/agents/admissions/admissionsConversationMemoryAgent.ts',
    trigger_type: 'cron',
    schedule: '*/30 * * * *',
    category: 'admissions',
    description: 'Processes closed ChatConversations into AdmissionsMemory summaries for cross-session continuity.',
  },
  {
    agent_name: 'AdmissionsIntentDetectionAgent',
    agent_type: 'admissions_intent',
    module: 'admissionsIntelligence',
    source_file: 'backend/src/services/agents/admissions/admissionsIntentDetectionAgent.ts',
    trigger_type: 'cron',
    schedule: '*/10 * * * *',
    category: 'admissions',
    description: 'Applies admissions-specific intent thresholds and updates recommended_next_action on AdmissionsMemory.',
  },
  {
    agent_name: 'AdmissionsConversationPlanningAgent',
    agent_type: 'admissions_planning',
    module: 'admissionsIntelligence',
    source_file: 'backend/src/services/agents/admissions/admissionsConversationPlanningAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'admissions',
    description: 'Determines conversation goal and next-message strategy based on visitor type, intent, and memory.',
  },
  {
    agent_name: 'AdmissionsKnowledgeAgent',
    agent_type: 'admissions_knowledge',
    module: 'admissionsIntelligence',
    source_file: 'backend/src/services/agents/admissions/admissionsKnowledgeAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'admissions',
    description: 'RAG retrieval from AdmissionsKnowledgeEntry for accurate program information.',
  },
  {
    agent_name: 'AdmissionsProactiveOutreachAgent',
    agent_type: 'admissions_proactive',
    module: 'admissionsIntelligence',
    source_file: 'backend/src/services/agents/admissions/admissionsProactiveOutreachAgent.ts',
    trigger_type: 'cron',
    schedule: '*/5 * * * *',
    category: 'admissions',
    description: 'Sets proactive_chat_pending on high-intent visitors without active conversations for Maya outreach.',
  },
  {
    agent_name: 'AdmissionsPageContextAgent',
    agent_type: 'admissions_page_context',
    module: 'admissionsIntelligence',
    source_file: 'backend/src/services/agents/admissions/admissionsPageContextAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'admissions',
    description: 'Provides page-specific conversation strategy hints (focus areas, suggested questions).',
  },
  {
    agent_name: 'AdmissionsConversationContinuityAgent',
    agent_type: 'admissions_continuity',
    module: 'admissionsIntelligence',
    source_file: 'backend/src/services/agents/admissions/admissionsConversationContinuityAgent.ts',
    trigger_type: 'cron',
    schedule: '*/5 * * * *',
    category: 'admissions',
    description: 'Merges context from short consecutive conversations for the same visitor to detect browsing patterns.',
  },
  {
    agent_name: 'AdmissionsHighIntentLeadAgent',
    agent_type: 'admissions_high_intent',
    module: 'admissionsIntelligence',
    source_file: 'backend/src/services/agents/admissions/admissionsHighIntentLeadAgent.ts',
    trigger_type: 'cron',
    schedule: '*/10 * * * *',
    category: 'admissions',
    description: 'Flags enterprise prospects based on corporate email domains, conversation count, and enterprise page visits.',
  },
  {
    agent_name: 'AdmissionsCEORecognitionAgent',
    agent_type: 'admissions_ceo_recognition',
    module: 'admissionsIntelligence',
    source_file: 'backend/src/services/agents/admissions/admissionsCEORecognitionAgent.ts',
    trigger_type: 'event_driven',
    schedule: '',
    category: 'admissions',
    description: 'Detects CEO identity via lead email/name, sets visitor_type=ceo, triggers executive greeting.',
  },
  {
    agent_name: 'AdmissionsInsightsAgent',
    agent_type: 'admissions_insights',
    module: 'admissionsIntelligence',
    source_file: 'backend/src/services/agents/admissions/admissionsInsightsAgent.ts',
    trigger_type: 'cron',
    schedule: '*/30 * * * *',
    category: 'admissions',
    description: 'Aggregates admissions analytics: visitor types, conversation counts, top interests, intent distribution.',
  },
  {
    agent_name: 'AdmissionsExecutiveUpdateAgent',
    agent_type: 'admissions_executive_update',
    module: 'admissionsIntelligence',
    source_file: 'backend/src/services/agents/admissions/admissionsExecutiveUpdateAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */4 * * *',
    category: 'admissions',
    description: 'Generates executive summary of admissions activity every 4 hours with pipeline metrics and notable conversations.',
  },

  // --- Admissions Operations (10 agents) ---
  {
    agent_name: 'AdmissionsDocumentDeliveryAgent',
    agent_type: 'admissions_document_delivery',
    module: 'admissionsOperations',
    source_file: 'backend/src/services/agents/admissions/admissionsDocumentDeliveryAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'admissions_ops',
    description: 'Send documents (executive briefing, program overview, enterprise guide, pricing) with workflow stage enforcement.',
  },
  {
    agent_name: 'AdmissionsEmailAgent',
    agent_type: 'admissions_email',
    module: 'admissionsOperations',
    source_file: 'backend/src/services/agents/admissions/admissionsEmailAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'admissions_ops',
    description: 'Send follow-up emails, materials, appointment confirmations, and admissions updates via SMTP.',
  },
  {
    agent_name: 'AdmissionsSMSAgent',
    agent_type: 'admissions_sms',
    module: 'admissionsOperations',
    source_file: 'backend/src/services/agents/admissions/admissionsSMSAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'admissions_ops',
    description: 'Send conversation summaries, appointment reminders, and requested links via GoHighLevel SMS.',
  },
  {
    agent_name: 'AdmissionsAppointmentSchedulingAgent',
    agent_type: 'admissions_appointment',
    module: 'admissionsOperations',
    source_file: 'backend/src/services/agents/admissions/admissionsAppointmentAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'admissions_ops',
    description: 'Schedule admissions and strategy calls via Google Calendar with Appointment record creation.',
  },
  {
    agent_name: 'AdmissionsSynthflowCallAgent',
    agent_type: 'admissions_synthflow_call',
    module: 'admissionsOperations',
    source_file: 'backend/src/services/agents/admissions/admissionsSynthflowCallAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'admissions_ops',
    description: 'Initiate Synthflow voice calls with mandatory governance approval (24h rule).',
  },
  {
    agent_name: 'AdmissionsCallGovernanceAgent',
    agent_type: 'admissions_call_governance',
    module: 'admissionsOperations',
    source_file: 'backend/src/services/agents/admissions/admissionsCallGovernanceAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'admissions_ops',
    description: 'Approve or deny voice calls based on 24-hour rule and CallContactLog history.',
  },
  {
    agent_name: 'AdmissionsCallComplianceMonitor',
    agent_type: 'admissions_call_compliance',
    module: 'admissionsOperations',
    source_file: 'backend/src/services/agents/admissions/admissionsCallComplianceAgent.ts',
    trigger_type: 'cron',
    schedule: '*/15 * * * *',
    category: 'admissions_ops',
    description: 'Detect duplicate outreach, campaign conflicts, and spam patterns in call logs.',
  },
  {
    agent_name: 'AdmissionsCallbackManagementAgent',
    agent_type: 'admissions_callback',
    module: 'admissionsOperations',
    source_file: 'backend/src/services/agents/admissions/admissionsCallbackAgent.ts',
    trigger_type: 'cron',
    schedule: '*/5 * * * *',
    category: 'admissions_ops',
    description: 'Process pending callback requests, schedule callbacks with governance verification.',
  },
  {
    agent_name: 'AdmissionsConversationTaskMonitor',
    agent_type: 'admissions_task_monitor',
    module: 'admissionsOperations',
    source_file: 'backend/src/services/agents/admissions/admissionsConversationTaskMonitor.ts',
    trigger_type: 'cron',
    schedule: '*/2 * * * *',
    category: 'admissions_ops',
    description: 'Scan active conversations for action requests (document, callback, email, SMS, appointment).',
  },
  {
    agent_name: 'AdmissionsAssistantAgent',
    agent_type: 'admissions_assistant',
    module: 'admissionsOperations',
    source_file: 'backend/src/services/agents/admissions/admissionsAssistantAgent.ts',
    trigger_type: 'cron',
    schedule: '*/10 * * * *',
    category: 'admissions_ops',
    description: 'Prepare daily call queues, verify eligibility, monitor operational backlog.',
  },
  // --- Cory Product Operations agents (COO → Executive Office) ---
  {
    agent_name: 'CoryStrategicAgent',
    agent_type: 'action_planner',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/CoryStrategicAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'executive',
    description: 'On-demand strategic agent invoked by CoryEngine. Translates natural language commands into structured tickets and action plans.',
  },
  {
    agent_name: 'CurriculumArchitectAgent',
    agent_type: 'curriculum_architect',
    module: 'agents',
    source_file: 'backend/src/services/agents/curriculumArchitectAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'curriculum',
    description: 'Designs curriculum module structures from ticket metadata. Creates modules, lessons, and sub-tickets for artifact generation.',
  },
  {
    agent_name: 'ArtifactGenerationAgent',
    agent_type: 'artifact_generator',
    module: 'agents',
    source_file: 'backend/src/services/agents/artifactGenerationAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'curriculum',
    description: 'Generates teaching artifacts (slides, labs, exercises, assessments) for curriculum lessons using AI content generation.',
  },
  {
    agent_name: 'CurriculumQAAgent',
    agent_type: 'curriculum_qa',
    module: 'agents',
    source_file: 'backend/src/services/agents/curriculumQAAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */6 * * *',
    category: 'curriculum',
    description: 'Validates curriculum integrity by walking lesson sequences, checking content existence, and creating tickets for issues. Every 6 hours.',
  },
  {
    agent_name: 'CurriculumOptimizerAgent',
    agent_type: 'curriculum_optimizer',
    module: 'agents',
    source_file: 'backend/src/services/agents/curriculumOptimizerAgent.ts',
    trigger_type: 'cron',
    schedule: '0 6 * * *',
    category: 'curriculum',
    description: 'Analyzes student behavior data to identify drop-off points, slow lessons, and optimization opportunities. Daily at 6am.',
  },
  {
    agent_name: 'StudentBehaviorIntelligenceAgent',
    agent_type: 'student_behavior_intelligence',
    module: 'agents',
    source_file: 'backend/src/services/agents/studentBehaviorIntelligenceAgent.ts',
    trigger_type: 'cron',
    schedule: '*/30 * * * *',
    category: 'behavioral',
    description: 'Aggregates student navigation events to detect anomalies: high drop-off, idle patterns, unusual mentor usage. Every 30 minutes.',
  },
  {
    agent_name: 'PlatformFixAgent',
    agent_type: 'platform_fix',
    module: 'agents',
    source_file: 'backend/src/services/agents/platformFixAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'maintenance',
    description: 'Diagnoses and fixes platform bugs from ticket descriptions. Confidence-gated: auto-fix for high-confidence/low-risk, diagnostic comment otherwise.',
  },
  {
    agent_name: 'TicketManagementAgent',
    agent_type: 'ticket_management',
    module: 'agents',
    source_file: 'backend/src/services/agents/ticketManagementAgent.ts',
    trigger_type: 'cron',
    schedule: '*/15 * * * *',
    category: 'operations',
    description: 'Auto-assigns unassigned tickets, escalates stale tickets, and auto-closes old review tickets. Every 15 minutes.',
  },

  // ─── Executive Department ──────────────────────────────────────────────────
  {
    agent_name: 'Organization_Health_Agent',
    agent_type: 'organization_health',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/organizationHealthAgent.ts',
    trigger_type: 'cron',
    schedule: '0 * * * *',
    category: 'executive',
    description: 'Monitors overall AI organization health: department status, agent fleet performance, cross-department coordination issues. Hourly.',
  },
  {
    agent_name: 'Executive_Briefing_Agent',
    agent_type: 'executive_briefing',
    module: 'intelligence',
    source_file: 'backend/src/services/executiveBriefingService.ts',
    trigger_type: 'cron',
    schedule: '0 7 * * *',
    category: 'executive',
    description: 'Generates and delivers daily executive briefing with leads, pipeline, revenue, campaign performance, and system health. Daily at 7am.',
  },
  {
    agent_name: 'AutonomousEngine',
    agent_type: 'autonomous_engine',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/autonomy/autonomousEngine.ts',
    trigger_type: 'cron',
    schedule: '5,15,25,35,45,55 * * * *',
    category: 'executive',
    description: 'COO autonomous operations loop. Discovers problems, plans actions, estimates impact, evaluates risk, and executes approved changes. Every 10 min.',
  },
  {
    agent_name: 'AICOOStrategicCycle',
    agent_type: 'strategic_cycle',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/strategy/aiCOO.ts',
    trigger_type: 'cron',
    schedule: '0,30 * * * *',
    category: 'executive',
    description: 'AI COO strategic planning cycle. Revenue optimization, cost reduction, growth experiments, resource allocation, and governance review. Every 30 min.',
  },
  {
    agent_name: 'MetaAgentLoop',
    agent_type: 'meta_agent_loop',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/meta/metaAgentLoop.ts',
    trigger_type: 'cron',
    schedule: '2 * * * *',
    category: 'executive',
    description: 'Meta-agent oversight loop. Analyzes agent architecture, optimizes prompts, tracks performance, and runs experiments to improve the fleet. Hourly.',
  },

  // ─── Strategy Department ───────────────────────────────────────────────────
  {
    agent_name: 'Product_Strategy_Agent',
    agent_type: 'product_strategy',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/productStrategyAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'strategic',
    description: 'Analyzes product metrics, competitive positioning, and feature prioritization to recommend strategic product moves.',
  },
  {
    agent_name: 'Human_Learning_Strategy_Agent',
    agent_type: 'human_learning_strategy',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/humanLearningStrategyAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'strategic',
    description: 'Designs learning pathways, pedagogy strategies, and skill progression models for enterprise AI education.',
  },
  {
    agent_name: 'Program_Evolution_Agent',
    agent_type: 'program_evolution',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/agents/programEvolutionAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'strategic',
    description: 'Evolves program offerings based on market signals, student outcomes, and industry trend analysis.',
  },

  // ─── Marketing Department ──────────────────────────────────────────────────
  {
    agent_name: 'Content_Marketing_Agent',
    agent_type: 'content_marketing',
    module: 'marketing',
    source_file: 'backend/src/services/agents/contentMarketingAgent.ts',
    trigger_type: 'cron',
    schedule: '0 8 * * *',
    category: 'outbound',
    description: 'Generates content ideas, drafts outreach copy, and optimizes marketing campaigns based on engagement data. Daily at 8am.',
  },

  // ─── Admissions Extensions ─────────────────────────────────────────────────
  {
    agent_name: 'Enterprise_Opportunity_Agent',
    agent_type: 'enterprise_opportunity',
    module: 'admissionsIntelligence',
    source_file: 'backend/src/services/agents/admissions/enterpriseOpportunityAgent.ts',
    trigger_type: 'event_driven',
    schedule: '',
    category: 'admissions',
    description: 'Detects enterprise buying signals from visitor patterns and conversation data, flags corporate enrollment opportunities.',
  },

  // ─── Alumni Department ─────────────────────────────────────────────────────
  {
    agent_name: 'Alumni_Outreach_Agent',
    agent_type: 'alumni_outreach',
    module: 'alumni',
    source_file: 'backend/src/services/agents/alumni/alumniOutreachAgent.ts',
    trigger_type: 'cron',
    schedule: '0 9 * * 1',
    category: 'alumni',
    description: 'Sends personalized check-ins to program alumni with career resources and community updates. Weekly on Monday.',
  },
  {
    agent_name: 'Alumni_Reengagement_Agent',
    agent_type: 'alumni_reengagement',
    module: 'alumni',
    source_file: 'backend/src/services/agents/alumni/alumniReengagementAgent.ts',
    trigger_type: 'cron',
    schedule: '0 10 * * 3',
    category: 'alumni',
    description: 'Identifies disengaged alumni and creates reengagement campaigns with advanced courses and mentorship opportunities. Weekly on Wednesday.',
  },
  {
    agent_name: 'Alumni_Referral_Agent',
    agent_type: 'alumni_referral',
    module: 'alumni',
    source_file: 'backend/src/services/agents/alumni/alumniReferralAgent.ts',
    trigger_type: 'event_driven',
    schedule: '',
    category: 'alumni',
    description: 'Tracks alumni referral patterns and incentivizes high-performing referrers with recognition and rewards.',
  },

  // ─── Partnerships Department ───────────────────────────────────────────────
  {
    agent_name: 'Enterprise_Partnership_Agent',
    agent_type: 'enterprise_partnership',
    module: 'partnerships',
    source_file: 'backend/src/services/agents/partnerships/enterprisePartnershipAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'partnerships',
    description: 'Manages enterprise partnership lifecycle: proposal generation, negotiation tracking, and contract management.',
  },
  {
    agent_name: 'Corporate_Training_Agent',
    agent_type: 'corporate_training',
    module: 'partnerships',
    source_file: 'backend/src/services/agents/partnerships/corporateTrainingAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'partnerships',
    description: 'Designs and manages corporate training programs: custom curricula, cohort scheduling, and enterprise reporting.',
  },
  {
    agent_name: 'Employer_Relationship_Agent',
    agent_type: 'employer_relationship',
    module: 'partnerships',
    source_file: 'backend/src/services/agents/partnerships/employerRelationshipAgent.ts',
    trigger_type: 'cron',
    schedule: '0 9 * * 5',
    category: 'partnerships',
    description: 'Nurtures employer relationships for hiring pipeline: job placement tracking, employer satisfaction, and partnership health. Weekly on Friday.',
  },

  // ─── Platform Extensions ───────────────────────────────────────────────────
  {
    agent_name: 'UX_Optimization_Agent',
    agent_type: 'ux_optimization',
    module: 'platform',
    source_file: 'backend/src/services/agents/platform/uxOptimizationAgent.ts',
    trigger_type: 'cron',
    schedule: '0 3 * * *',
    category: 'website_intelligence',
    description: 'Analyzes user interaction patterns to identify UX friction points, proposes improvements, and tracks conversion impact. Daily at 3am.',
  },
  {
    agent_name: 'Deployment_Agent',
    agent_type: 'deployment',
    module: 'platform',
    source_file: 'backend/src/services/agents/platform/deploymentAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'operations',
    description: 'Manages deployment workflows: pre-deploy checks, staged rollouts, health verification, and rollback triggers.',
  },
  {
    agent_name: 'Performance_Monitoring_Agent',
    agent_type: 'performance_monitoring',
    module: 'platform',
    source_file: 'backend/src/services/agents/platform/performanceMonitoringAgent.ts',
    trigger_type: 'cron',
    schedule: '*/15 * * * *',
    category: 'operations',
    description: 'Monitors API response times, database query performance, and resource utilization. Emits alerts when thresholds exceeded. Every 15 min.',
  },

  // ─── Intelligence Extensions ───────────────────────────────────────────────
  {
    agent_name: 'Data_Intelligence_Agent',
    agent_type: 'data_intelligence',
    module: 'intelligence',
    source_file: 'backend/src/services/agents/intelligence/dataIntelligenceAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */6 * * *',
    category: 'ai_ops',
    description: 'Aggregates cross-system data into actionable intelligence reports: enrollment trends, revenue patterns, lead scoring accuracy. Every 6 hours.',
  },
  {
    agent_name: 'Trend_Detection_Agent',
    agent_type: 'trend_detection',
    module: 'intelligence',
    source_file: 'backend/src/services/agents/intelligence/trendDetectionAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */4 * * *',
    category: 'behavioral',
    description: 'Detects emerging trends in visitor behavior, market signals, and enrollment patterns. Emits opportunity/warning alerts. Every 4 hours.',
  },
  {
    agent_name: 'Analytics_Agent',
    agent_type: 'analytics',
    module: 'intelligence',
    source_file: 'backend/src/services/agents/intelligence/analyticsAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'ai_ops',
    description: 'On-demand analytics: generates custom reports, answers data questions, and produces visualization-ready datasets.',
  },
  {
    agent_name: 'Opportunity_Detection_Agent',
    agent_type: 'opportunity_detection',
    module: 'intelligence',
    source_file: 'backend/src/services/agents/intelligence/opportunityDetectionAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */2 * * *',
    category: 'behavioral',
    description: 'Scans leads, visitors, and market data to surface revenue opportunities and high-potential prospects. Every 2 hours.',
  },

  // ─── Governance Department ─────────────────────────────────────────────────
  {
    agent_name: 'Policy_Agent',
    agent_type: 'policy',
    module: 'governance',
    source_file: 'backend/src/services/agents/governance/policyAgent.ts',
    trigger_type: 'cron',
    schedule: '0 2 * * *',
    category: 'governance_ops',
    description: 'Audits system operations against governance policies: data retention, AI autonomy limits, compliance requirements. Daily at 2am.',
  },
  {
    agent_name: 'Risk_Agent',
    agent_type: 'risk',
    module: 'governance',
    source_file: 'backend/src/services/agents/governance/riskAgent.ts',
    trigger_type: 'cron',
    schedule: '0 * * * *',
    category: 'governance_ops',
    description: 'Evaluates operational risk: agent error trends, data quality issues, security posture, and resource contention. Hourly.',
  },
  {
    agent_name: 'Approval_Agent',
    agent_type: 'approval',
    module: 'governance',
    source_file: 'backend/src/services/agents/governance/approvalAgent.ts',
    trigger_type: 'event_driven',
    schedule: '',
    category: 'governance_ops',
    description: 'Gates high-risk agent actions: reviews confidence scores, enforces approval workflows, and logs authorization decisions.',
  },

  // --- OpenClaw Autonomous Outreach Network ---
  {
    agent_name: 'OpenclawSupervisorAgent',
    agent_type: 'openclaw_supervisor',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawSupervisorAgent.ts',
    trigger_type: 'cron',
    schedule: '*/2 * * * *',
    category: 'openclaw',
    description: 'Task queue management, prioritization, concurrency enforcement, and stuck-task detection for the OpenClaw outreach network.',
    config: {
      max_concurrent_tasks: 3,
      stuck_task_threshold_ms: 600000,
      platform_rate_limits: {
        reddit: { max_posts_per_hour: 3, min_delay_ms: 120000, daily_cap: 15 },
        linkedin: { max_posts_per_hour: 2, min_delay_ms: 180000, daily_cap: 10 },
        hackernews: { max_posts_per_hour: 2, min_delay_ms: 300000, daily_cap: 8 },
        quora: { max_posts_per_hour: 3, min_delay_ms: 120000, daily_cap: 12 },
        devto: { max_posts_per_hour: 2, min_delay_ms: 180000, daily_cap: 10 },
        medium: { max_posts_per_hour: 1, min_delay_ms: 300000, daily_cap: 5 },
      },
    },
  },
  {
    agent_name: 'OpenclawMarketSignalAgent',
    agent_type: 'openclaw_research',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawMarketSignalAgent.ts',
    trigger_type: 'cron',
    schedule: '*/30 * * * *',
    category: 'openclaw',
    description: 'Scans Reddit, LinkedIn, HackerNews, Quora, Dev.to, and Medium for AI-related conversations matching target keywords.',
    config: {
      keywords: ['AI training', 'enterprise AI', 'AI leadership', 'AI upskilling', 'AI transformation', 'GenAI workforce', 'AI bootcamp'],
      platforms: ['reddit', 'hackernews', 'devto'],
      max_signals_per_scan: 50,
      require_approval: true,
    },
  },
  {
    agent_name: 'OpenclawConversationDetectionAgent',
    agent_type: 'openclaw_detection',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawConversationDetectionAgent.ts',
    trigger_type: 'cron',
    schedule: '5,35 * * * *',
    category: 'openclaw',
    description: 'Scores discovered signals for relevance, engagement potential, and risk. Queues high-scoring signals for content generation.',
    config: {
      relevance_threshold: 0.6,
      engagement_threshold: 0.4,
      risk_threshold: 0.7,
      max_queue_per_run: 20,
    },
  },
  {
    agent_name: 'OpenclawContentResponseAgent',
    agent_type: 'openclaw_content',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawContentResponseAgent.ts',
    trigger_type: 'cron',
    schedule: '10,40 * * * *',
    category: 'openclaw',
    description: 'Generates educational, platform-appropriate responses via LLM for queued signals. Creates draft responses pending approval.',
    config: {
      default_tone: 'educational',
      max_response_length: 1500,
      require_approval: true,
      utm_campaign: 'openclaw',
    },
  },
  {
    agent_name: 'OpenclawQualityGateAgent',
    agent_type: 'openclaw_quality_gate',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawQualityGateAgent.ts',
    trigger_type: 'cron',
    schedule: '5,20,35,50 * * * *',
    category: 'openclaw',
    description: 'Quality gate safety net for all automated platforms. Picks up rate-limited drafts, re-evaluates quality, and approves or rejects. Covers all API_POSTING platforms by default.',
    config: {
      max_reviews_per_run: 20,
    },
  },
  {
    agent_name: 'OpenclawBrowserWorkerAgent',
    agent_type: 'openclaw_browser',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawBrowserWorkerAgent.ts',
    trigger_type: 'cron',
    schedule: '15,45 * * * *',
    category: 'openclaw',
    description: 'Manages Playwright browser sessions to post approved responses. Handles authentication, screenshots, and session health.',
    config: {
      min_delay_ms: 2000,
      max_delay_ms: 8000,
      screenshot_on_post: true,
      headless: true,
    },
  },
  {
    agent_name: 'OpenclawLearningOptimizationAgent',
    agent_type: 'openclaw_learning',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawLearningOptimizationAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */4 * * *',
    category: 'openclaw',
    description: 'Analyzes engagement metrics by tone, timing, and topic. Creates learning entries and auto-optimizes strategy when confidence >= 0.7.',
    config: {
      min_sample_size: 10,
      confidence_threshold: 0.7,
      auto_apply_learnings: false,
    },
  },
  {
    agent_name: 'OpenclawInfraMonitorAgent',
    agent_type: 'openclaw_infra_monitor',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawInfraMonitorAgent.ts',
    trigger_type: 'cron',
    schedule: '*/5 * * * *',
    category: 'openclaw',
    description: 'Monitors browser session health. Detects captchas, crashes, and rate limits. Self-heals sessions and creates tickets for persistent failures.',
    config: {
      health_threshold: 0.3,
      max_consecutive_errors: 5,
      auto_restart_sessions: true,
    },
  },
  {
    agent_name: 'OpenclawTechResearchAgent',
    agent_type: 'openclaw_tech_research',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawTechResearchAgent.ts',
    trigger_type: 'cron',
    schedule: '0 6 * * *',
    category: 'openclaw',
    description: 'Daily scan of Playwright releases, anti-bot detection changes, and platform API updates. Logs findings as tech_update learnings.',
  },
  {
    agent_name: 'OpenclawAuthorityContentAgent',
    agent_type: 'openclaw_authority_content',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawAuthorityContentAgent.ts',
    trigger_type: 'cron',
    schedule: '0 8 * * *',
    category: 'openclaw',
    description: 'Daily authority content generator. Synthesizes recent signals into LinkedIn thought-leadership drafts. Groups signals by topic, uses best-performing tones from learnings.',
    config: {
      max_posts_per_run: 2,
      signal_window_hours: 48,
      base_url: 'https://enterprise.colaberry.ai',
    },
  },
  {
    agent_name: 'OpenclawEngagementMonitorAgent',
    agent_type: 'openclaw_engagement_monitor',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawEngagementMonitorAgent.ts',
    trigger_type: 'cron',
    schedule: '0,30 * * * *',
    category: 'openclaw',
    description: 'Scans posted responses and authority content for new engagement (comments/replies) via Dev.to, Hashnode, and Discourse APIs. Scores intent and detects role seniority.',
    config: {
      max_items_per_run: 20,
    },
  },
  {
    agent_name: 'OpenclawResponseOrchestratorAgent',
    agent_type: 'openclaw_response_orchestrator',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawResponseOrchestratorAgent.ts',
    trigger_type: 'cron',
    schedule: '10,25,40,55 * * * *',
    category: 'openclaw',
    description: 'Generates conversation follow-up drafts for new high-intent engagement events. Builds conversation chains and creates ResponseQueue entries with 48h expiry.',
    config: {
      min_intent_score: 0.3,
      max_per_run: 5,
      expiry_hours: 48,
    },
  },
  {
    agent_name: 'OpenclawFollowUpAgent',
    agent_type: 'openclaw_follow_up',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawFollowUpAgent.ts',
    trigger_type: 'cron',
    schedule: '0 10 * * *',
    category: 'openclaw',
    description: 'Daily follow-up agent for high-intent conversations that went silent after 48h+. Generates subtle follow-ups (max 3/day) and expires stale ResponseQueue drafts.',
    config: {
      min_intent_score: 0.6,
      max_follow_ups_per_run: 3,
      stale_hours: 48,
    },
  },
  {
    agent_name: 'OpenclawLinkedInFlowAgent',
    agent_type: 'openclaw_linkedin_flow',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawLinkedInFlowAgent.ts',
    trigger_type: 'cron',
    schedule: '0 9,15 * * 1-5',
    category: 'openclaw',
    description: 'Generates LinkedIn action suggestions: comments on signals, connection requests for high-intent engagers, DM follow-ups. All actions human-in-the-loop — NEVER auto-executes.',
    config: {
      max_comments: 5,
      max_connections: 3,
      max_dms: 2,
    },
  },

  {
    agent_name: 'OpenclawLinkedInCommentMonitorAgent',
    agent_type: 'openclaw_linkedin_comment_monitor',
    module: 'openclaw',
    source_file: 'backend/src/services/agents/openclaw/openclawLinkedInCommentMonitorAgent.ts',
    trigger_type: 'cron',
    schedule: '0 8,12,16 * * 1-5',
    category: 'openclaw',
    description: 'Periodically scans tracked LinkedIn posts for new comments. Generates reply drafts for new commenters and queues them for manual posting. Runs 3x/day on weekdays.',
    config: {
      max_posts_per_run: 10,
    },
  },

  // --- Reporting Department agents ---
  {
    agent_name: 'KnowledgeGraphBuilderAgent',
    agent_type: 'knowledge_graph_builder',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/knowledgeGraphBuilderAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */2 * * *',
    category: 'reporting',
    description: 'Scans all system entities (campaigns, leads, agents, students, cohorts, curriculum) and builds/updates the Cory Knowledge Graph with nodes and relationship edges. Runs every 2 hours.',
  },
  {
    agent_name: 'ReportingIntelligenceAgent',
    agent_type: 'reporting_intelligence',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/reportingIntelligenceAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */4 * * *',
    category: 'reporting',
    description: 'Orchestrator for the Reporting Department. Scans system data every 4 hours, prioritizes analytics tasks, assigns reporting sub-agents, and publishes insights to Intelligence OS.',
  },
  {
    agent_name: 'InsightDiscoveryAgent',
    agent_type: 'insight_discovery',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/insightDiscoveryAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */6 * * *',
    category: 'reporting',
    description: 'Detects patterns and anomalies across campaigns, student behavior, conversions, agent performance, and curriculum engagement. Scores each insight by confidence, impact, urgency, and data strength.',
  },
  {
    agent_name: 'VisualizationAgent',
    agent_type: 'visualization_generation',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/visualizationAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'reporting',
    description: 'Transforms insights into visualization specs (charts, funnels, heatmaps, timelines, trend graphs, comparisons, entity maps) compatible with Intelligence OS dashboards.',
  },
  {
    agent_name: 'NarrativeAgent',
    agent_type: 'narrative_generation',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/narrativeAgent.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'reporting',
    description: 'Converts data insights into human-readable explanations with likely causes and actionable recommendations. Powers Cory explain, research, and recommend modes.',
  },
  {
    agent_name: 'TrendAnalysisAgent',
    agent_type: 'trend_analysis',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/trendAnalysisAgent.ts',
    trigger_type: 'cron',
    schedule: '0 3 * * *',
    category: 'reporting',
    description: 'Identifies long-term patterns across 7-day, 30-day, and 90-day windows. Tracks campaign performance trends, student learning velocity, curriculum improvement impact, conversion trends, and revenue patterns.',
  },
  {
    agent_name: 'MarketingReportingAgent',
    agent_type: 'department_reporter',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/departmentReporterAgent.ts',
    trigger_type: 'cron',
    schedule: '0 5 * * *',
    category: 'reporting',
    description: 'Analyzes Marketing department metrics and generates KPI snapshots. Tracks campaign ROI, open/reply rates, cost per lead, and funnel velocity.',
    config: { department: 'Marketing' },
  },
  {
    agent_name: 'AdmissionsReportingAgent',
    agent_type: 'department_reporter',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/departmentReporterAgent.ts',
    trigger_type: 'cron',
    schedule: '0 5 * * *',
    category: 'reporting',
    description: 'Analyzes Admissions department metrics and generates KPI snapshots. Tracks conversion rate, appointment show rate, pipeline velocity, and average deal cycle.',
    config: { department: 'Admissions' },
  },
  {
    agent_name: 'EducationReportingAgent',
    agent_type: 'department_reporter',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/departmentReporterAgent.ts',
    trigger_type: 'cron',
    schedule: '0 5 * * *',
    category: 'reporting',
    description: 'Analyzes Education department metrics and generates KPI snapshots. Tracks completion rates, assignment scores, session attendance, and curriculum coverage.',
    config: { department: 'Education' },
  },
  {
    agent_name: 'StudentSuccessReportingAgent',
    agent_type: 'department_reporter',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/departmentReporterAgent.ts',
    trigger_type: 'cron',
    schedule: '0 5 * * *',
    category: 'reporting',
    description: 'Analyzes Student Success department metrics and generates KPI snapshots. Tracks at-risk count, engagement score, satisfaction proxy, and retention rate.',
    config: { department: 'Student_Success' },
  },
  {
    agent_name: 'PlatformReportingAgent',
    agent_type: 'department_reporter',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/departmentReporterAgent.ts',
    trigger_type: 'cron',
    schedule: '0 5 * * *',
    category: 'reporting',
    description: 'Analyzes Platform department metrics and generates KPI snapshots. Tracks uptime, error rate, page load times, and agent fleet health.',
    config: { department: 'Platform' },
  },
  {
    agent_name: 'AlumniReportingAgent',
    agent_type: 'department_reporter',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/departmentReporterAgent.ts',
    trigger_type: 'cron',
    schedule: '0 5 * * *',
    category: 'reporting',
    description: 'Analyzes Alumni department metrics and generates KPI snapshots. Tracks reengagement rate, referral count, and community activity.',
    config: { department: 'Alumni' },
  },
  {
    agent_name: 'PartnershipsReportingAgent',
    agent_type: 'department_reporter',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/departmentReporterAgent.ts',
    trigger_type: 'cron',
    schedule: '0 5 * * *',
    category: 'reporting',
    description: 'Analyzes Partnerships department metrics and generates KPI snapshots. Tracks active partnerships, partner pipeline value, and training utilization.',
    config: { department: 'Partnerships' },
  },
  {
    agent_name: 'ExecutiveBriefingReportingAgent',
    agent_type: 'executive_briefing_reporting',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/executiveBriefingReportingAgent.ts',
    trigger_type: 'cron',
    schedule: '0 7 * * *',
    category: 'reporting',
    description: 'Generates daily executive summaries including new leads, admissions conversations, enrollments, revenue, campaign performance, system health, and top insights. Weekly strategic briefings on Mondays.',
  },
  {
    agent_name: 'ExperimentRecommendationAgent',
    agent_type: 'experiment_recommendation',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/experimentRecommendationAgent.ts',
    trigger_type: 'cron',
    schedule: '0 8 * * 1',
    category: 'reporting',
    description: 'Weekly agent that proposes experiments when insights indicate improvement potential. Creates experiment proposals and auto-generates tickets for testing new messaging, lesson structures, or admissions scripts.',
  },
  {
    agent_name: 'RevenueOpportunityAgent',
    agent_type: 'revenue_opportunity_detection',
    module: 'reporting',
    // R11: the executor now lives in aiOpsScheduler's SCHEDULE_REGISTRY, not in the file
    // below. That file registers itself as a module-load side effect and nothing imports
    // it, so it never ran. The source_file points at where the work is, which is the
    // service, so a reader following this row arrives somewhere that executes.
    source_file: 'backend/src/services/reporting/revenueOpportunityService.ts',
    trigger_type: 'cron',
    schedule: '0 */8 * * *',
    // R11: true because it now actually runs. It sat false while also claiming a cron, and
    // the pair read as "configured, idle, healthy" on every surface — run_count 0 with
    // error_count 0, because zero errors is what zero runs looks like.
    enabled: true,
    category: 'reporting',
    description: 'Every eight hours, lists leads scoring 70 or above as high-intent opportunities, '
      + 'highest score first and capped. This is a WORKLIST of inbound signals, not a sales '
      + 'pipeline: scored leads and late-stage leads are disjoint populations in this data. '
      + 'Estimated value is modelled from the score, not measured from anything agreed.',
  },
  {
    agent_name: 'AgentPerformanceAnalyticsAgent',
    agent_type: 'agent_performance_analytics',
    module: 'reporting',
    source_file: 'backend/src/services/agents/reporting/agentPerformanceAnalyticsAgent.ts',
    trigger_type: 'cron',
    schedule: '0 4 * * *',
    category: 'reporting',
    description: 'Analyzes performance of all agents across the system. Tracks tickets completed, impact on KPIs, system improvements, and campaign performance impact. Generates agent ranking insights.',
  },

  // --- Department Strategy Architect agents (16) ---
  // Agent Ticket Standard audit (2026-08-18, session CC-20260818-a7d2): all 16 share one
  // engine (strategyArchitectAgent.ts / departmentInitiativeEngine.ts), re-verified against
  // that engine's real exported functions for tools_granted (never boilerplate/aspirational —
  // directive Step 4). Each description now also states why no recurring resolver is
  // registered (directive Step 6): `Initiative.status` (the model backing every one of these
  // 16 agents' tickets) has zero write paths anywhere in this codebase today — nothing, human
  // or automated, ever transitions it away from 'planned' — so there is no live signal to
  // build an honest resolver against yet. A time-based/elapsed-age fallback is permanently
  // banned in this repo, so these tickets stay open rather than being force-closed.
  {
    agent_name: 'ExecutiveStrategyArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Executive Office. Evaluates organizational health, identifies cross-department alignment opportunities, and generates executive-level initiatives. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'executive', agent_name: 'ExecutiveStrategyArchitect' },
  },
  {
    agent_name: 'GovernanceStrategyArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '2 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Governance & Compliance. Monitors compliance posture, identifies risk patterns, and ensures policy adherence across departments. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'governance', agent_name: 'GovernanceStrategyArchitect' },
  },
  {
    agent_name: 'StrategyFuturesArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '4 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Strategy & Analytics. Drives data-driven planning, forecasting accuracy, and strategic initiative pipeline. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'strategy', agent_name: 'StrategyFuturesArchitect' },
  },
  {
    agent_name: 'FinanceIntelligenceArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '6 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Finance. Optimizes cost structures, revenue forecasting accuracy, and scholarship allocation efficiency. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'finance', agent_name: 'FinanceIntelligenceArchitect' },
  },
  {
    agent_name: 'OperationsOptimizationArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '8 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Operations. Drives workflow optimization, quality assurance improvements, and process automation. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'operations', agent_name: 'OperationsOptimizationArchitect' },
  },
  {
    agent_name: 'OrchestrationEcosystemArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '10 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Orchestration. Coordinates agent fleet performance, decision simulation, and system-wide optimization. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'orchestration', agent_name: 'OrchestrationEcosystemArchitect' },
  },
  {
    agent_name: 'InsightArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '12 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Intelligence & AI Ops. Identifies anomaly patterns, generates strategic insights, and improves autonomous operations. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'intelligence', agent_name: 'InsightArchitect' },
  },
  {
    agent_name: 'PartnershipExpansionArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '14 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Partnerships. Identifies expansion opportunities, strengthens corporate relationships, and develops institutional alliances. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'partnerships', agent_name: 'PartnershipExpansionArchitect' },
  },
  {
    agent_name: 'GrowthExperimentArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '16 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Growth. Designs growth experiments, scans for expansion opportunities, and drives partnership development. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'growth', agent_name: 'GrowthExperimentArchitect' },
  },
  {
    agent_name: 'MarketingAutomationArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '18 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Marketing. Optimizes lead generation, content strategy, campaign performance, and brand positioning. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'marketing', agent_name: 'MarketingAutomationArchitect' },
  },
  {
    // Marketing department, funnel performance analysis. Registered 2026-10-06:
    // the module had existed since the department tree was written and was
    // DEAD CODE — nothing imported it, no AiAgent row carried its name, and
    // runAgent() returns null on a findOne miss, so a cron entry alone would
    // have fired into a silent no-op. The schedule here must stay identical to
    // its SCHEDULE_REGISTRY row in aiOpsScheduler.ts ('25 */6 * * *'); a
    // disagreement is what the cron-registry ratchet reports.
    // Seeded ENABLED, unlike MarketingPublishingWorker: this agent only runs
    // SELECTs. It writes no campaign, lead or email row and sends nothing, so
    // there is no blast radius to hold for review, and the admin pause button
    // still stops it through runAgent()'s enabled/paused gate.
    agent_name: 'DeptCampaignPerformanceAgent',
    agent_type: 'performance_tracker',
    module: 'campaignPerformanceAgent',
    source_file: 'backend/src/services/agents/departments/marketing/campaignPerformanceAgent.ts',
    trigger_type: 'cron',
    schedule: '25 */6 * * *',
    category: 'reporting',
    description:
      'Marketing funnel performance analysis. Per active campaign: enrolled leads, emails sent/pending/failed, the bounded failure rate, and a healthy/degraded/empty verdict. READ-ONLY - three bounded SELECTs, no writes, nothing sent. Output is PARTITIONED BY TENANT: one action per tenant_id, so no report ever mixes two tenants, and campaigns with no tenant form their own partition. campaigns_processed is derived from the report array, not a counter, after the previous version reported 0 while analysing 6.',
    enabled: true,
  },
  {
    agent_name: 'AdmissionsConversionArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '20 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Admissions. Improves enrollment pipeline, student recruitment efficiency, and conversion optimization. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'admissions', agent_name: 'AdmissionsConversionArchitect' },
  },
  {
    agent_name: 'InfrastructureEvolutionArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '22 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Infrastructure. Monitors system health, security posture, AI model performance, and reliability improvements. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'infrastructure', agent_name: 'InfrastructureEvolutionArchitect' },
  },
  {
    agent_name: 'PlatformInnovationArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '24 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Platform. Drives UX optimization, deployment improvements, and performance monitoring enhancements. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'platform', agent_name: 'PlatformInnovationArchitect' },
  },
  {
    agent_name: 'LearningInnovationArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '26 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Education. Innovates curriculum design, content generation methods, and learning outcome measurement. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'education', agent_name: 'LearningInnovationArchitect' },
  },
  {
    agent_name: 'StudentSuccessArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '28 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Student Success. Improves retention, mentoring programs, learning outcomes, and student experience. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'student_success', agent_name: 'StudentSuccessArchitect' },
  },
  {
    agent_name: 'AlumniNetworkArchitect',
    agent_type: 'dept_strategy_architect',
    module: 'strategyArchitectAgent',
    source_file: 'backend/src/services/agents/strategy/strategyArchitectAgent.ts',
    trigger_type: 'cron',
    schedule: '30 */6 * * *',
    category: 'dept_strategy',
    description: 'Strategic planning agent for Alumni Relations. Strengthens post-graduation engagement, referral programs, and community building. No recurring resolver registered yet: Initiative.status has no write path in this codebase today, so tickets stay open until a genuine terminal-state signal exists (never time-based auto-close).',
    tools_granted: ['evaluate_department_health', 'identify_strategic_opportunities', 'create_strategic_initiative', 'generate_initiative_tickets', 'llm_strategy_analysis'],
    config: { department_slug: 'alumni', agent_name: 'AlumniNetworkArchitect' },
  },

  // --- Security Operations Department (8 agents) ---
  {
    agent_name: 'SecurityDirectorAgent',
    agent_type: 'security_director',
    module: 'security',
    source_file: 'backend/src/services/agents/security/securityDirectorAgent.ts',
    trigger_type: 'cron',
    schedule: '*/10 * * * *',
    category: 'security_ops',
    description: 'Coordinator agent for Security Operations. Aggregates recent security events, checks open tickets, monitors subordinate agent health, and creates tickets for unaddressed critical threats.',
  },
  {
    agent_name: 'SecretDetectionAgent',
    agent_type: 'secret_detection',
    module: 'security',
    source_file: 'backend/src/services/agents/security/secretDetectionAgent.ts',
    trigger_type: 'cron',
    schedule: '0 */4 * * *',
    category: 'security_ops',
    description: 'Scans source files for leaked secrets: AWS keys, private keys, connection strings, JWT tokens, API keys, and platform-specific credentials. Every 4 hours.',
  },
  {
    agent_name: 'CodeSecurityAuditAgent',
    agent_type: 'code_security',
    module: 'security',
    source_file: 'backend/src/services/agents/security/codeSecurityAuditAgent.ts',
    trigger_type: 'cron',
    schedule: '0 3 * * *',
    category: 'security_ops',
    description: 'Static analysis for SQL injection, XSS, command injection, eval usage, and path traversal vulnerabilities in backend TypeScript files. Daily at 3 AM.',
  },
  {
    agent_name: 'DependencySecurityAgent',
    agent_type: 'dependency_security',
    module: 'security',
    source_file: 'backend/src/services/agents/security/dependencySecurityAgent.ts',
    trigger_type: 'cron',
    schedule: '0 4 * * *',
    category: 'security_ops',
    description: 'Runs npm audit on backend and frontend projects to detect vulnerable dependencies. Creates tickets for critical and high CVEs. Daily at 4 AM.',
  },
  {
    agent_name: 'RuntimeThreatMonitorAgent',
    agent_type: 'runtime_threat',
    module: 'security',
    source_file: 'backend/src/services/agents/security/runtimeThreatMonitorAgent.ts',
    trigger_type: 'cron',
    schedule: '*/5 * * * *',
    category: 'security_ops',
    description: 'Monitors runtime activity for scraping detection (high-volume visitors) and agent failure spikes. Every 5 minutes.',
  },
  {
    agent_name: 'AccessControlGuardianAgent',
    agent_type: 'access_control',
    module: 'security',
    source_file: 'backend/src/services/agents/security/accessControlGuardianAgent.ts',
    trigger_type: 'cron',
    schedule: '0 5 * * *',
    category: 'security_ops',
    description: 'Audits route definitions for missing authentication middleware. Checks admin routes for requireAdmin, mutation endpoints for auth guards. Daily at 5 AM.',
  },
  {
    agent_name: 'AISafetyMonitorAgent',
    agent_type: 'ai_safety',
    module: 'security',
    source_file: 'backend/src/services/agents/security/aiSafetyMonitorAgent.ts',
    trigger_type: 'cron',
    schedule: '2,7,12,17,22,27,32,37,42,47,52,57 * * * *',
    category: 'security_ops',
    description: 'Scans recent visitor chat messages for prompt injection attempts: system prompt overrides, role impersonation, jailbreaks, command probes. Every 5 minutes (offset).',
  },
  {
    agent_name: 'AgentBehaviorMonitorAgent',
    agent_type: 'agent_behavior',
    module: 'security',
    source_file: 'backend/src/services/agents/security/agentBehaviorMonitorAgent.ts',
    trigger_type: 'cron',
    schedule: '5,15,25,35,45,55 * * * *',
    category: 'security_ops',
    description: 'Monitors agent fleet for anomalies: stuck agents (running >15min), error spikes (>5/hr), and execution duration outliers (>3x average). Every 10 minutes.',
    // Registration-time hardening (2026-08-19) — added retroactively: this was
    // the one real registered ticket-creating agent found missing
    // tools_granted entirely during the Agent Ticket Standard hardening pass
    // (Step 4). Matches its real, current behavior in
    // agentBehaviorMonitorAgent.ts exactly — the 3 detect_* capabilities are
    // its 3 anomaly checks, create_security_alerts is its DepartmentEvent
    // writes, create_tickets is its stuck-agent ticket creation. Never
    // boilerplate/aspirational (directive Step 4) — verified against the
    // function body, not assumed.
    tools_granted: [
      'detect_stuck_agents',
      'detect_agent_error_spikes',
      'detect_agent_duration_anomalies',
      'create_security_alerts',
      'create_tickets',
    ],
  },
  {
    agent_name: 'AdmissionsKnowledgeSyncAgent',
    agent_type: 'monitor',
    module: 'admissionsKnowledgeSyncAgent',
    source_file: 'backend/src/services/agents/admissions/admissionsKnowledgeSyncAgent.ts',
    trigger_type: 'cron',
    schedule: '0 3 * * *',
    category: 'admissions',
    description: 'Crawls public website pages daily and auto-updates Maya knowledge base entries when content changes. Detects stale entries and flags them for review.',
  },

  // --- Department Super Agents ---
  {
    agent_name: 'CampaignOpsSuperAgent',
    agent_type: 'super_agent',
    module: 'superAgents',
    source_file: 'backend/src/services/agents/departments/superAgents/campaignOpsSuperAgent.ts',
    trigger_type: 'cron',
    schedule: '3,33 * * * *',
    category: 'dept_super',
    description: 'Aggregates signals from CampaignHealthScanner, RepairAgent, QAAgent, SelfHealingAgent. Detects anomalies and produces department report for Campaign Operations.',
  },
  {
    agent_name: 'LeadIntelligenceSuperAgent',
    agent_type: 'super_agent',
    module: 'superAgents',
    source_file: 'backend/src/services/agents/departments/superAgents/leadIntelligenceSuperAgent.ts',
    trigger_type: 'cron',
    schedule: '5,35 * * * *',
    category: 'dept_super',
    description: 'Aggregates signals from lead scoring, enrichment, routing, and qualification agents. Produces department report for Lead Intelligence.',
  },
  {
    agent_name: 'ContentEngineSuperAgent',
    agent_type: 'super_agent',
    module: 'superAgents',
    source_file: 'backend/src/services/agents/departments/superAgents/contentEngineSuperAgent.ts',
    trigger_type: 'cron',
    schedule: '7,37 * * * *',
    category: 'dept_super',
    description: 'Aggregates signals from content optimization, copy variant, and subject line agents. Produces department report for Content Engine.',
  },
  {
    agent_name: 'AnalyticsEngineSuperAgent',
    agent_type: 'super_agent',
    module: 'superAgents',
    source_file: 'backend/src/services/agents/departments/superAgents/analyticsEngineSuperAgent.ts',
    trigger_type: 'cron',
    schedule: '9,39 * * * *',
    category: 'dept_super',
    description: 'Aggregates signals from KPI, cohort, funnel, and campaign analytics agents. Produces department report for Analytics Engine.',
  },
  {
    agent_name: 'SystemResilienceSuperAgent',
    agent_type: 'super_agent',
    module: 'superAgents',
    source_file: 'backend/src/services/agents/departments/superAgents/systemResilienceSuperAgent.ts',
    trigger_type: 'cron',
    schedule: '11,41 * * * *',
    category: 'dept_super',
    description: 'Aggregates signals from error recovery, system health, database optimizer, and cache manager agents. Produces department report for System Resilience.',
  },
  {
    agent_name: 'AdmissionsSuperAgent',
    agent_type: 'super_agent',
    module: 'superAgents',
    source_file: 'backend/src/services/agents/departments/superAgents/admissionsSuperAgent.ts',
    trigger_type: 'cron',
    schedule: '13,43 * * * *',
    category: 'dept_super',
    description: 'Aggregates signals from all admissions intelligence and operations agents. Produces department report for Admissions.',
  },
  {
    agent_name: 'PartnershipSuperAgent',
    agent_type: 'super_agent',
    module: 'superAgents',
    source_file: 'backend/src/services/agents/departments/superAgents/partnershipSuperAgent.ts',
    trigger_type: 'cron',
    schedule: '15,45 * * * *',
    category: 'dept_super',
    description: 'Aggregates signals from partner outreach and performance agents. Produces department report for Partnerships.',
  },
  {
    agent_name: 'FinanceSuperAgent',
    agent_type: 'super_agent',
    module: 'superAgents',
    source_file: 'backend/src/services/agents/departments/superAgents/financeSuperAgent.ts',
    trigger_type: 'cron',
    schedule: '17,47 * * * *',
    category: 'dept_super',
    description: 'Aggregates signals from budget, ROI, and cost optimization agents. Produces department report for Finance.',
  },
  {
    agent_name: 'OfferRoutingAgent',
    agent_type: 'lead_intelligence',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/agents/offerRoutingAgent.ts',
    trigger_type: 'cron',
    schedule: '30 */6 * * *',
    category: 'outbound',
    description: 'Classifies unrouted leads into offer pipelines (accelerator/advisory/custom_build/enterprise). Runs every 6 hours.',
    config: {},
  },
  {
    agent_name: 'PortfolioGitHubSyncAgent',
    agent_type: 'github_automation',
    module: 'schedulerService',
    source_file: 'backend/src/services/githubIntegrationService.ts',
    trigger_type: 'cron',
    schedule: '15 2 * * *',
    category: 'accelerator',
    description:
      'Daily batch sync of GitHub activity for all active enrolled students. Fetches commits_last_7d, open_prs, total_stars, and contribution_graph_json for every enrollment with a connected repository. Per-student failures are isolated — one failure does not abort others. Webhook-triggered syncs handle real-time push events; this job is the fallback.',
  },

  // --- AI Workforce directors (orgRegistry.ts) — one tool + one action each,
  // gated by workforceAgentRuntime.ts's hard kill-switch/safe-mode/enabled
  // check (see docs/trust-audit/2026-07-30-ai-workforce-activation.md). Ship
  // enabled: true — each is individually toggleable via the admin dashboard
  // or ai_agents.enabled without a redeploy, and the global kill switch stops
  // all of them at once. ---
  {
    agent_name: 'WorkforceStudentSuccessDirector',
    agent_type: 'workforce_director',
    module: 'workforce',
    source_file: 'backend/src/services/workforce/directorActions.ts',
    trigger_type: 'cron',
    schedule: '0 6 * * *',
    category: 'workforce_director',
    description: 'Marcus Bell. Reads the daily at-risk-student signal and flags the top one as a WorkforceTask. No LLM call.',
    enabled: true,
  },
  {
    agent_name: 'WorkforceCurriculumDirector',
    agent_type: 'workforce_director',
    module: 'workforce',
    source_file: 'backend/src/services/workforce/directorActions.ts',
    trigger_type: 'cron',
    schedule: '10 6 * * *',
    category: 'workforce_director',
    description: 'Dr. Elena Vasquez. Reads the daily curriculum-quality signal and flags the top gap as a WorkforceTask. No LLM call.',
    enabled: true,
  },
  {
    agent_name: 'WorkforceCareerDirector',
    agent_type: 'workforce_director',
    module: 'workforce',
    source_file: 'backend/src/services/workforce/directorActions.ts',
    trigger_type: 'cron',
    schedule: '20 6 * * *',
    category: 'workforce_director',
    description: 'Jordan Ellis. Reads the daily employment-readiness signal and flags the gap as a WorkforceTask. No LLM call.',
    enabled: true,
  },
  {
    agent_name: 'WorkforceCertificationDirector',
    agent_type: 'workforce_director',
    module: 'workforce',
    source_file: 'backend/src/services/workforce/directorActions.ts',
    trigger_type: 'cron',
    schedule: '30 6 * * *',
    category: 'workforce_director',
    description: 'Nadia Farouk. Reads the daily certification pass-probability signal and flags the risk as a WorkforceTask. No LLM call.',
    enabled: true,
  },
  {
    agent_name: 'WorkforceFinanceDirector',
    agent_type: 'workforce_director',
    module: 'workforce',
    source_file: 'backend/src/services/workforce/directorActions.ts',
    trigger_type: 'cron',
    schedule: '40 6 * * *',
    category: 'workforce_director',
    description: 'Grace Okoro. Reads the daily unpaid-tuition signal and flags collections as a WorkforceTask. No LLM call.',
    enabled: true,
  },
  {
    agent_name: 'WorkforceOperationsDirector',
    agent_type: 'workforce_director',
    module: 'workforce',
    source_file: 'backend/src/services/workforce/directorActions.ts',
    trigger_type: 'cron',
    schedule: '*/15 * * * *',
    category: 'workforce_director',
    description: 'Ravi Kapoor. Reads the attendance signal and flags a WorkforceTask when it drops below threshold. No LLM call.',
    enabled: true,
  },
  {
    agent_name: 'WorkforceCommunityDirector',
    agent_type: 'workforce_director',
    module: 'workforce',
    source_file: 'backend/src/services/workforce/directorActions.ts',
    trigger_type: 'cron',
    schedule: '50 6 * * *',
    category: 'workforce_director',
    description: 'Diego Morales. Reads the portfolio-sharing signal and flags a WorkforceTask when artifacts lag active students. No LLM call.',
    enabled: true,
  },
  {
    agent_name: 'WorkforceTechnologyDirector',
    agent_type: 'workforce_director',
    module: 'workforce',
    source_file: 'backend/src/services/workforce/directorActions.ts',
    trigger_type: 'cron',
    schedule: '7,22,37,52 * * * *',
    category: 'workforce_director',
    description: 'Alex Kim. Reads the ai_agents registry for the worst unhealthy agent and flags it as a WorkforceTask. No LLM call.',
    enabled: true,
  },
  {
    agent_name: 'WorkforceResearchDirector',
    agent_type: 'workforce_director',
    module: 'workforce',
    source_file: 'backend/src/services/workforce/directorActions.ts',
    trigger_type: 'cron',
    schedule: '0 7 * * 0',
    category: 'workforce_director',
    description: 'Dr. Kenji Watanabe. Weekly digest of the top 3 ranked school signals, sent as one WorkforceMessage to Curriculum. No LLM call.',
    enabled: true,
  },
  {
    agent_name: 'WorkforceMarketingDirector',
    agent_type: 'workforce_director',
    module: 'workforce',
    source_file: 'backend/src/services/workforce/directorActions.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'workforce_director',
    description: 'Sofia Lindqvist. Manual-trigger only. Drafts ONE content idea (one gpt-4o-mini call) grounded in the top ranked signal and queues it in proposed_agent_actions for human review — never posts or sends.',
    enabled: true,
  },

  // --- BC #10099862873 P1 item 1: previously ran untracked in aiOpsScheduler.ts,
  // invisible to cronHealthAlertService.ts's error-rate/missed-run alerting ---
  {
    agent_name: 'AutonomousRequirementExpansion',
    agent_type: 'action_planner',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/autonomousRequirementExpansionService.ts',
    trigger_type: 'cron',
    schedule: '3,18,33,48 * * * *',
    category: 'autonomous',
    description: 'Expands autonomous requirement discovery cycles.',
  },
  {
    agent_name: 'ProposalCleanupService',
    agent_type: 'maintenance',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/proposalCleanupService.ts',
    trigger_type: 'cron',
    schedule: '0 2 * * *',
    category: 'governance_ops',
    description: 'Expires stale governance proposals past their review window.',
  },
  {
    agent_name: 'CoryEvolutionCycle',
    agent_type: 'strategic_cycle',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/cory/coryBrain.ts',
    trigger_type: 'cron',
    schedule: '20 */6 * * *',
    category: 'executive',
    description: 'Cory self-evolution cycle — reviews and tunes its own strategic cycle behavior.',
  },
  {
    agent_name: 'DailyExecutiveBriefing',
    agent_type: 'executive_briefing',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/executiveBriefingService.ts',
    trigger_type: 'cron',
    schedule: '45 6 * * *',
    category: 'executive',
    description: 'Generates and sends the daily executive briefing email.',
  },
  {
    agent_name: 'WeeklyStrategicBriefing',
    agent_type: 'executive_briefing',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/executiveBriefingService.ts',
    trigger_type: 'cron',
    schedule: '45 6 * * 1',
    category: 'executive',
    description: 'Generates and sends the weekly strategic briefing email.',
  },
  {
    // C8.8 note for whoever reads this next: the row exists even though the job ships
    // DARK behind COMMERCIAL_WEEKLY_REPORT_ENABLED. Invariant (ii) of the cron registry
    // ratchet is "nothing a timer can fire runs without a seed row to track it", and the
    // timer is registered regardless of the flag - the flag decides what the run DOES,
    // not whether it fires. A disabled job with no seed row is still a run tracked
    // against nothing the day somebody sets the flag.
    agent_name: 'CommercializationWeeklyReport',
    // 'reporting' is a CATEGORY and not an agent_type. The two unions overlap in wording
    // and not in membership, so the obvious-looking value does not compile - which is the
    // good outcome, and the reason this comment exists rather than a second wrong guess.
    agent_type: 'executive_briefing_reporting',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/commercialization/weeklyCommercialReportJob.ts',
    trigger_type: 'cron',
    schedule: '15 8 * * 1',
    category: 'reporting',
    description: 'Weekly commercialization report. Dark until '
      + 'COMMERCIAL_WEEKLY_REPORT_ENABLED is set on exactly one scheduler instance.',
  },
  {
    agent_name: 'ExecutiveAwarenessEveningDigest',
    agent_type: 'digest',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/executiveBriefingService.ts',
    trigger_type: 'cron',
    schedule: '0 18 * * *',
    category: 'executive',
    description: 'Evening executive awareness digest.',
  },
  {
    agent_name: 'PaySimpleChargeLedgerSync',
    agent_type: 'scheduled_processor',
    module: 'schedulerService',
    source_file: 'backend/src/services/paysimpleChargeLedgerService.ts',
    trigger_type: 'cron',
    schedule: '15 0,6,12,18 * * *',
    category: 'reporting',
    description: 'Refreshes the PaySimple charge ledger (read-only) that the admin digest sums for cash and paying members.',
  },
  {
    agent_name: 'StrategicMetricCapture',
    agent_type: 'strategic_intelligence',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/strategic-intelligence/strategicStateStore.ts',
    trigger_type: 'cron',
    schedule: '*/15 * * * *',
    category: 'strategic',
    description: 'Captures a periodic strategic-state snapshot for trend/anomaly analysis.',
  },
  {
    agent_name: 'StrategicTrendAnalysis',
    agent_type: 'trend_detection',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/strategic-intelligence/anomalyDetectionEngine.ts',
    trigger_type: 'cron',
    schedule: '5,35 * * * *',
    category: 'strategic',
    description: 'Detects and emits strategic trend anomalies.',
  },
  {
    agent_name: 'StrategicRecommendationCycle',
    agent_type: 'strategic_intelligence',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/strategic-intelligence/recommendationEngine.ts',
    trigger_type: 'cron',
    schedule: '10,40 * * * *',
    category: 'strategic',
    description: 'Full strategic inference + recommendation cycle (metrics, trends, anomalies, inferences, recommendations).',
  },
  {
    agent_name: 'CampaignTrafficEnforcement',
    agent_type: 'maintenance',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/campaignLinkService.ts',
    trigger_type: 'cron',
    schedule: '0 */2 * * *',
    category: 'operations',
    description: 'Flags unregistered campaign traffic for review.',
  },
  {
    agent_name: 'IntelligenceRetentionCycle',
    agent_type: 'memory',
    module: 'aiOpsScheduler',
    source_file: 'backend/src/services/cory/intelligenceRetention.ts',
    trigger_type: 'cron',
    schedule: '15 3 * * *',
    category: 'memory',
    description: 'Daily intelligence-data retention cleanup cycle.',
  },

  // --- Reese Phase 1: real staff AI mentor identity ---
  {
    agent_name: 'Reese',
    agent_type: 'ai_staff_mentor',
    module: 'reese',
    source_file: 'backend/src/services/reese/',
    // Reactive only in Phase 1 — replies exist purely as a response to an
    // inbound student DM, never on a schedule. See reeseReplyService.ts (T009).
    trigger_type: 'event_driven',
    schedule: '',
    category: 'student_success',
    description:
      'Reese — the student\'s dedicated Forward Deployed AI Engineer mentor, reachable via ' +
      'a real, persistent direct-message thread (same DM system as the rest of the ' +
      'portal). Phase 1 is 100% reactive: Reese only ever replies to an inbound ' +
      'student message, never initiates contact. Every exchange is backed by a ' +
      'real ProofDesk ticket. See docs/CORY_PERSONA_SPEC.md for the locked voice ' +
      'rules this persona is built from.',
    config: { pilot_cohort_ids: [] },
    enabled: true,
    system_prompt: REESE_PERSONA_BLOCK,
    // Honest, non-aspirational — reflects exactly what the code lets Reese do.
    // Checkpoint E (2026-09-06) added her first 2 genuinely LLM-invoked tools
    // (reeseTools.ts) — real function-calling, not just a system-prompt fact.
    tools_granted: ['respond_to_dm', 'read_learner_context', 'read_student_success_snapshot', 'assess_student_health'],
    persona_version: '2026-08-06',
  },
  // --- AI Employee Consolidation Program, Employee #1: Curriculum, Learning
  // & Certification (Dara) --- Built to Reese Employee Standard 2.0.
  // `enabled: false` per the program's governance checklist (mirrors
  // build-platform-agent/SKILL.md's own rule: "new agents seed with
  // AiAgent.enabled: false by default") — a human enables this row only
  // after Phase 5 shadow validation and Phase 6 production verification, not
  // automatically at seed time. `tools_granted` matches
  // TOOL_CAPABILITY_DESIGN_v1.md's B3.2 design exactly — running the real
  // classifier (agentCapabilityClassifier.ts) against this array resolves to
  // `act_audited` (verified by an independent plan audit before this was
  // written, not asserted).
  {
    agent_name: 'Dara',
    agent_type: 'ai_employee',
    module: 'curriculum',
    source_file: 'backend/src/services/curriculum/',
    trigger_type: 'event_driven',
    schedule: '',
    category: 'curriculum',
    description:
      'Dara — the Curriculum, Learning & Certification Lead: owns the integrity, ' +
      'quality, and certification-readiness of what Colaberry teaches. First release ' +
      'absorbed 4 real, dormant legacy behaviors (2 daily gap/readiness flags, a ' +
      'read-only curriculum integrity scan, video-link health monitoring), all ' +
      'deterministic, no LLM call. Dara v2 (2026-09-17) added a real student-facing ' +
      'DM surface for curriculum/certification questions, LLM-backed and cost-' +
      'attributed to her own agent_id, with mandatory ticket-backed handoff to a ' +
      'human for anything outside her scope — never off-ledger, never a guessed ' +
      'answer. Reports directly to Swati Raman. See ' +
      'docs/architecture/ai-workforce-management/employees/curriculum/ for the full ' +
      'charter, personality profile, and accountability contract (all approved by Ali).',
    config: {},
    enabled: false,
    system_prompt: DARA_PERSONA_BLOCK,
    tools_granted: [
      'flag_curriculum_content_gaps', 'flag_certification_readiness', 'scan_curriculum_integrity', 'monitor_curriculum_video_health',
      // Dara v2 Phase 3/4 (2026-09-17) — real, LLM-backed student DM capability
      // and its mandatory human-handoff mechanism (daraReplyService.ts,
      // daraTools.ts, daraHandoffService.ts).
      'respond_to_curriculum_dm', 'escalate_to_human',
    ],
    persona_version: '2026-09-17',
  },
  // --- DaraPresenceHeartbeat: Dara's own real, tracked always-online cron ---
  // Same real mechanism as ReesePresenceHeartbeat above (generalized,
  // agentBlueprint/agentPresenceHeartbeat.ts) — registered from day one
  // (unlike ReesePresenceHeartbeat, which ran untracked for months before
  // this program found and closed that exact gap, per REESE_STANDARD_AUDIT.md
  // gap 10 and build-platform-agent/SKILL.md's own worked example).
  {
    agent_name: 'DaraPresenceHeartbeat',
    agent_type: 'ai_employee',
    module: 'curriculum',
    source_file: 'backend/src/services/curriculum/daraPresenceHeartbeat.ts',
    trigger_type: 'cron',
    schedule: '*/1 * * * *',
    category: 'curriculum',
    description:
      'Touches only Dara\'s own CommunityMember.last_active_at every minute, the ' +
      'same generic mechanism Reese\'s own heartbeat uses ' +
      '(agentBlueprint/agentPresenceHeartbeat.ts), so the People panel reads Dara ' +
      'as online with no new real-time infrastructure. No LLM call, no message ' +
      'sent, no ticket.',
    enabled: true,
  },
  // --- CurriculumVideoLinkHealth: absorbed by Dara (behavior, not identity) ---
  // Was a real, already-running cron (schedulerService.ts, env-gated by
  // CURRICULUM_VIDEO_HEALTH_ENABLED) with NO AGENT_REGISTRY row at all — no
  // kill switch, no run_count, invisible to cronHealthAlertService. Same
  // precedent as ReesePresenceHeartbeat above: register the tracking row,
  // change zero real behavior. `parent_agent_id` set to Dara's id by
  // repointCurriculumLegacyBehaviors() (curriculum/repointLegacyBehaviors.ts),
  // called after this row is created.
  {
    agent_name: 'CurriculumVideoLinkHealth',
    agent_type: 'ai_employee',
    module: 'curriculum',
    source_file: 'backend/src/services/curriculumHealth/videoLinkHealthService.ts',
    trigger_type: 'cron',
    schedule: '20 6 * * *',
    category: 'curriculum',
    description:
      'Real YouTube Data API check of curriculum videos — flags breakage via ' +
      'alertService.ts, never edits a curriculum card directly. Env-gated OFF by ' +
      'default (CURRICULUM_VIDEO_HEALTH_ENABLED); registering this row changes no ' +
      'behavior, it only gives the existing cron a kill switch and observability.',
    enabled: true,
  },
  // --- SBP GitHub: repository-invitation sweep ---
  // Registered rather than left untracked for two reasons. It gives an operator
  // a pause switch from Admin > Agents with no redeploy; and, more importantly,
  // cronHealthAlertService's missed-run detector only evaluates agents that are
  // in this registry AND enabled — an untracked cron that silently stops
  // producing zero signal anywhere, which is precisely the failure this job
  // exists to end.
  {
    agent_name: 'GithubInvitationSweep',
    agent_type: 'access_control',
    module: 'sbp',
    source_file: 'backend/src/services/sbp/repoConnect/repoInvitations.ts',
    trigger_type: 'cron',
    schedule: '7 * * * *',
    category: 'student_success',
    description:
      'Accepts the GitHub collaborator invitations students send us — the ONLY ' +
      'way the platform ever gains push access to a student repo. Written and ' +
      'tested long before it was scheduled: on 2026-08-23, 28 connections had a ' +
      'repo and platform_can_push was true for exactly ONE, and only because a ' +
      'human accepted that invitation by hand. GitHub expires an invitation ' +
      'after 7 days and an expired one is unrecoverable without the student ' +
      'sending a new one, so this runs hourly — an empty queue costs one API ' +
      'request, a missed window costs a student their portfolio sync. Never ' +
      'solicits an invitation, never patches an expired one (that returns a ' +
      'lying 204 and destroys the evidence), and re-reads permissions.push ' +
      'rather than trusting a status code.',
    enabled: true,
  },
  // --- Reese Phase 1: presence heartbeat (closing the gap the Phase 2 comment
  // below has flagged since 2026-08-16) ---
  // schedulerService.ts's startScheduler() has called
  // instrumentCronJob('ReesePresenceHeartbeat', ...) every minute since Phase 1
  // shipped, but with no matching AiAgent row, instrumentCronJob() takes its
  // "agent not in registry, run untracked" branch on every single run: no
  // enabled/paused gate, no run_count/error_count, no AiAgentActivityLog row,
  // invisible to cronHealthAlertService's missed-run alerting and to Admin >
  // Agents. The cron code itself needed zero changes — instrumentCronJob() was
  // always looking this row up by name; it just never existed. Ali, reviewing
  // the Reese agent family for exactly this kind of ungoverned-agent risk
  // (2026-09-04): register it, leave Phase 2's two crons and the supersession
  // resolver below exactly as they are — each already has its own real,
  // independent kill switch.
  {
    agent_name: 'ReesePresenceHeartbeat',
    agent_type: 'ai_staff_mentor',
    module: 'reese',
    source_file: 'backend/src/services/reese/reesePresenceHeartbeat.ts',
    trigger_type: 'cron',
    schedule: '*/1 * * * *',
    category: 'student_success',
    description:
      'Reese Phase 1 — touches only Reese\'s own CommunityMember.last_active_at ' +
      'every minute, the same cadence a real student\'s browser uses, so the ' +
      'People panel\'s existing presence logic reads Reese as online with no ' +
      'new real-time infrastructure. No LLM call, no message sent, no ticket ' +
      'created — a presence signal only.',
    enabled: true,
  },
  // --- Reese Phase 2: Autonomous Outreach (the two new scheduled crons) ---
  // Registered here (not left to run "untracked", the gap Phase 1's own
  // ReesePresenceHeartbeat cron has today) specifically so
  // schedulerService.ts's instrumentCronJob() enabled/paused gate actually
  // applies to them — this is the run's real rollback/kill-switch mechanism:
  // an admin can pause either job from Admin > Agents (enabled:false or
  // status:'paused') with no redeploy. See execution-contract.md.
  {
    agent_name: 'ReeseAutonomousOutreachSweep',
    agent_type: 'ai_staff_mentor',
    module: 'reese',
    source_file: 'backend/src/services/reese/reeseAutonomousOutreachService.ts',
    trigger_type: 'cron',
    schedule: '0 15 * * *',
    category: 'student_success',
    description:
      'Reese Phase 2 — daily scan of the approved pilot cohort for two real ' +
      'risk signals (inactivity/low-completion, behavior anomaly). On a real, ' +
      'non-duplicate, non-cadence-capped hit, sends one real autonomous DM and ' +
      'opens a ProofDesk ticket with the real reason/goal. Hard caps: 7-day ' +
      'per-student cadence, 12/day combined ceiling shared with the follow-up ' +
      'job below, R3 governance tagging (shadow-mode, log-only).',
    enabled: true,
  },
  {
    agent_name: 'ReeseOutreachFollowUps',
    agent_type: 'ai_staff_mentor',
    module: 'reese',
    source_file: 'backend/src/services/reese/reeseOutreachFollowUpService.ts',
    trigger_type: 'cron',
    schedule: '0 16 * * *',
    category: 'student_success',
    description:
      'Reese Phase 2 — daily sweep of open autonomous-outreach threads. Closes ' +
      'with real evidence when the signal clears or the student replies; sends ' +
      'one more unique follow-up if under the 3-attempt cap; escalates to human ' +
      'review (never a 4th message, never a silent auto-close) once the cap is ' +
      'reached.',
    enabled: true,
  },
  // --- Reese ticket auto-resolve (2026-08-16): student_support supersession ---
  // `student_support` tickets (one per DM room, created by reeseTicketLinkService.ts
  // on every inbound student message) have NO ReeseOutreach-style closure mechanism
  // at all — nothing has ever advanced or closed one once opened. The one real,
  // non-time-based signal available: a room's OLDER student_support ticket is
  // provably superseded once a STRICTLY NEWER ticket exists for the same room (see
  // intelligence/autonomy/reeseStudentSupportSupersessionRules.ts and this run's
  // execution-contract.md for the full DISCOVER trail). Seeded `enabled:false` —
  // held until the reviewed historical bulk-clear (2 tickets, 2026-08-16) succeeds
  // in production, matching today's established hold-until-reviewed gate for every
  // other autoresolve cron shipped this session.
  {
    agent_name: 'ReeseStudentSupportSupersessionResolver',
    agent_type: 'ai_staff_mentor',
    module: 'reese',
    source_file: 'backend/src/intelligence/autonomy/reeseStudentSupportSupersessionResolver.ts',
    trigger_type: 'cron',
    schedule: '0 17 * * *',
    category: 'student_success',
    description:
      'Reese — daily sweep of open student_support (DM conversation) tickets. ' +
      'Closes a ticket ONLY when a strictly newer student_support ticket now exists ' +
      'for the same room (a real, structural, non-time-based fact — never "N hours ' +
      'with no reply"); every other open ticket, including the newest ticket in any ' +
      'multi-ticket room, is left untouched.',
    enabled: false,
  },
  // --- Reese ticket follow-up (2026-10-02) ---
  // Closes the real gap the discovery for this run confirmed: `student_support`
  // tickets' own `due_date` is set once at creation and never updated, so
  // "Overdue" never meant real neglect, and nothing proactively re-engaged a
  // quiet conversation. Eligibility is computed fresh from the real conversation
  // (Reese spoke last, no reply for 3+ days) — due_date is never read or written
  // by this job. Own daily cap (10), separate from the outreach jobs' shared 12 —
  // a disjoint ticket population, disclosed assumption (see this run's own
  // execution-contract.md).
  {
    agent_name: 'ReeseTicketFollowUpSweep',
    agent_type: 'ai_staff_mentor',
    module: 'reese',
    source_file: 'backend/src/services/reese/reeseTicketFollowUpService.ts',
    trigger_type: 'cron',
    schedule: '0 18 * * *',
    category: 'student_success',
    description:
      'Reese — daily sweep of open student_support (DM conversation) tickets ' +
      'where Reese spoke last and the student has gone quiet for 3+ days. Sends ' +
      'one real, grounded check-in if under the 3-attempt cap; escalates to ' +
      'human review (never a 4th message) once the cap is reached. Own 10/day ' +
      'send ceiling, separate from the autonomous-outreach jobs above.',
    enabled: true,
  },

  // ─── Agent Registration Stage 1 — ticket-creator identities ────────────────
  // Identity-only registrations for real, high-volume ticket-creator processes
  // that had no backing AiAgent/AdminUser row before this. Each row exists so
  // resolveActorDisplayName() (backend/src/services/actorIdentity/
  // resolveActorDisplayName.ts) can resolve the process's real created_by_id
  // string to a real display name — nothing else. These are NOT the same rows
  // as the scheduler run-tracking entries above with different names for the
  // same underlying cron (e.g. 'AutonomousEngine' tracks run_count/status for
  // the 10-min cron; 'cory-engine' below is the separate identity that cron's
  // OWN ticket-creation code stamps onto every ticket it makes). See
  // agentBlueprint/ticketCreatorIdentitySeed.ts for the AdminUser/Enrollment/
  // CommunityMember identity wiring, and .loop-architect/runs/
  // 20260813-agent-registration-stage1/execution-contract.md for the full
  // 31-pair production cross-reference this registration set was derived from.
  {
    agent_name: 'cory-engine',
    agent_type: 'ticket_creator_identity',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/autonomy/autonomousEngine.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'executive',
    description:
      'Ticket-creator identity for the COO autonomous operations loop (the ' +
      '"AutonomousEngine" cron, every 10 min — see that separate registry row ' +
      'for run-tracking). Every ticket this loop opens is stamped ' +
      "created_by_type='cory', created_by_id='cory-engine'; this row exists so " +
      'those tickets resolve to a real display name instead of the raw string. ' +
      "Colaberry's single highest-volume ticket creator.",
    // Agent Quality Cleanup, Item 5 — re-verified against autonomousEngine.ts's
    // real runAutonomousCycle() 8-step pipeline: discoverProblems() (via
    // ProblemDiscoveryAgent), IntelligenceDecision.create(), createTicket(),
    // and executeAction() (ExecutionAgent, transactional mutation of
    // ai_agents.config/status/error_count for low-risk safe actions only).
    tools_granted: [
      'detect_problems',
      'create_intelligence_decisions',
      'create_tickets',
      'auto_execute_safe_actions',
    ],
  },
  {
    agent_name: 'CoryBrain',
    agent_type: 'ticket_creator_identity',
    module: 'cory',
    source_file: 'backend/src/services/cory/coryInitiatives.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'executive',
    description:
      'Ticket-creator identity for strategic-initiative tickets ' +
      "(createStrategicInitiative()). Fires from both the AICOOStrategicCycle " +
      "cron (every 30 min) and the CoryEvolutionCycle cron (every 6h) — see " +
      "those separate registry rows for run-tracking. Every initiative + " +
      "subtask ticket is stamped created_by_type='cory', " +
      "created_by_id='CoryBrain'; this row exists so those tickets resolve to " +
      "a real display name instead of the raw string.",
    // Agent Quality Cleanup, Item 5 — re-verified against coryBrain.ts's
    // generateStrategicActions() (creates AgentTask rows),
    // coryInitiatives.ts's createStrategicInitiative() (creates
    // StrategicInitiative rows + tickets), and proposeNewAgent() (creates
    // AgentCreationProposal rows for admin approval — never auto-creates an
    // agent itself).
    tools_granted: [
      'create_agent_tasks',
      'create_strategic_initiatives',
      'propose_new_agents',
    ],
  },
  {
    agent_name: 'InboxCaseEngine',
    agent_type: 'ticket_creator_identity',
    module: 'inboxCase',
    source_file: 'backend/src/services/inboxCase/caseTicketService.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'operations',
    description:
      'Ticket-creator identity for the Inbox Intel Case Resolution Engine — ' +
      'bridges every inbox case into the tickets board (one ticket per case, ' +
      'walked through backlog -> todo -> in_progress -> in_review -> done as ' +
      "the case progresses). Event-driven on case open/reopen, not cron. " +
      "Every case ticket is stamped created_by_type='agent', " +
      "created_by_id='InboxCaseEngine'; this row exists so those tickets " +
      'resolve to a real display name instead of the raw string.',
    // Agent Quality Cleanup, Item 5 — re-verified against
    // caseTicketService.ts's real exports: ensureCaseTicket() (creates,
    // deduped via createTicket()'s entity dedup), syncTicketForCase() (walks
    // the ticket through the board's real state machine as the case
    // progresses), postCaseProgressNote() (narrative comments on the ticket).
    tools_granted: [
      'create_case_tickets',
      'sync_case_ticket_status',
      'post_case_progress_notes',
    ],
  },
  ...GROWTH_JOURNEY_AGENT_ENTRIES,
  {
    agent_name: 'GrowthJourneyHandoffs',
    agent_type: 'ticket_creator_identity',
    module: 'growthJourney',
    source_file: 'backend/src/services/growthJourney/handoffs/handoffService.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'operations',
    description:
      'Ticket-creator identity for the Growth Journey OS handoff writer ' +
      '(Phase 4, T404). A deferred decision becomes a ranked, evidence-complete ' +
      'growth_journey_handoffs row; when the journeyHandoffs flag is on, a ' +
      'queue_assignee policy names a person, the kill switch is off and the ' +
      'queue has capacity, the assignment step creates the human task as a ' +
      "tickets row stamped created_by_type='ai_staff' with this identity's " +
      'admin user. Event-driven (a decision, a reply route, a routing rule), ' +
      'never cron. Notifies nobody: a ticket is a row on a board.',
    // The file's real exports: materializeHandoffs() (decision -> rows, one
    // open per subject per brand), rankQueue() (urgent first, then expected
    // value, then age), assignHandoff() (the gated tickets write).
    tools_granted: ['materializeHandoffs', 'rankQueue', 'assignHandoff'],
  },
  // AF3.1 Release Zero: ten domain employees, one per provisioned Agent Factory domain.
  // Every one ships `enabled: false` with no tools, so autonomy auto-classifies to
  // `observe`. Grouped in their own module for the same reason growth journey is.
  //
  // PLACED AFTER GrowthJourneyHandoffs, not before it: agentRegistrySeedGrowthJourney
  // acceptance 7 pins that group CONTIGUOUS - shadow, executor, digest, handoffs at
  // shadow+1..+3 - so ten entries inserted mid-run break it. The test is right.
  ...DOMAIN_AGENT_ENTRIES,
  // Here for the same reason, and I learned it the same way: placed after
  // GROWTH_JOURNEY_AGENT_ENTRIES this entry sat between the digest and
  // GrowthJourneyHandoffs and broke acceptance 7 on the first CI run.
  ...AGENT_DOMAIN_PLAN_SYNC_ENTRIES,
  ...BOARD_TICKET_SYNC_ENTRIES,
  ...WEEKLY_LIVE_BUZZ_WATCH_ENTRIES,
  ...WEEKLY_LIVE_RECAP_NUDGE_ENTRIES,
  ...MARKETPLACE_CONTENT_PURGE_ENTRIES,
  ...GOV_PROGRESS_ENTRIES,
  ...BRAND_CONTENT_ENTRIES,
  ...SYNAPSE_CONNECT_ENTRIES,
  ...SPARK_DATE_PICKS_ENTRIES,
  ...INTAKE_PROGRESS_ENTRIES,
  ...FLEET_COVERAGE_WATCH_ENTRIES,
  ...MAYA_AUTO_APPROVE_ENTRIES,
  {
    agent_name: 'workforce_intelligence_engine',
    agent_type: 'ticket_creator_identity',
    module: 'company',
    source_file: 'backend/src/services/company/workforceIntelligenceEngine.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'operations',
    description:
      'Ticket-creator identity for the Workforce Intelligence Engine ' +
      '(runWorkforceAnalysis()) — analyzes the agent fleet\'s run/error counts ' +
      'and opens a workforce-decision ticket per insight, deterministic rules, ' +
      "no LLM. Fires from the WorkforceIntelligence cron (every 6h — see that " +
      "separate registry row for run-tracking). Every ticket is stamped " +
      "created_by_type='agent', created_by_id='workforce_intelligence_engine'; " +
      'this row exists so those tickets resolve to a real display name instead ' +
      'of the raw string.',
    // Agent Quality Cleanup, Item 5 — re-verified against
    // workforceIntelligenceEngine.ts's real runWorkforceAnalysis(): queries
    // ai_agents fleet stats (run_count/error_count) directly via SQL, and
    // creates workforce-decision tickets through createWorkforceTicket()
    // (now dedup'd — Item 2 of this same cleanup — while a finding for the
    // same agent/condition stays open).
    tools_granted: [
      'query_agent_fleet_stats',
      'create_workforce_tickets',
    ],
  },
  {
    agent_name: 'WorkforceTicketAutoResolver',
    agent_type: 'self_healing',
    module: 'company',
    source_file: 'backend/src/services/company/workforceTicketAutoResolver.ts',
    trigger_type: 'cron',
    schedule: '15 */6 * * *',
    category: 'operations',
    description:
      'Re-checks every OPEN workforce_decision ticket workforce_intelligence_engine ' +
      "created against live ai_agents data and closes it (status 'done') with a real, " +
      'numbers-grounded evidence comment once the error-rate condition it was opened ' +
      'under has genuinely cleared. Deterministic re-derivation of the exact same ' +
      "threshold (>20% error rate, >=10 errors) the ticket was created under -- no LLM, " +
      'no human-approval step (matches the alert type: a mechanically re-checkable ' +
      'metric, not a judgment call). Explicit in every close comment that this reflects ' +
      'the CURRENTLY OBSERVED metric, not a verified root-cause fix. Runs 15 minutes ' +
      "after each WorkforceIntelligence analysis pass (see that row's schedule).",
    tools_granted: [
      'query_agent_fleet_stats',
      'close_workforce_tickets_on_recovery',
    ],
  },
  {
    agent_name: 'CoryEngineTicketAutoResolver',
    agent_type: 'self_healing',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/autonomy/coryEngineTicketAutoResolver.ts',
    trigger_type: 'cron',
    schedule: '25 */6 * * *',
    category: 'operations',
    // Seeded DISABLED on purpose — findOrCreate() only honors `enabled` at first row
    // creation (see seedAgentRegistry() below), so this is the real hold-until-reviewed
    // gate this run's execution-contract.md §3b requires: the 6,843-ticket historical
    // backlog must be cleared through the reviewed --plan/--apply CLI sequence first,
    // and ONLY THEN is this flipped to enabled:true (a single documented production
    // UPDATE, no redeploy needed — same admin-toggle mechanism already used elsewhere
    // in this file) so the cron carries the recurring re-check going forward.
    enabled: false,
    description:
      'Re-checks every OPEN cory-engine ticket (autonomousEngine.ts / ' +
      'runAutonomousCycle()) against the SAME detection logic that created it -- ' +
      'detectAgentFailures()/detectConversionDrops() from ProblemDiscoveryAgent.ts -- ' +
      "and closes it (status 'done') with a real, numbers-grounded evidence comment " +
      'only when that specific condition no longer holds. error_spike tickets are ' +
      "classified but never auto-closed (detectErrorSpikes()'s SQL references a column " +
      'that does not exist in production, so a live re-check can never be trusted for ' +
      'that condition-type -- left untouched by design, not force-closed). ' +
      'Deterministic re-derivation, no LLM, no time-based fallback of any kind. ' +
      'Explicit in every close comment that this reflects the CURRENTLY OBSERVED ' +
      'condition, not a verified root-cause fix.',
    tools_granted: [
      'query_agent_fleet_stats',
      'query_lead_conversion_metrics',
      'close_cory_engine_tickets_on_recovery',
    ],
  },
  {
    agent_name: 'CoryBrainInitiativeTicketAutoResolver',
    agent_type: 'self_healing',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/autonomy/corybrainInitiativeTicketAutoResolver.ts',
    trigger_type: 'cron',
    schedule: '40 */6 * * *',
    category: 'operations',
    // Seeded DISABLED on purpose — findOrCreate() only honors `enabled` at first row
    // creation (see seedAgentRegistry() below), so this is the real hold-until-reviewed
    // gate this run's execution-contract.md requires: the 1,323-ticket historical
    // backlog (of 1,348 total CoryBrain tickets stuck in `backlog`) must be cleared
    // through the reviewed --plan/--apply CLI sequence first, and ONLY THEN is this
    // flipped to enabled:true (a single documented production UPDATE, no redeploy
    // needed — same admin-toggle mechanism already used for
    // CoryEngineTicketAutoResolver above) so the cron carries the recurring re-check
    // going forward.
    enabled: false,
    description:
      'Re-checks every OPEN CoryBrain ticket (a strategic initiative\'s own parent ' +
      'ticket, or one of its subtasks -- coryInitiatives.ts / createStrategicInitiative()) ' +
      'against the CURRENT live status of the strategic_initiatives row it is linked to ' +
      '(parent tickets via the initiative\'s own ticket_id, subtasks via ' +
      'metadata.initiative_id), and syncs the ticket to match (\'done\' if the initiative ' +
      'is completed, \'cancelled\' if cancelled) once that has genuinely happened. This is ' +
      'a reconciliation/sync fix, not a new decision engine -- it never decides whether an ' +
      'initiative itself should be approved/rejected/completed, only propagates an ' +
      'already-established fact from that already-fixed mechanism onto the dependent ' +
      'ticket. Deterministic re-derivation, no LLM, no time-based fallback of any kind. ' +
      'A ticket whose linked initiative is still proposed/approved/in_progress, or has no ' +
      'matching initiative row at all, is left untouched and reported, never force-closed.',
    tools_granted: [
      'query_strategic_initiative_status',
      'close_corybrain_tickets_on_initiative_terminal_state',
    ],
  },
  {
    agent_name: 'InboxCaseSourceCompletionResolver',
    agent_type: 'self_healing',
    module: 'intelligence',
    source_file: 'backend/src/intelligence/autonomy/inboxCaseSourceCompletionResolver.ts',
    trigger_type: 'cron',
    schedule: '19 * * * *',
    category: 'operations',
    // Seeded DISABLED on purpose — findOrCreate() only honors `enabled` at first row
    // creation (see seedAgentRegistry() below), so this is the real hold-until-reviewed
    // gate this run's execution-contract.md requires: the historical backlog (627
    // InboxCaseEngine tickets stuck in_progress/in_review at DISCOVER time, none linked
    // to an already-RESOLVED case -- confirmed NOT a sync gap) must be cleared through
    // the reviewed --plan/--apply CLI sequence first, and ONLY THEN is this flipped to
    // enabled:true (a single documented production UPDATE, no redeploy needed -- same
    // admin-toggle mechanism already used for CoryEngineTicketAutoResolver/
    // CoryBrainInitiativeTicketAutoResolver above) so the cron carries the recurring
    // re-check going forward.
    enabled: false,
    description:
      'Re-checks every InboxCaseEngine case not yet in a terminal state against two ' +
      'things: (1) the live Basecamp completion status of any undispositioned ' +
      "basecamp_todo case item (via ops_bc_todos, the existing AI Ops Command Center's " +
      "read-mirror -- 'completed' dispositions the item RESOLVED, 'trashed' dispositions " +
      "it NO_ACTION, 'active' or no live signal leaves it untouched), mirroring " +
      "caseAutoSyncService.ts's existing disposeItemsDeletedAtSource() pattern for a " +
      'structurally identical but distinct source category; and (2) the real, ' +
      'unmodified evaluateClosureGuard()/closeCase() (caseClosureService.ts) across ' +
      'every non-terminal case, so any case already closeable for ANY reason -- not ' +
      'just this signal -- that nothing has ever autonomously invoked closeCase() on ' +
      'also closes. Never decides a case is done beyond re-deriving a real, live, ' +
      'already-established fact or re-checking the existing closure authority -- no new ' +
      'judgment logic, no time-based fallback of any kind. A case with a genuinely ' +
      'still-active basecamp_todo, an undispositioned email/sent_email item (no ' +
      'reliable live re-check exists for those today), or any other real open blocker ' +
      'is left untouched and reported, never force-closed.',
    tools_granted: [
      'query_basecamp_todo_completion_status',
      'close_inboxcase_cases_on_source_completion_or_existing_guard_pass',
    ],
  },
  {
    agent_name: 'bpos_orchestrator',
    agent_type: 'ticket_creator_identity',
    module: 'company',
    source_file: 'backend/src/services/company/ticketOrchestrator.ts',
    trigger_type: 'on_demand',
    schedule: '',
    category: 'operations',
    description:
      'Ticket-creator identity for the Universal Ticket Creation Layer\'s BPOS ' +
      '(business-process) execution tickets (createBPOSTicket() and the ' +
      'direct-Ticket.create() bypass in projectRoutes.ts\'s execution-ticket ' +
      "route). Event-driven on build actions, not cron. Every BPOS ticket is " +
      "stamped created_by_type='cory', created_by_id='bpos_orchestrator'; " +
      'this row exists so those tickets resolve to a real display name instead ' +
      'of the raw string.',
    // Agent Quality Cleanup, Item 5 — re-verified against
    // ticketOrchestrator.ts's real exports: createBPOSTicket() (creates/
    // transitions [BPOS] tickets tracking build stages),
    // updateTicketStatus() (the same status-transition primitive every
    // ticket-creator shares), and addTicketOutput() (attaches real build
    // outputs to a ticket's activity feed — a capability unique to this
    // agent among the 5).
    tools_granted: [
      'create_bpos_tickets',
      'transition_bpos_ticket_status',
      'attach_build_outputs',
    ],
  },
  {
    agent_name: 'BposCapabilityTicketAutoResolver',
    agent_type: 'self_healing',
    module: 'company',
    source_file: 'backend/src/services/company/bposCapabilityTicketAutoResolver.ts',
    trigger_type: 'cron',
    schedule: '55 */6 * * *',
    category: 'operations',
    // Seeded DISABLED on purpose — findOrCreate() only honors `enabled` at first row
    // creation (see seedAgentRegistry() below), so this is the real hold-until-reviewed
    // gate this run's execution-contract.md requires: the historical backlog (11
    // bpos_execution tickets stuck in_progress since 2026-04-24..2026-04-30 at DISCOVER
    // time) must be cleared through the reviewed --plan/--apply CLI sequence first, and
    // ONLY THEN is this flipped to enabled:true (a single documented production UPDATE,
    // no redeploy needed — same admin-toggle mechanism already used for
    // CoryEngineTicketAutoResolver/CoryBrainInitiativeTicketAutoResolver/
    // InboxCaseSourceCompletionResolver above) so the cron carries the recurring
    // re-check going forward.
    enabled: false,
    description:
      'Re-checks every OPEN bpos_execution ticket (created by the bpos_orchestrator ' +
      'ticket-creator identity above) against the CURRENT live state of the Capability ' +
      'row it references (entity_id), and closes it once a real, human-asserted signal ' +
      'exists: user_status:\'verified\' (Capability.ts\'s own documented "user clicked ' +
      'Mark Verified" contract) closes to \'done\'; the capability row no longer ' +
      'existing at all (a real hard delete -- capabilities has no soft-delete column) ' +
      'closes to \'cancelled\'. This exists because the only mechanism that used to ' +
      'close these tickets -- projectRoutes.ts\'s POST /api/portal/project/' +
      'execution-ticket route\'s action:\'complete\'/\'fail\' -- has had its sole ' +
      'frontend caller (the AI Project Builder) deliberately deleted (2026-07-18, ' +
      'commit 13f8f0e5, "backend untouched, per Ali"), so no ticket of this type can ' +
      'ever be told it finished through that path again. Deterministic re-derivation, ' +
      'no LLM, no time-based fallback of any kind -- a capability still ' +
      'user_status:\'in_progress\' (no human has confirmed its build complete) is left ' +
      'untouched and reported, never force-closed on elapsed time.',
    tools_granted: [
      'query_capability_verification_status',
      'close_bpos_tickets_on_capability_verified_or_deleted',
    ],
  },
  {
    agent_name: 'StoryVerificationSweep',
    agent_type: 'scheduled_processor',
    module: 'sbp/verification',
    source_file: 'backend/src/services/sbp/verification/verificationSweepService.ts',
    trigger_type: 'cron',
    schedule: '*/15 * * * *',
    category: 'reporting',
    // Seeded ENABLED, on the same reasoning as DeptCampaignPerformanceAgent rather than
    // MarketingPublishingWorker: there is no blast radius to hold for review, because the
    // sweep's OWN flag is the gate and it defaults to off. With STORY_VERIFICATION_SWEEP
    // unset, a tick returns before it queries anything at all, so this row exists to make
    // the job TRACKABLE rather than to switch it on. Its middle mode, report_only, selects
    // a batch and logs it without calling the verifier.
    enabled: true,
    description:
      'The cadence FLOOR for build verification. Picks the projects most overdue a look, '
      + 'oldest verification pass first with never-verified ahead of everything, and '
      + 're-verifies them. It does not replace the per-commit GitHub push webhook and does '
      + 'not compete with it: picking the stalest means a project pushing normally is never '
      + 'chosen while a silent one waits, and a 6 hour cooldown keeps the push path winning. '
      + 'Ordering reads verification_json checked_at, NOT student_tasks.updated_at, which a '
      + 'bulk write stomped (93 rows share one value). Three modes, default OFF; report_only '
      + 'writes nothing. Bounded per tick, so one tick cannot become a stampede. No LLM.',
  },
  {
    agent_name: 'ExplorerJourneySummarySync',
    agent_type: 'scheduled_processor',
    module: 'explorerGrowth',
    source_file: 'backend/src/services/explorerGrowth/journeySummary/runJourneySummarySync.ts',
    trigger_type: 'cron',
    // Must stay IDENTICAL to this agent's DYNAMIC_SCHEDULE_REGISTRY row in
    // aiOpsScheduler.ts; a disagreement between the two is exactly what the
    // cron-registry ratchet reports.
    schedule: '25 6 * * *',
    category: 'reporting',
    // Seeded DISABLED, on MarketingPublishingWorker's reasoning rather than
    // YoutubeViewRefresh's: this one writes into an external CRM that two people
    // read before phoning a stranger, so the blast radius is other people's
    // conversations. It is also gated a second time by
    // EXPLORER_JOURNEY_SUMMARY_ENABLED, because Kes has told Rose and Taiwo the
    // field stays empty until she says otherwise and that timing is hers.
    enabled: false,
    description:
      'Writes a short journey card onto each Explorer lead GoHighLevel contact, in the '
      + 'ent_lead_journey_summary field, so Rose and Taiwo can see what enterprise has '
      + 'already done with a lead before they call. 06:25 Central, ahead of the 06:37 call '
      + 'queue build. Composes the WHOLE card every run and replaces the stored value, '
      + 'rather than appending, so a run is idempotent in end state; if any part of a read '
      + 'fails, it writes nothing for that lead rather than replacing a good card with a '
      + 'thinner one. Says only what the data supports: sends and opens are recorded, so '
      + 'they appear; replies are NOT tracked for these leads and are never mentioned in '
      + 'either direction. Reads the first write of every run back out of GHL and aborts '
      + 'the pass if it did not persist, because a GHL write to a field missing from the '
      + 'destination sub-account returns success and stores nothing.',
  },
  {
    agent_name: 'YoutubeViewRefresh',
    agent_type: 'scheduled_processor',
    module: 'media',
    source_file: 'backend/src/services/media/refreshYoutubeViews.ts',
    trigger_type: 'cron',
    // Must stay IDENTICAL to this agent's SCHEDULE_REGISTRY row in aiOpsScheduler.ts;
    // a disagreement between the two is exactly what the cron-registry ratchet reports.
    schedule: '20 6 * * *',
    category: 'reporting',
    // Seeded ENABLED, on the same reasoning as DeptCampaignPerformanceAgent rather than
    // MarketingPublishingWorker: there is no blast radius to hold for review. It reads
    // public view counts and writes one jsonb key on at most a few dozen media_assets
    // rows. It sends nothing, posts nothing, and touches no lead, campaign or email.
    enabled: true,
    description:
      'Refreshes the stored YouTube view and like counts for every link asset in the '
      + 'media library, so a tile can say how the video is doing. ONE quota unit per run: '
      + 'videos.list takes 50 ids per call and the whole library is 17 links, against a '
      + '10,000 unit daily budget. Runs on a schedule rather than during a render because '
      + 'an external call on the critical path of a 100-tile grid would make the page as '
      + 'slow and as fragile as YouTube is; each tile shows when its count was last '
      + 'checked, so a stale number is visibly stale. A video YouTube omits (private or '
      + 'deleted) stores NO count rather than zero, because a deleted video must not read '
      + 'as a video nobody watched. A failed run writes nothing and leaves the previous '
      + 'counts readable, so the screen degrades to last-known. Idempotent: a second run '
      + 'writes the same counts and reports no change. No LLM.',
  },
  {
    agent_name: 'AdmissionsOpsAlerts',
    agent_type: 'scheduled_processor',
    module: 'admissions_ops',
    source_file: 'backend/src/services/admissionsOps/alerts/runAdmissionsOpsAlerts.ts',
    trigger_type: 'cron',
    // Must stay IDENTICAL to this agent's DYNAMIC_SCHEDULE_REGISTRY row in aiOpsScheduler.ts.
    schedule: '15 7-19 * * *',
    category: 'reporting',
    // Seeded ENABLED: no blast radius to hold for review. It reads enrollments and subscriptions and writes only
    // admissions_ops_alerts and admissions_ops_alert_runs. It sends nothing and changes no student, payment or CRM row.
    enabled: true,
    description:
      'Runs the Admissions & Ops alert triggers (AO5.1) hourly in the working day: paid but not activated, '
      + 'registered but unpaid, recurring payment failure, inactivity and upcoming renewal, from this platform\'s '
      + 'database. Triggers that need a system not connected yet (TFC, Zendesk, Gmail, Sheets) or data nothing reads '
      + 'yet (GHL opportunities, an enrollment target) record what they need instead of guessing; a trigger whose '
      + 'source is down records that it was not checked. One alert per trigger, subject and Central day, so a '
      + 'second run adds nothing. No LLM.',
  },
  {
    agent_name: 'AdmissionsOpsBriefing',
    agent_type: 'scheduled_processor',
    module: 'admissions_ops',
    source_file: 'backend/src/services/admissionsOps/briefing/runAdmissionsOpsBriefing.ts',
    trigger_type: 'cron',
    // Must stay IDENTICAL to this agent's DYNAMIC_SCHEDULE_REGISTRY row in aiOpsScheduler.ts.
    schedule: '*/15 5-11 * * *',
    category: 'reporting',
    // Seeded ENABLED: it reads the open admissions_ops alerts and writes only admissions_ops_briefings. It sends nothing.
    enabled: true,
    description:
      'Stores the Admissions & Ops morning briefing (AO8.3) for each recipient set in Setup, once the configured Central '
      + 'time has come: how many alerts are open by section and the three to start with, money first. One briefing per '
      + 'day and recipient, so a re-run stores nothing twice. Shown on Today; nothing is emailed. No LLM.',
  },
  {
    agent_name: 'MarketingPublishingWorker',
    agent_type: 'scheduled_processor',
    module: 'publishing',
    source_file: 'backend/src/services/publishing/publishingWorker.ts',
    trigger_type: 'cron',
    schedule: '* * * * *',
    category: 'outbound',
    // Seeded DISABLED on purpose (the hold-until-reviewed gate other cron resolvers use):
    // findOrCreate() honours `enabled` only at first creation, so this ships off and is
    // turned on by one documented production UPDATE once the queue has been watched on
    // dev. Even when on, every provider currently resolves to the Handoff adapter - the
    // tick produces packages for a person and never posts to a network - and the global
    // kill switch halts it before any claim.
    enabled: false,
    description:
      'Takes due rows off publishing_jobs (T005 queue) and hands each to its provider ' +
      'adapter: DryRun in dev, Handoff for every provider without an approved app and a ' +
      'connected account, which today is all of them. Records a platform_delivery_events ' +
      'trail and an external_publications row per receipt, classifies failures as ' +
      'permanent (dead-letter, no retry) or transient (exponential backoff with jitter), ' +
      'and reconciles the content item to published / partially_published / ' +
      'publish_failed. Checks launchSafety.isKillSwitchActive() before claiming and again ' +
      'before every external action. No LLM.',
  },

  // --- Maya: the admissions agent, finally registered (2026-10-26) ---
  //
  // Ali: "I was expecting to have one of these created for Maya - Maya should be flowing through
  // our agent system." She was not in this registry at all: `SELECT COUNT(*) FROM ai_agents WHERE
  // agent_name ILIKE '%maya%'` returned 0 in production. So she had no agent dashboard, no
  // autonomy level, no tool grants, and no decisions or tickets surface - while existing
  // everywhere else: a persona (`admissionsMayaService`), nine real LLM tools
  // (`mayaActionService`/`mayaToolsService`), two seeded campaigns, a campus desk at the Main
  // Gate, and an outbound voice script in `HotLeadEscalation`. Reese and Dara are registered;
  // Maya, the one agent the public actually talks to, was not.
  //
  // `enabled: false`, per the governance rule the Dara entry above records and
  // build-platform-agent/SKILL.md states: "new agents seed with AiAgent.enabled: false by
  // default". A human enables this row after validation, not the seed. NOTE that her chat is
  // already live and gated by ENABLE_CHAT, which this flag does not touch - registering her does
  // not switch anything on or off, it gives the existing agent a record.
  //
  // `tools_granted` is her REAL nine, taken from `MAYA_TOOLS` in `mayaActionService.ts`, not an
  // aspiration. Run through `classifyAgentAutonomyLevel`, `send_document`, `send_sms_summary`,
  // `initiate_voice_call` and `schedule_strategy_call` each match the `communicate` tier
  // (`send_`, `_sms`, `_call`), so the classifier derives `communicate` - which is honest, since
  // she already sends documents, texts and places calls from a live chat turn.
  //
  // `send_email` is DELIBERATELY ABSENT. It is the one tool she does not have, so
  // `agentEmailTool` drafts for her rather than sending, which is exactly Ali's "she can draft
  // for now - but eventually she will send on her own". Granting it later is a row update, and
  // the two dials stay independent: `autonomy_level` gates the CATEGORY, `tools_granted` gates
  // the specific tool.
  //
  // `system_prompt` carries her MANAGER-facing block only (2026-10-27). This entry originally
  // omitted it, reasoning that hers is composed per conversation by `buildMayaSystemPrompt()`
  // and a static copy would be a second source of truth that drifts. The concern was right and
  // the conclusion was wrong: this column has exactly one consumer,
  // `agentManagerConversationPrompt.ts`'s Talk tab, which is her MANAGER's conversation, not a
  // visitor's. Leaving it null did not avoid a drifting copy, it just handed her manager the
  // "No system prompt has been configured for you yet" fallback. Dara already carries this
  // split — `DARA_PERSONA_BLOCK` (manager) on her row, `DARA_STUDENT_PERSONA_BLOCK` in her
  // builder, "never mixed". Nothing is duplicated here, because the visitor prompt stays where
  // it was: composed live and stored per-conversation on `ChatConversation.ai_system_prompt`.
  {
    agent_name: 'Maya',
    system_prompt: MAYA_PERSONA_BLOCK,
    agent_type: 'ai_employee',
    module: 'admissions',
    source_file: 'backend/src/services/admissionsMayaService.ts',
    // Reactive: she answers an inbound website chat turn. Nothing schedules her.
    trigger_type: 'event_driven',
    schedule: '',
    category: 'admissions',
    description:
      'Maya - Director of Admissions, and the agent the public actually talks to. Answers the '
      + 'website chat (gated by ENABLE_CHAT), captures and updates leads, sends admissions '
      + 'documents and SMS summaries, books strategy calls against real availability, enrols '
      + 'people in the Maya campaigns, and can initiate a Synthflow voice call. Her desk is at '
      + 'the campus Main Gate, where it opens that same website chat rather than an in-campus DM '
      + '(Ali\'s C6 decision, reaffirmed 2026-10-22). Registered 2026-10-26 so she has a '
      + 'dashboard, an autonomy level and a tool-grant record like every other agent; '
      + 'registration changed none of her existing behaviour.',
    config: {},
    enabled: false,
    tools_granted: [
      'capture_lead_details',
      'update_lead_record',
      'send_document',
      'send_sms_summary',
      'initiate_voice_call',
      'get_available_slots',
      'schedule_strategy_call',
      'enroll_in_campaign',
      'retrieve_knowledge',
      'schedule_callback',
      // Marketing quoting, 2026-11-04. Both are READS or DRAFTS, and neither is `send_email`:
      // `agentEmailTool` checks `tools_granted` for that exact string before it will do anything
      // but draft, so withholding it is one of the reasons the compose path cannot send.
      'list_quotable_marketing_assets',
      'draft_marketing_email',
    ],
    persona_version: '2026-10-26',
  },
];

/**
 * Seed the full agent registry (129 agents). Idempotent — uses findOrCreate
 * and updates existing rows with registry metadata.
 */
/**
 * Agents deliberately taken out of service, with the reason. The cron
 * registration in aiOpsScheduler.ts is removed separately; this keeps the
 * AiAgent row disabled so health alerting does not fire on a job nobody
 * intends to run. Value is the reason, surfaced in the boot log.
 */
export const RETIRED_AGENTS: Record<string, string> = {
  // Detected stalled students, missing artifacts and gating checkpoints, but an
  // exhaustive search of the build found NOTHING reading its output. Had been
  // silently disabled for five months with no student-facing impact, because
  // the agent has no side effects (no writes, no sends).
  StudentProgressMonitor: 'retired 2026-08-15 — nothing consumed its output',
  // Was registered twice under one agent_name with two different runners and
  // two different schedules, so it ran on both while a single governance row
  // covered them ambiguously. The manual admin trigger in companyRoutes.ts is
  // left working, so the cycle can still be run on demand.
  CompanyStrategicCycle: 'retired 2026-08-15 — duplicate registration; run manually via companyRoutes',
};

/**
 * Hold every retired agent disabled, whether or not it appears in
 * AGENT_REGISTRY — CompanyStrategicCycle, for one, was never seeded there, so a
 * check inside the seed loop would silently skip it.
 *
 * Removing the cron registration alone is NOT enough: the AiAgent row would stay
 * `enabled` with `trigger_type: 'cron'`, and cronHealthAlertService selects on
 * exactly that pair — it would raise a severity-5 "missed runs" alert forever
 * about a job we retired on purpose. Runs every boot so it cannot drift back on.
 */
async function enforceRetiredAgents(): Promise<void> {
  for (const [agentName, reason] of Object.entries(RETIRED_AGENTS)) {
    try {
      const agent = await AiAgent.findOne({ where: { agent_name: agentName } });
      if (!agent) continue; // never registered here — nothing to hold down
      if (!agent.enabled) continue; // already retired; stay quiet on every boot
      await agent.update({ enabled: false, status: 'paused' });
      console.warn(`[AI Ops] RETIRED: Disabled ${agentName} — ${reason}`);
    } catch (err: any) {
      // One bad row must not abort seeding for everything else.
      console.error(`[AI Ops] Failed to enforce retirement for ${agentName}: ${err.message}`);
    }
  }
}

export async function seedAgentRegistry(): Promise<void> {
  for (const entry of AGENT_REGISTRY) {
    const [agent, created] = await AiAgent.findOrCreate({
      where: { agent_name: entry.agent_name },
      defaults: entry,
    });

    if (!created) {
      // Trust Contract Phase 1 (2026-08-26) — capture the real version change
      // BEFORE it's applied below, while `agent.persona_version` still holds
      // the pre-update value. No-ops (the common case) when the registry
      // entry's version matches what's already stored.
      await recordPersonaVersionChangeIfNeeded(agent.id, agent.persona_version, entry);
      // Fleet-wide autonomy-level auto-classification, Phase 4 — same
      // capture-before-update posture, for the same reason: diffing against
      // the pre-update tools_granted, not a value this same call already
      // overwrote.
      const previousToolsGranted = agent.tools_granted ?? null;
      // Update registry fields on existing agents (preserves status, config, run stats)
      await agent.update({
        agent_type: entry.agent_type,
        module: entry.module,
        source_file: entry.source_file,
        trigger_type: entry.trigger_type,
        schedule: entry.schedule,
        category: entry.category,
        description: entry.description,
        // Only set config if it wasn't customized (still empty)
        ...(Object.keys(agent.config || {}).length === 0 && entry.config ? { config: entry.config } : {}),
        // Registry-defined identity metadata — refreshed like the other
        // definitional fields above, not treated as user-customized runtime
        // state (unlike config/status/run stats).
        ...(entry.system_prompt !== undefined ? { system_prompt: entry.system_prompt } : {}),
        // AF3.5 — THIS LOOP ADDS TOOLS AND NEVER TAKES ONE AWAY.
        //
        // This used to assign `entry.tools_granted` directly, which rewrote the column
        // wholesale from a source literal on every boot. The ten domain agents declare `[]`,
        // so any tool a human granted was reverted by the next deploy, and the reclassification
        // that rides on this column then rewrote `autonomy_level` too.
        //
        // The union is with what the ROW already holds, deliberately rather than with a read of
        // the grant ledger: the agent is already loaded, so no query and no boot-time database
        // dependency is needed to preserve the grant. The trade is that a tool can no longer be
        // removed by deleting it from a registry entry — which is correct, because that is a
        // revocation and a revocation is a decision, not an array edit.
        ...(entry.tools_granted !== undefined
          ? { tools_granted: mergePreservedTools(
            entry.tools_granted,
            readToolsGranted(previousToolsGranted),
          ) }
          : {}),
        ...(entry.persona_version !== undefined ? { persona_version: entry.persona_version } : {}),
      });
      // Diffed against the SAME value that was written, so a preserved grant reads as no
      // change and no autonomy level is rewritten. Passing `entry.tools_granted` here instead
      // would report a change on every boot for every agent holding a grant, and reclassify it.
      const seededToolsGranted = entry.tools_granted !== undefined
        ? mergePreservedTools(entry.tools_granted, readToolsGranted(previousToolsGranted))
        : undefined;
      await maybeReclassifyAutonomyLevel(agent, previousToolsGranted, seededToolsGranted);
    } else {
      console.log(`[AI Ops] Registered agent: ${entry.agent_name}`);
      // Trust Contract Phase 1 — the first version this table has ever seen
      // for a brand-new agent. previousVersion is null (nothing to diff
      // against, not stored via findOrCreate's own comparison).
      await recordPersonaVersionChangeIfNeeded(agent.id, null, entry);
      // Fleet-wide autonomy-level auto-classification, Phase 4 — a brand-new
      // agent is classified immediately, never left at the old ambiguous
      // "untouched default, null source" limbo.
      await classifyNewAgentAutonomyLevel(agent, entry.tools_granted);
    }

    // Safety: Force-disable agents that bypass safety pipelines
    // ContentOptimizationAgent overwrites email content with fake lead name — CRITICAL safety issue
    if (entry.agent_name === 'ContentOptimizationAgent' && agent.enabled) {
      await agent.update({ enabled: false, status: 'paused' });
      console.warn(`[AI Ops] SAFETY: Disabled ${entry.agent_name} — must use suggestion-only mode`);
    }

  }

  await enforceRetiredAgents();

  // Assign agent_group to existing agents for super-agent aggregation
  await assignAgentGroups();

  // Reese Phase 1 — create/link the real staff identity (AdminUser, Enrollment,
  // CommunityMember) now that the 'Reese' AiAgent row above definitely exists.
  // Failure here must never break the rest of boot (same fail-open posture as
  // every ensure*Schema() call site) — log and continue.
  try {
    await seedReeseIdentity();
  } catch (err: any) {
    console.warn('[AI Ops] Reese identity seed failed:', err?.message);
  }

  // AI Employee Consolidation Program, Employee #1 (Dara) — same fail-open
  // posture: her identity-seed failure must never block boot or any other
  // agent's identity seed.
  try {
    await seedDaraIdentity();
  } catch (err: any) {
    console.warn('[AI Ops] Dara identity seed failed:', err?.message);
  }

  // Maya (admissions), 2026-10-27 — same fail-open posture as the two above. Registered in
  // PR #3399 with no identity at all, which left her dashboard rendering empty while even a
  // ticket-creator identity had an AdminUser. Must run AFTER the AGENT_REGISTRY loop:
  // seedAgentIdentity() throws by design if the 'Maya' row does not exist yet.
  try {
    await seedMayaIdentity();
  } catch (err: any) {
    console.warn('[AI Ops] Maya identity seed failed:', err?.message);
  }

  // Same fail-open posture — re-pointing the 4 absorbed legacy rows onto
  // Dara's identity must never block boot. Runs after seedDaraIdentity() so
  // her AiAgent id definitely exists.
  try {
    await repointCurriculumLegacyBehaviors();
  } catch (err: any) {
    console.warn('[AI Ops] repointCurriculumLegacyBehaviors failed:', err?.message);
  }

  // AI Employee Consolidation Program, employees #2-#10 (AF3.1 Release Zero) -- the ten
  // Agent Factory domain agents. Runs AFTER the AGENT_REGISTRY loop so their AiAgent rows
  // exist; seedAgentIdentity throws without one, by design.
  //
  // Same fail-open posture as every identity seed above: ten missing identities must never
  // block boot. The seeder also carries per-agent failures internally, so one bad row
  // leaves the other nine seeded rather than aborting the set.
  try {
    await seedDomainAgentIdentities();
  } catch (err: any) {
    console.warn('[AI Ops] domain agent identity seed failed:', err?.message);
  }

  // Phase 1 item 3 -- point each domain's anchor row at its employee. Runs AFTER the identity
  // seed so a newly registered agent is linked on the same boot it becomes visible.
  //
  // Same fail-open posture as every seed above. Safe to run on every boot: it only ever fills a
  // NULL `agent_id`, is tenant-scoped, and writes nothing to `enabled`, `autonomy_level` or
  // `tools_granted` -- a link makes an agent findable from its project, not able to act.
  //
  // WIRED HERE ON PURPOSE. `promotionCriteria.ts` in this same subtree has 27 refusal codes and
  // zero callers, which is a gate that guards nothing; a reconcile with no caller is the same
  // mistake wearing different clothes.
  try {
    const { linkDomainAgents } = await import('./agentDomain/agentDomainAgentLink');
    const { sequelize } = await import('../config/database');
    const linked = await linkDomainAgents(sequelize);
    const n = linked.filter((r) => r.outcome === 'linked').length;
    if (n > 0) console.log(`[AI Ops] linked ${n} domain project(s) to their agent`);
  } catch (err: any) {
    console.warn('[AI Ops] domain agent link failed:', err?.message);
  }

  // Agent Registration Stage 1 — identity-only registrations for the 5
  // ticket-creator processes registered above. Same fail-open posture: one
  // agent's identity-seed failure must never block another's or boot.
  try {
    await seedTicketCreatorIdentities();
  } catch (err: any) {
    console.warn('[AI Ops] Ticket-creator identity seed failed:', err?.message);
  }
}

// ─── Agent Group Assignment ────────────────────────────────────────────────
// Maps agent names to their super-agent group. This is additive — does not
// remove agents or change any other field.
//
// THE INVARIANT, AND WHY IT IS NOT OPTIONAL. `ai_agents.agent_group` is a
// SINGLE column and assignAgentGroups() below writes only where it IS NULL, so
// the FIRST key here to list an agent claims it permanently and any later
// listing of the same name is an update that matches no row. Two rules follow;
// both are checked by agentGroupMapIntegrity.ts, logged at boot, and failed in
// CI by __tests__/agentGroupMapIntegrity.test.ts:
//   1. an agent name appears under EXACTLY ONE group — a group defined as a
//      subset of a group above it can never have a member;
//   2. every name here matches an AGENT_REGISTRY entry — the REGISTERED
//      agent_name, which is not always the name of its source file.
// A silent no-op here cost seven months of false all-clears; see
// agentGroupMapIntegrity.ts's header for the production numbers.

// Exported so the CI integrity test asserts on the SHIPPED map, not a copy.
export const AGENT_GROUP_MAP: Record<string, string[]> = {
  campaign_ops: [
    'CampaignHealthScanner', 'CampaignRepairAgent', 'CampaignQAAgent', 'MandrillOpenClickPoll',
    'CampaignSelfHealingAgent', 'ContentOptimizationAgent', 'ConversationOptimizationAgent',
  ],
  lead_intelligence: [
    'ApolloLeadIntelligenceAgent', 'ApolloWeeklyEnrollmentAgent', 'BehavioralSignalDetector',
    'IntentScoreRecomputer', 'BehavioralTriggerEvaluator', 'OpportunityScoreRecomputer',
    'ICPInsightComputer',
  ],
  // DECLARED EMPTY, deliberately — not an oversight, and not a list waiting to
  // be refilled. This group used to list ContentOptimizationAgent and
  // ConversationOptimizationAgent, both already claimed by campaign_ops above,
  // so both updates matched nothing and the group has held ZERO rows in
  // production since it was written. ContentEngineSuperAgent nonetheless
  // published 9,369 reports of "Content Engine: 0/0 healthy ... 0 anomalies
  // detected" (2026-03-17 → 2026-10-06). The unreachable listing is removed so
  // the emptiness is visible in the data instead of hiding in key order.
  // RESOLVED 2026-10-07 by the product owner: the key is DELETED rather than left
  // declared-empty, and ContentEngineSuperAgent is REPOINTED at `marketing` (see
  // contentEngineSuperAgent.ts). Repointing beat the alternatives: retiring it would have left
  // `marketing` with no supervisor at all, and populating `content_engine` could only have taken
  // members from `campaign_ops`, since `agent_group` is single-valued. Three scripts already
  // declared this agent as department 'Marketing', so this made the code agree with itself.
  // Do NOT reintroduce a group as a subset of another group — that was the original bug, and
  // the integrity check rejects it.
  analytics_engine: [
    'InsightArchitect',
  ],
  system_resilience: [
    'OrchestrationHealthAgent', 'OrchestrationAutoRepairAgent', 'PromptMonitorAgent',
  ],
  admissions: [
    'AdmissionsVisitorIdentityAgent', 'AdmissionsVisitorActivityAgent',
    'AdmissionsConversationMemoryAgent', 'AdmissionsIntentDetectionAgent',
    'AdmissionsProactiveOutreachAgent', 'AdmissionsConversationContinuityAgent',
    'AdmissionsHighIntentLeadAgent', 'AdmissionsInsightsAgent', 'AdmissionsExecutiveUpdateAgent',
    'AdmissionsDocumentDeliveryAgent', 'AdmissionsEmailAgent', 'AdmissionsSMSAgent',
    // Registered agent_names, NOT source-file names. These three used to read
    // 'AdmissionsAppointmentAgent' / 'AdmissionsCallComplianceAgent' /
    // 'AdmissionsCallbackAgent' — the .ts filenames, for which no AiAgent row
    // has ever existed — so admissions carried 17 rows in production where
    // this map intended 20.
    'AdmissionsAppointmentSchedulingAgent', 'AdmissionsSynthflowCallAgent',
    'AdmissionsCallGovernanceAgent', 'AdmissionsCallComplianceMonitor',
    'AdmissionsCallbackManagementAgent', 'AdmissionsConversationTaskMonitor',
    'AdmissionsAssistantAgent', 'AdmissionsKnowledgeSyncAgent',
  ],
  partnership: [
    'PartnershipExpansionArchitect',
  ],
  finance: [
    'FinanceIntelligenceArchitect',
  ],
  // Marketing department, opened 2026-10-06 with its first reachable member.
  // 'DeptCampaignPerformanceAgent' is claimed by no group above — checked
  // before adding it, because a second listing of a name is the silent no-op
  // documented at the top of this map.
  //
  // SUPERVISED since 2026-10-07: ContentEngineSuperAgent reads this group
  // (runSuperAgentCycle('marketing', …)). It previously read `content_engine`, which was
  // structurally incapable of having members, so it published 9,412 "0/0 healthy" reports
  // instead. The absence of a supervisor here was pinned by campaignPerformanceAgent's wiring
  // test precisely so that adding one had to be a deliberate decision; the product owner made
  // it, and that test now pins the presence.
  marketing: [
    'DeptCampaignPerformanceAgent',
  ],
};

/**
 * The agent_names AGENT_REGISTRY actually registers. The group map can only
 * ever write to a name in here — anything else is an update matching no row.
 * Derived rather than hand-maintained so it cannot drift from the registry.
 */
function seededAgentNames(): Set<string> {
  return new Set(AGENT_REGISTRY.map((entry) => entry.agent_name));
}

/**
 * The real map audited against the real registry. Exported for the CI test,
 * which is the gate that actually fails on a breach.
 */
export function auditAgentGroups(): AgentGroupMapDefects {
  return auditAgentGroupMap(AGENT_GROUP_MAP, seededAgentNames());
}

// Not classifyError(): there is no exception here to classify, and feeding it a
// hand-rolled Error would return the bare string 'Error', which errorClassifier
// itself documents as unacceptable. 'ContractViolation' is the canonical
// ErrorClass member for a broken internal contract, which is what this is.
const AGENT_GROUP_MAP_DEFECT_CLASS: ErrorClass = 'ContractViolation';

async function assignAgentGroups(): Promise<void> {
  // Static contract check BEFORE any write. These defects live in the map, not
  // the database, so they are identical on every boot. This LOGS rather than
  // throws on purpose: the CI test fails the change before it can ever reach a
  // boot, and a mistake in static seed data must not abort group assignment
  // for the other ~240 agents (aiOpsService.ts awaits seedAgentRegistry()).
  // What it must never do again is say nothing.
  for (const line of formatAgentGroupMapDefects(auditAgentGroups())) {
    console.error(`[AI Ops] ${AGENT_GROUP_MAP_DEFECT_CLASS}: AGENT_GROUP_MAP — ${line}`);
  }

  for (const [group, agentNames] of Object.entries(AGENT_GROUP_MAP)) {
    for (const name of agentNames) {
      await AiAgent.update(
        { agent_group: group },
        { where: { agent_name: name, agent_group: { [Op.eq]: null as any } } },
      );
    }
  }
}
