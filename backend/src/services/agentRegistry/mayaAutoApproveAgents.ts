import type { AgentSeedEntry } from './agentSeedTypes';

/**
 * Explorer Growth auto-approval's registry row (Ali, 2026-12-21, CC-20261221-ru56).
 *
 * Its own module because `agentRegistrySeed.ts` is over the file ceiling; the seed spreads it, like
 * intakeProgressAgents.ts. `schedule` must stay byte-identical to MAYA_AUTO_APPROVE_SCHEDULE in
 * `scheduling/mayaAutoApproveCrons.ts` (mayaAutoApproveCrons.test.ts pins the two together).
 */
export const MAYA_AUTO_APPROVE_ENTRIES: AgentSeedEntry[] = [
  {
    agent_name: 'MayaExplorerAutoApprove',
    agent_type: 'scheduled_processor',
    module: 'maya',
    source_file: 'backend/src/services/maya/autoApprove/autoApproveRun.ts',
    trigger_type: 'cron',
    schedule: '* 8-18 * * *',
    // 'outbound': it releases email to leads, so the kill switch disables it with the category.
    category: 'outbound',
    description:
      'Explorer Growth auto-approval. Every minute, 8 AM to 7 PM Central, approves at most one ' +
      'queued Explorer Growth email that passes every rule (fresh, clean quality gate, no past ' +
      'date, send guards, 1-minute gap, 3-day per-person cadence, daily cap), longest-waiting ' +
      'person first, and sends Ali a copy or a daily digest. ' +
      'Does nothing unless the maya_explorer_auto_approve setting is on, which stays locked until ' +
      'the 20-decision / 5-rejection evidence floor is met. Failed sends or unsendable recipients ' +
      'reaching the trip percentage, or a Flag from the reviewer, switch it off.',
    // The setting is the on-switch; this row being enabled only lets the tick look at it.
    enabled: true,
  },
  {
    agent_name: 'MayaExplorerAutoApproveEvening',
    agent_type: 'scheduled_processor',
    module: 'maya',
    source_file: 'backend/src/services/maya/autoApprove/autoApproveEndOfDay.ts',
    trigger_type: 'cron',
    schedule: '5 19 * * *',
    category: 'outbound',
    description:
      'Explorer Growth auto-approval, evening. At 7:05 PM Central, while auto-approve is on, withdraws ' +
      'the Explorer emails that were not sent that day (so no draft goes stale and the person is ' +
      'drafted again on their next turn), then sends the reviewer one daily digest: totals plus a ' +
      'random sample of 10 sends, when the copy mode is digest. Withdraws only, never approves.',
    enabled: true,
  },
];
