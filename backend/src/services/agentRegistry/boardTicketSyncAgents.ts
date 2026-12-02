import type { AgentSeedEntry } from './agentSeedTypes';

/**
 * The board ticket sync job's registry row (CC-20261201-4x3a, 2026-12-02).
 *
 * Its own module because `agentRegistrySeed.ts` is over the file ceiling; the seed spreads it, like
 * agentDomainPlanSyncAgents.ts. `schedule` must stay byte-identical to the cron expression in
 * `scheduling/boardTicketSyncCrons.ts` (cronRegistryReconciliation.test.ts pins the two together).
 *
 * Shipped enabled: Ali asked for every event on the ticket every 15 minutes, and a paused job posts nothing. Admin > Agents
 * pauses it in one click. Each post is claimed by a UNIQUE event key first, so it never posts the same thing twice.
 */
export const BOARD_TICKET_SYNC_ENTRIES: AgentSeedEntry[] = [
  {
    agent_name: 'BoardTicketSync',
    agent_type: 'scheduled_processor',
    module: 'board',
    source_file: 'backend/src/services/board/ticketSync.ts',
    trigger_type: 'cron',
    schedule: '7,22,37,52 * * * *',
    category: 'maintenance',
    description:
      'Keeps each Tab Board ticket in step with its request or gov contract: every 15 minutes it posts what happened '
      + 'since (decisions, thread messages, the build scaffold for an approved tool, stage changes, needs answered, 5 days '
      + 'to the due date) to the one Basecamp ticket interns follow, and completes the ticket of a declined request. '
      + 'Never posts pricing, approvals or amounts. Each post is claimed by a unique event key, so reruns post nothing twice.',
  },
];
