import type { AgentSeedEntry } from './agentSeedTypes';

/**
 * The hourly marketplace job-text purge's registry row (Marketplace Intake MK1.4, CC-20261206-ab28).
 *
 * Its own module because `agentRegistrySeed.ts` is over the file ceiling; the seed spreads it, like
 * weeklyLiveBuzzWatchAgents.ts. `schedule` must stay byte-identical to the cron expression in
 * `scheduling/marketplaceContentPurgeCrons.ts` (cronRegistryReconciliation.test.ts pins the two together).
 */
export const MARKETPLACE_CONTENT_PURGE_ENTRIES: AgentSeedEntry[] = [
  {
    agent_name: 'MarketplaceContentPurge',
    agent_type: 'scheduled_processor',
    module: 'marketplace',
    source_file: 'backend/src/services/marketplace/contentRetention.ts',
    trigger_type: 'cron',
    schedule: '17 * * * *',
    category: 'operations',
    description:
      'Marketplace Intake retention: every hour at minute 17, deletes the text of marketplace jobs (Upwork first) '
      + 'pasted or pulled 24 hours ago or more, keeping only the job id, link, score and our notes, and expires jobs '
      + 'that were never scored. Idempotent. Required by the Upwork terms (24-hour cap on stored content).',
  },
];
