import type { AgentSeedEntry } from './agentSeedTypes';

/**
 * The Growth Journey OS scheduled agents (Phase 5 T509).
 *
 * The first entry is Phase 4's nightly shadow-decisions row, moved here verbatim from
 * agentRegistrySeed.ts (its spread sits at the same position in AGENT_REGISTRY). The second is
 * the executor: the identity every journey execution proposal is filed under, category
 * `outbound` so the kill switch disables it, and `enabled: false` so nothing runs until Ali
 * turns it on. The third (T517) is the handoff digest: the one journey job that mails - staff,
 * about their own queue - so it is `outbound` too and ships disabled the same way.
 * `GrowthJourneyHandoffs` (an on-demand ticket-creator identity, not a scheduled agent) stays
 * in the seed beside the other identities.
 */
export const GROWTH_JOURNEY_AGENT_ENTRIES: AgentSeedEntry[] = [
  {
    agent_name: 'GrowthJourneyShadowDecisions',
    agent_type: 'scheduled_processor',
    module: 'growthJourney',
    source_file: 'backend/src/services/growthJourney/runShadowDecisionsNightly.ts',
    trigger_type: 'cron',
    schedule: '20 4 * * *',
    // 'behavioral', like the Explorer Governor it follows: it decides on
    // observed behaviour; AiAgentCategory is a closed union.
    category: 'behavioral',
    description:
      'Growth Journey OS nightly shadow decisions (Phase 4, T408). For every ' +
      'journey programme - all four brands, draft included - decides one shadow ' +
      'action per classified subject (growth_journey_decisions, executed:false), ' +
      'materialises the handoff rows of each decision through the T404 writer when ' +
      'GROWTH_JOURNEY_HANDOFFS_ENABLED is on, and runs the queue assignment pass ' +
      'once per brand. DECIDES AND RECORDS ONLY - sends nothing, enqueues nothing, ' +
      'notifies nobody. 04:20 UTC, after the three Explorer jobs. SHIPPED PAUSED: ' +
      'enabled:false here, and dark until GROWTH_JOURNEY_ENABLED and ' +
      'GROWTH_JOURNEY_DECISIONS_ENABLED are both true.',
    // Honoured on first creation only: the row ships paused and stays whatever
    // an operator sets it to afterwards.
    enabled: false,
  },
  {
    agent_name: 'GrowthJourneyExecutor',
    agent_type: 'scheduled_processor',
    module: 'growthJourney',
    source_file: 'backend/src/services/growthJourney/execution/runExecutor.ts',
    trigger_type: 'cron',
    // T513 registers the cron on this schedule: every 15 minutes, 14:00-22:59 UTC, Monday to Friday
    // (business hours, Central).
    schedule: '*/15 14-22 * * 1-5',
    // 'outbound': the ONE category the kill switch disables wholesale (launchSafety's
    // OUTBOUND_AGENT_CATEGORIES), so switching the system off switches this row off too and nothing
    // re-enables it.
    category: 'outbound',
    description:
      'Growth Journey OS executor (Phase 5, T508-T513). Turns LIVE decisions into execution ' +
      'receipts (growth_journey_executions) exactly once: REVIEW files a ProposedAgentAction for a ' +
      'human to approve, LIMITED approves within an explicit cohort and daily limit, and the ' +
      'adapter enrols an approved receipt through the existing campaign engine after re-running ' +
      'every gate. SHIPPED DISABLED: enabled:false here, dark until GROWTH_JOURNEY_ENABLED and ' +
      'GROWTH_JOURNEY_EXECUTION_ENABLED are both true, and off again whenever the kill switch is on.',
    // Honoured on first creation only, like every other registry row: the operator's later
    // choice is never overwritten by a boot. Its identity is also the agent every journey
    // proposal is filed under (execution/proposalFiler.ts: EXECUTOR_AGENT_NAME).
    enabled: false,
  },
  {
    agent_name: 'GrowthJourneyHandoffDigest',
    agent_type: 'scheduled_processor',
    module: 'growthJourney',
    source_file: 'backend/src/services/briefings/handoffDigestSender.ts',
    trigger_type: 'cron',
    // T517 registers the cron on this schedule: 12:30 UTC, Monday to Friday (7:30 AM Central in
    // summer) - the sender's HANDOFF_DIGEST_SCHEDULE; the guard test pins the two together.
    schedule: '30 12 * * 1-5',
    // 'outbound': it mails. Staff, about their own queue, through the guarded mailer - but mail is
    // mail, and the kill switch disables this row with the rest of the category.
    category: 'outbound',
    description:
      'Growth Journey OS handoff digest (Phase 5, T517). Each weekday morning, one mail per ' +
      'human assignee listing their open handoffs (urgent first, then priority, then age) with ' +
      'a link to each - once per mailbox per Central date through the briefing slot claim, ' +
      'sent through guardedSendMail (kill switch, dev sink). Never mails a lead; carries no ' +
      'lead name, address or message. SHIPPED DISABLED: enabled:false here, dark until ' +
      'GROWTH_JOURNEY_ENABLED and GROWTH_JOURNEY_HANDOFFS_ENABLED are both true, and off ' +
      'again whenever the kill switch is on.',
    // Honoured on first creation only, like every other registry row.
    enabled: false,
  },
  {
    // Explorer Growth auto-approval (Ali, 2026-12-21, CC-20261221-ru56). Here rather than in the
    // seed because the seed is over the file ceiling. `schedule` is byte-identical to
    // MAYA_AUTO_APPROVE_SCHEDULE in scheduling/mayaAutoApproveCrons.ts.
    agent_name: 'MayaExplorerAutoApprove',
    agent_type: 'scheduled_processor',
    module: 'maya',
    source_file: 'backend/src/services/maya/autoApprove/autoApproveRun.ts',
    trigger_type: 'cron',
    schedule: '*/5 8-18 * * *',
    // 'outbound': it releases email to leads, so the kill switch disables it with the category.
    category: 'outbound',
    description:
      'Explorer Growth auto-approval. Every 5 minutes, 8 AM to 7 PM Central, approves at most one ' +
      'queued Explorer Growth email that passes every rule (fresh, clean quality gate, no past ' +
      'date, send guards, 5-minute gap, 3-day per-person cadence, daily cap) and sends Ali a copy. ' +
      'Does nothing unless the maya_explorer_auto_approve setting is on, which stays locked until ' +
      'the 20-decision / 5-rejection evidence floor is met. A failed send, an unsendable recipient ' +
      'or a Flag from the reviewer switches it off.',
    // The setting is the on-switch; this row being enabled only lets the tick look at it.
    enabled: true,
  },
];
