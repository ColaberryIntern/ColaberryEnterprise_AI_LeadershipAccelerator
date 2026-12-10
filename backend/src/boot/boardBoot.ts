import { ensureBoardSchema, missingBoardTables } from '../db/ensureBoardSchema';
import { setBoardReady } from '../routes/boardRoutes';
import { startLibrary } from './libraryBoot';
import { ensureCapabilityProposalSchema } from '../db/ensureCapabilityProposalSchema';

/**
 * Tab Board: its tables at boot, in one place, so server.ts gets one line (the boot/admissionsOpsBoot.ts pattern).
 * Never throws: the board is not on the critical path. If a table is missing the board API answers 503 and says so,
 * instead of failing request by request.
 */
export async function startBoard(): Promise<void> {
  await startBoardTables();
  // AB1.2: the capability proposal tables (role tabs). Logs its own failures; never the board's 503.
  await ensureCapabilityProposalSchema();
  // The Shared Library's tables come after the board's, with their own readiness (LB2.1): never the board's 503.
  await startLibrary();
}

async function startBoardTables(): Promise<void> {
  try {
    await ensureBoardSchema();
    const missing = await missingBoardTables();
    if (missing.length) {
      console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'board_schema_missing',
        outcome: 'failure', error_class: 'SchemaMissing', context: { missing } }));
      setBoardReady(false);
      return;
    }
    setBoardReady(true);
    // WC3.1: the office's Discord gateway. Dormant (one info line) until a bot is saved; never blocks or fails the board.
    void import('../services/discord/officeGateway').then((g) => g.startOfficeGateway()).catch((err) => console.warn(JSON.stringify({ timestamp: new Date().toISOString(),
      level: 'warn', service: 'backend', event: 'discord_gateway_boot_failed', outcome: 'failure', error_class: err?.name || 'UnknownError' })));
  } catch (err: any) {
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'board_boot_failed',
      outcome: 'failure', error_class: err?.name || 'UnknownError', context: { message: String(err?.message || '').slice(0, 200) } }));
    setBoardReady(false);
  }
}
