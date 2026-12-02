import type { AgentSeedEntry } from './agentSeedTypes';

/**
 * The nightly buzz watch's registry row (Basecamp WL9.2, CC-20261124-iwlu, 2026-12-02).
 *
 * Its own module because `agentRegistrySeed.ts` is over the file ceiling; the seed spreads it, like
 * boardTicketSyncAgents.ts. `schedule` must stay byte-identical to the cron expression in
 * `scheduling/weeklyLiveBuzzWatchCrons.ts` (cronRegistryReconciliation.test.ts pins the two together).
 * The job also does nothing unless WEEKLY_LIVE_BUZZ_WATCH_ENABLED is "true".
 */
export const WEEKLY_LIVE_BUZZ_WATCH_ENTRIES: AgentSeedEntry[] = [
  {
    agent_name: 'WeeklyLiveBuzzWatch',
    agent_type: 'scheduled_processor',
    module: 'weeklyLive',
    source_file: 'backend/src/services/weeklyLive/buzzWatch/buzzWatchJob.ts',
    trigger_type: 'cron',
    schedule: '0 2 * * *',
    category: 'operations',
    description:
      'Weekly Live buzz watch: every night at 2 AM Central, re-runs the YouTube buzz check for each trend Short that has '
      + 'not posted yet, keeps the result, and emails Ali once if a Short that passed no longer passes. Once per date; '
      + 'stops for the night if YouTube is over quota. Does nothing unless WEEKLY_LIVE_BUZZ_WATCH_ENABLED is true.',
  },
];
