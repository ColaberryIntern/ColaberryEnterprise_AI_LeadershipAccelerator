import type { AgentSeedEntry } from './agentSeedTypes';

/**
 * The nightly recap nudge's registry row (WL1.4, Ali 2026-12-10).
 *
 * Its own module because `agentRegistrySeed.ts` is over the file ceiling; the seed spreads it, like
 * weeklyLiveBuzzWatchAgents.ts. `schedule` must stay byte-identical to the cron expression in
 * `scheduling/weeklyLiveRecapNudgeCrons.ts` (cronRegistryReconciliation.test.ts pins the two
 * together). The job also does nothing unless WEEKLY_LIVE_RECAP_NUDGE_ENABLED is "true".
 */
export const WEEKLY_LIVE_RECAP_NUDGE_ENTRIES: AgentSeedEntry[] = [
  {
    agent_name: 'WeeklyLiveRecapNudge',
    agent_type: 'scheduled_processor',
    module: 'weeklyLive',
    source_file: 'backend/src/services/weeklyLive/recap/recapNudgeJob.ts',
    trigger_type: 'cron',
    schedule: '0 20 * * *',
    category: 'operations',
    description:
      'Weekly Live recap nudge: every night at 8 PM Central, lists every class whose guests never received a recap '
      + 'and emails Ali one reminder naming them, with how many people are waiting and whether a recap is written yet. '
      + 'Each class is chased at most 3 times, at least 2 days apart, and drops off after 14 days. One email per night, '
      + 'none at all when nothing is outstanding. Does nothing unless WEEKLY_LIVE_RECAP_NUDGE_ENABLED is true.',
  },
];
