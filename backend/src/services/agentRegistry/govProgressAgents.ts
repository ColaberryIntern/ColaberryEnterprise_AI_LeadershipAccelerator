import type { AgentSeedEntry } from './agentSeedTypes';

/**
 * The gov progress poster's registry row (GP4, CC-20261205-sch1).
 *
 * Its own module because `agentRegistrySeed.ts` is over the file ceiling; the seed spreads it, like
 * boardTicketSyncAgents.ts. `schedule` must stay byte-identical to the cron expression in
 * `scheduling/govProgressCrons.ts` (cronRegistryReconciliation.test.ts pins the two together).
 *
 * Shipped enabled: Ali asked that the interns' gov projects update Basecamp consistently while they work. Admin > Agents
 * pauses it in one click. Every post is claimed by a unique event key first, so it never posts the same thing twice.
 */
export const GOV_PROGRESS_ENTRIES: AgentSeedEntry[] = [
  {
    agent_name: 'GovProgressPoster',
    agent_type: 'scheduled_processor',
    module: 'board',
    source_file: 'backend/src/services/board/govProgressPoster.ts',
    trigger_type: 'cron',
    schedule: '3,18,33,48 * * * *',
    category: 'maintenance',
    description:
      'Keeps each in-progress gov contract\'s Basecamp to-do current while interns work: every 15 minutes it posts a short '
      + 'note for each tab started or finished, document version saved, question answered and source file added (names, '
      + 'labels and counts only, never pricing), at most 4 per contract per hour with the rest folded into one "+N more" '
      + 'note, and one end-of-day summary after 5 PM Central. Each post is claimed by a unique event key.',
  },
];
