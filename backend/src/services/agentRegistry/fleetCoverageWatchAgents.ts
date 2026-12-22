import type { AgentSeedEntry } from './agentSeedTypes';

/**
 * The coverage watch's registry rows (board request 3c247412, Basecamp 10624044500, Ali approved 2026-12-21).
 *
 * Its own module because `agentRegistrySeed.ts` is over the file ceiling; the seed spreads it, like
 * weeklyLiveBuzzWatchAgents.ts. Each `schedule` must stay byte-identical to the cron expression in
 * `scheduling/fleetCoverageWatchCrons.ts` (cronRegistryReconciliation.test.ts pins them together).
 */
export const FLEET_COVERAGE_WATCH_ENTRIES: AgentSeedEntry[] = [
  {
    agent_name: 'FleetCoverageSnapshot',
    agent_type: 'scheduled_processor',
    module: 'platformOperations',
    source_file: 'backend/src/services/platformOperations/coverageWatch/coverageWatchJob.ts',
    trigger_type: 'cron',
    schedule: '40 5 * * *',
    category: 'operations',
    description:
      'Fleet coverage snapshot: every day at 5:40 AM Central, records which timers in the source are watched by nothing '
      + 'and which registry jobs are silent past their schedule, as the Fleet tab computes them, so the tab can say when '
      + 'each gap was first seen. Read only. Once per day; a rerun writes nothing.',
  },
  {
    agent_name: 'FleetCoverageWeeklyEmail',
    agent_type: 'scheduled_processor',
    module: 'platformOperations',
    source_file: 'backend/src/services/platformOperations/coverageWatch/coverageWatchJob.ts',
    trigger_type: 'cron',
    schedule: '20 7 * * 1',
    category: 'operations',
    description:
      'Fleet coverage weekly email: every Monday at 7:20 AM Central, emails Kes the timers newly watched by nothing, the '
      + 'registry jobs newly silent and any that recovered in the last seven days, with first-seen dates. Sent even when '
      + 'nothing changed. Once per week. FLEET_COVERAGE_WEEKLY_ENABLED=false stops it.',
  },
];
