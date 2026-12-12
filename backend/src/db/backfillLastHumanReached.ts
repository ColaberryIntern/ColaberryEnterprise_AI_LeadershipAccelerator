import { sequelize } from '../config/database';
import { BACKFILL_LAST_HUMAN_REACHED_SQL } from '../services/explorerGrowth/explorerHumanContactRule';

/**
 * Boot step: fill `explorer_journey_profiles.last_human_reached_at` from each profile's stored
 * call, by the pause rule. Runs right after `ensureExplorerGrowthSchema`, which adds the column.
 *
 * A separate step rather than a statement in that schema list, because that list is DDL only
 * and its test holds it to `IF NOT EXISTS` on every statement.
 *
 * FAILURE MODES. Idempotent: it only fills an empty column, so a re-run (every boot) finds
 * nothing to do, and a failed run is safe to retry on the next boot. A failure is logged with
 * its class and does NOT stop boot: the cost of not backfilling is that people Rose or Taiwo
 * reached in the last seven days re-enter the reach-out list early, which is recoverable and
 * visible, while a crash-looping backend is neither. No retry inside the step: the next boot is
 * the retry, and the statement is a single bounded UPDATE.
 */
export async function backfillLastHumanReached(): Promise<void> {
  const started = Date.now();
  try {
    const [, meta] = await sequelize.query(BACKFILL_LAST_HUMAN_REACHED_SQL);
    const filled = typeof (meta as { rowCount?: unknown })?.rowCount === 'number' ? (meta as { rowCount: number }).rowCount : null;
    console.log(JSON.stringify({
      level: 'info', service: 'backend', event: 'explorer_pause_backfill',
      outcome: 'success', duration_ms: Date.now() - started, context: { profiles_filled: filled },
    }));
  } catch (err) {
    console.error(JSON.stringify({
      level: 'error', service: 'backend', event: 'explorer_pause_backfill',
      outcome: 'failure', duration_ms: Date.now() - started,
      error_class: (err as Error)?.name ?? 'UnknownError', context: { message: (err as Error)?.message },
    }));
  }
}
