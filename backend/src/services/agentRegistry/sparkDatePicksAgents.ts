import type { AgentSeedEntry } from './agentSeedTypes';

/**
 * Date Night Picks' registry row (Spark Hour add-on, 2026-12-28).
 *
 * Its own module because `agentRegistrySeed.ts` is over the file ceiling; the seed spreads it. `schedule` must stay
 * byte-identical to DATE_PICKS_SCHEDULE in `scheduling/datePicksCrons.ts` (cronRegistryReconciliation.test.ts pins
 * the two together). That cron runs in America/Chicago, so this is Monday 7:00 AM Central.
 */
export const SPARK_DATE_PICKS_ENTRIES: AgentSeedEntry[] = [
  {
    agent_name: 'SparkDatePicks',
    agent_type: 'scheduled_processor',
    module: 'spark',
    source_file: 'backend/src/services/spark/datePicksService.ts',
    trigger_type: 'cron',
    schedule: '0 7 * * 1',
    category: 'operations',
    description:
      'Monday 7 AM Central: finds five real date-night options for the week (movies with real showtimes, couples massage, '
      + 'ice cream, dinner, local events) with one OpenAI web search, keeps only options whose link the search actually '
      + 'returned, and emails them with one-tap vote links. Phase 1: emails Ali only and books nothing. Idempotent: one '
      + 'stored week, one email; a re-run sends nothing new.',
  },
];
