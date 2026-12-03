import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';

/**
 * Refreshes the PaySimple charge ledger four times a day (UTC). The 06:15 run lands 45
 * minutes before the 07:00 UTC (1:00 AM Central) admin digest, which reads the ledger.
 * Read-only toward PaySimple. A failed run writes nothing; the next run tries again, and
 * the digest shows "Unavailable" if no run has succeeded for 36 hours.
 */
export const PAYSIMPLE_CHARGE_LEDGER_CRON = '15 0,6,12,18 * * *';

export function registerPaysimpleChargeLedgerSync(): void {
  cron.schedule(PAYSIMPLE_CHARGE_LEDGER_CRON, () => {
    instrumentCronJob('PaySimpleChargeLedgerSync', async () => {
      const { syncPaysimpleCharges } = await import('../paysimpleChargeLedgerService');
      await syncPaysimpleCharges();
    }).catch((err: unknown) => {
      const e = err instanceof Error ? err : new Error(String(err));
      console.error(JSON.stringify({ level: 'error', service: 'paysimple-charge-ledger', event: 'charge_sync_failed',
        outcome: 'failure', error_class: (e as { error_class?: string }).error_class || e.name, context: { message: e.message } }));
    });
  });
}
