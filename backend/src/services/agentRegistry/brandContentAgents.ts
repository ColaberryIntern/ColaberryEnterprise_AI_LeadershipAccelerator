import type { AgentSeedEntry } from './agentSeedTypes';

/**
 * The Brand Content Engine's registry rows (BE1.5).
 *
 * Its own module because `agentRegistrySeed.ts` is over the file ceiling; the seed spreads it. `schedule`
 * must stay byte-identical to the cron expression in `scheduling/brandContentCrons.ts`
 * (cronRegistryReconciliation.test.ts pins the two together). The cron itself is only scheduled while
 * BRAND_CONTENT_ENGINE_ENABLED is on.
 */
export const BRAND_CONTENT_ENTRIES: AgentSeedEntry[] = [
  {
    agent_name: 'BrandLinkedInHealth',
    agent_type: 'scheduled_processor',
    module: 'marketing',
    source_file: 'backend/src/services/brandContent/linkedInHealthJob.ts',
    trigger_type: 'cron',
    schedule: '5 8 * * *',
    category: 'maintenance',
    description:
      'Daily at 8:05 AM Central, for each brand with a content program: checks the brand\'s LinkedIn member account and '
      + 'emails Ali (plain text) when its access ends within 7 days, has expired, or needs reconnecting. At most one '
      + 'email per account per Central day, enforced by the email send ledger. Runs only while the Brand Content Engine '
      + 'is switched on.',
  },
  {
    agent_name: 'BrandIdeaSources',
    agent_type: 'scheduled_processor',
    module: 'marketing',
    source_file: 'backend/src/services/brandContent/ideaSourcesJob.ts',
    trigger_type: 'cron',
    schedule: '0 5 * * 2',
    category: 'maintenance',
    description:
      'Tuesday at 5:00 AM Central, for each brand whose content program is enabled: turns the last Monday Weekly Live '
      + 'class (chosen topic, recap ideas and quote, marked moments) into ideas in the brand\'s inbox. Each idea is keyed '
      + 'on brand, class and kind, so a re-run makes nothing new and a dismissed idea never comes back. Missing inputs are '
      + 'named in one inbox note, never guessed. Runs only while the Brand Content Engine is switched on.',
  },
];
