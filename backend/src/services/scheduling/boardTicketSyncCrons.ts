import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';
import { runTicketSync } from '../board/ticketSync';

/**
 * The board ticket sync job (CC-20261201-4x3a, 2026-12-02), registered out of `schedulerService.ts`, which is over the
 * file ceiling, the same way planRepoSyncCrons.ts is.
 *
 * WHAT IT DOES. Every intern request and gov contract opened on the Tab Board has ONE Basecamp ticket (board_tickets).
 * Every 15 minutes this posts what happened since (decisions, thread messages, the build scaffold for an approved tool,
 * a decline note that completes the ticket, gov stage changes, needs answered, 5 days to the due date) so the intern who
 * follows the ticket sees it. Ali, 2026-12-02: "Everything, every 15 min". See services/board/ticketSync.ts.
 *
 * WHY :07,:22,:37,:52. Every quarter hour, off the :00/:15 marks the reliability check and other quarter-hourly jobs use.
 *
 * REGISTERED, PAUSABLE. Reports as `BoardTicketSync` with a registry row in agentRegistry/boardTicketSyncAgents.ts whose
 * `schedule` matches the expression below literally; Admin > Agents pauses it with no deploy (the kill switch). Every
 * post is claimed by a UNIQUE event key first, so a rerun or an overlapping run posts nothing twice.
 */
export const BOARD_TICKET_SYNC_AGENT = 'BoardTicketSync';
export const BOARD_TICKET_SYNC_SCHEDULE = '7,22,37,52 * * * *';

export function registerBoardTicketSyncCrons(): void {
  cron.schedule('7,22,37,52 * * * *', () => {
    instrumentCronJob('BoardTicketSync', async () => {
      await runTicketSync();
    }).catch((err) => {
      console.error('[Scheduler] BoardTicketSync failed:', err);
    });
  });
}
