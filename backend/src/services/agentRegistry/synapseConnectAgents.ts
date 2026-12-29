import type { AgentSeedEntry } from './agentSeedTypes';

/**
 * Synapse Connect's registry rows (SC6.2a).
 *
 * Its own module because `agentRegistrySeed.ts` is over the file ceiling; the seed spreads it. `schedule` must stay
 * byte-identical to the cron expression in `scheduling/connectPrepareCrons.ts` (cronRegistryReconciliation.test.ts
 * pins the two together). The cron itself is only scheduled while ENABLE_SYNAPSE_CONNECT is on.
 */
export const SYNAPSE_CONNECT_ENTRIES: AgentSeedEntry[] = [
  {
    agent_name: 'SynapseConnectPrepare',
    agent_type: 'scheduled_processor',
    module: 'marketing',
    source_file: 'backend/src/services/synapseConnect/connectPrepareWorker.ts',
    trigger_type: 'cron',
    schedule: '* * * * *',
    category: 'operations',
    description:
      'Every minute, for contacts Ali asked to prepare on /ali/connect: reads up to three pages of the contact\'s own '
      + 'company website, rates Ali\'s offerings for them, builds their private card and drafts the follow-up email, then '
      + 'marks them ready for Ali to review. Sends nothing. Claim-first, at most three attempts per request, a stale run is '
      + 'reclaimed after 10 minutes. Runs only while Synapse Connect is switched on.',
  },
];
