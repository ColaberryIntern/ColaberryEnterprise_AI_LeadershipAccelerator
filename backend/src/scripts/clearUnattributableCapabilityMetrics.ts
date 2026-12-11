/**
 * clearUnattributableCapabilityMetrics - null the four capability metric
 * columns whose values cannot be attributed to the capability they sit on.
 *
 * Usage:
 *   npx ts-node src/scripts/clearUnattributableCapabilityMetrics.ts           # REPORT ONLY
 *   npx ts-node src/scripts/clearUnattributableCapabilityMetrics.ts --apply   # write
 *
 * Report-only is the DEFAULT here, which is the opposite of most scripts in
 * this folder. This one nulls columns that a participant-authenticated route
 * serves, so the safe mode is the one you get by forgetting a flag.
 *
 * WHY THESE VALUES ARE UNATTRIBUTABLE
 * -----------------------------------
 * The only writer of these four columns, autonomyProgressionEngine, counted
 * EVERY IntelligenceDecision on the platform and wrote that single number onto
 * whichever capability was being assessed. There is no column tying a decision
 * to a capability, and `Capability.linked_agents` cannot stand in for one: it
 * is polymorphic, holding agent file paths for brownfield-discovered rows and
 * agent names for seeded rows. So any value in these columns describes the
 * platform, not the row it is written on.
 *
 * That engine is now guarded and writes nothing until an attributable link
 * exists, so this script is a one-off cleanup rather than a recurring job.
 *
 * IDEMPOTENT. Running it twice is safe: the second run finds nothing to do and
 * reports zero. It is also safe to run when the engine has written nothing,
 * which at the time of writing is the case for all 391 production rows.
 *
 * WHAT IT DOES NOT TOUCH
 * ----------------------
 * `strength_scores`, which processScoringEngine caches from these values among
 * others. Those are a derived score, not a claimed measurement, and rewriting
 * them is a separate decision with its own blast radius.
 */
import { Op } from 'sequelize';
import { sequelize } from '../config/database';
import Capability from '../models/Capability';

/** The four columns this script is allowed to clear. Nothing else. */
export const METRIC_FIELDS = [
  'success_rate',
  'failure_rate',
  'confidence_score',
  'approval_dependency_pct',
] as const;

export type MetricField = typeof METRIC_FIELDS[number];

/** A row's metric columns, as much as this script cares about them. */
export type MetricRow = Partial<Record<MetricField, number | null | undefined>>;

/**
 * Which of the four columns on this row carry a value.
 *
 * Pure, so the selection rule is testable without a database. A value of 0 is
 * a value and IS cleared: the engine wrote a literal 0 whenever it had no
 * evidence, so 0 is exactly the unattributable case, not an exception to it.
 */
export function populatedMetricFields(row: MetricRow): MetricField[] {
  return METRIC_FIELDS.filter((f) => row[f] !== null && row[f] !== undefined);
}

export interface ClearSummary {
  scanned: number;
  rowsWithAnyValue: number;
  fieldsCleared: number;
  applied: boolean;
}

export async function clearUnattributableMetrics(opts: { apply: boolean }): Promise<ClearSummary> {
  const rows = await Capability.findAll({
    where: {
      [Op.or]: METRIC_FIELDS.map((f) => ({ [f]: { [Op.ne]: null } })),
    } as any,
  });

  let fieldsCleared = 0;
  for (const row of rows) {
    const populated = populatedMetricFields(row as unknown as MetricRow);
    fieldsCleared += populated.length;
    if (!opts.apply) continue;
    for (const f of populated) (row as any)[f] = null;
    await row.save();
  }

  const scanned = await Capability.count();
  return { scanned, rowsWithAnyValue: rows.length, fieldsCleared, applied: opts.apply };
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');

  await sequelize.authenticate();
  const summary = await clearUnattributableMetrics({ apply });

  console.log('\n=== Unattributable capability metrics ===');
  console.log(`  mode:               ${apply ? 'APPLY (writing)' : 'REPORT ONLY (no writes)'}`);
  console.log(`  capabilities:       ${summary.scanned}`);
  console.log(`  rows with a value:  ${summary.rowsWithAnyValue}`);
  console.log(`  fields ${apply ? 'cleared' : 'that would clear'}:   ${summary.fieldsCleared}`);
  if (!apply && summary.rowsWithAnyValue > 0) {
    console.log('\n  Re-run with --apply to clear them.');
  }
  if (summary.rowsWithAnyValue === 0) {
    console.log('\n  Nothing to do. No capability carries an unattributable metric.');
  }

  await sequelize.close();
  process.exit(0);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[clearUnattributableCapabilityMetrics] fatal:',
      err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
