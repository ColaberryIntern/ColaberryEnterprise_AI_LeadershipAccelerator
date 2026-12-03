/**
 * Repair for a Library identity left unclear by a MISSING LEAD (LB4.5, CC-20261201-hn2n; execution contract C15, D1).
 *
 * D1: a link that points to a lead that no longer exists makes the linked-people lookup unclear, so every approve, send back
 * and reject involving that person is refused (409 IdentityUnclear) until the link is repaired. libraryIdentityDiagnosis.ts
 * names the missing lead's internal id. This script removes the dangling references to THAT lead id, and nothing else:
 *   enrollments.lead_id, growth_journey_profiles.lead_id, growth_journey_enrollments.lead_id   set to NULL
 *   platform_identity_links rows with link_type 'lead' naming it                                deleted (linked_entity_id is NOT NULL)
 * explorer_journey_profiles.lead_id has a foreign key, so it cannot point to a missing lead and is not touched.
 *
 * Removing a reference also removes the link it made. Run it only after Ali has approved this repair for this lead id (D1:
 * each repair is a separate change Ali approves; nothing is repaired automatically). If the two emails are known to be ONE
 * person, restore the lead row instead (from a backup), which keeps the link; handoff.md says how to choose.
 *
 * Run inside the production backend container, which holds the compiled dist/ (not src/), with the deployed database settings:
 *   node dist/scripts/libraryIdentityRepair.js --lead <id>            dry run: counts only, changes nothing
 *   node dist/scripts/libraryIdentityRepair.js --lead <id> --apply    the approved repair
 * Locally, from backend/: npx ts-node --transpile-only src/scripts/libraryIdentityRepair.ts --lead <id> [--apply]
 *
 * Safety and failure modes:
 *   - one transaction with a statement time limit; a dry run is READ ONLY and ends in a rollback
 *   - refuses (exit 1, nothing changed) when a lead with that id EXISTS: it is not missing, so there is nothing to repair
 *   - the four changes commit together or not at all; a database error rolls everything back and prints its class and SQL code
 *   - idempotent: a second --apply finds no references and changes nothing (exit 0)
 *   - prints table names, the lead id and counts only; never an email
 * Exit codes: 0 done (or nothing to do), 1 usage error, refused, or database error.
 */
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';

/** Each place a lead id can dangle (D1 links 3, 4 and 5), and how a reference there is removed. */
export const LEAD_REFERENCES = [
  { table: 'enrollments', count: 'SELECT count(*)::int AS n FROM enrollments WHERE lead_id = :id', fix: 'UPDATE enrollments SET lead_id = NULL WHERE lead_id = :id' },
  { table: 'growth_journey_profiles', count: 'SELECT count(*)::int AS n FROM growth_journey_profiles WHERE lead_id = :id',
    fix: 'UPDATE growth_journey_profiles SET lead_id = NULL WHERE lead_id = :id' },
  { table: 'growth_journey_enrollments', count: 'SELECT count(*)::int AS n FROM growth_journey_enrollments WHERE lead_id = :id',
    fix: 'UPDATE growth_journey_enrollments SET lead_id = NULL WHERE lead_id = :id' },
  { table: 'platform_identity_links', count: "SELECT count(*)::int AS n FROM platform_identity_links WHERE link_type = 'lead' AND trim(linked_entity_id) = :text",
    fix: "DELETE FROM platform_identity_links WHERE link_type = 'lead' AND trim(linked_entity_id) = :text" },
] as const;

export interface RepairArgs { leadId: number; apply: boolean }
export interface RepairResult {
  leadId: number;
  applied: boolean;
  /** 'lead_exists' when a lead with this id is present: nothing is changed. */
  refused: 'lead_exists' | null;
  /** References found per table (before any change). */
  references: Record<string, number>;
}

/** Parses the command line. Throws a usage error; never echoes a value. */
export function parseRepairArgs(argv: readonly string[]): RepairArgs {
  const i = argv.indexOf('--lead');
  const raw = i >= 0 ? argv[i + 1] : undefined;
  if (!raw || !/^[1-9][0-9]{0,9}$/.test(raw)) throw new Error('usage: --lead <missing lead id> [--apply]');
  const unknown = argv.filter((a, k) => a.startsWith('--') && a !== '--lead' && a !== '--apply' && k !== i + 1);
  if (unknown.length) throw new Error('usage: --lead <missing lead id> [--apply] (unknown flag)');
  return { leadId: Number(raw), apply: argv.includes('--apply') };
}

/** Counts (and with apply, removes) the references to one missing lead id, in one transaction. */
export async function repairMissingLead(db: Sequelize, args: RepairArgs): Promise<RepairResult> {
  return db.transaction(async (t: Transaction) => {
    if (!args.apply) await db.query('SET TRANSACTION READ ONLY', { transaction: t });
    await db.query("SET LOCAL statement_timeout = '15s'", { transaction: t });
    const replacements = { id: args.leadId, text: String(args.leadId) };
    const one = async (sql: string) => (await db.query<{ n: number }>(sql, { replacements, type: QueryTypes.SELECT, transaction: t }))[0].n;
    const exists = await one('SELECT count(*)::int AS n FROM leads WHERE id = :id');
    const references: Record<string, number> = {};
    for (const r of LEAD_REFERENCES) references[r.table] = await one(r.count);
    if (exists > 0) return { leadId: args.leadId, applied: false, refused: 'lead_exists', references };
    if (args.apply) for (const r of LEAD_REFERENCES) if (references[r.table] > 0) await db.query(r.fix, { replacements, transaction: t });
    return { leadId: args.leadId, applied: args.apply, refused: null, references };
  });
}

async function main(): Promise<number> {
  let args: RepairArgs;
  try { args = parseRepairArgs(process.argv.slice(2)); } catch (err) { console.error((err as Error).message); return 1; }
  const { sequelize } = await import('../config/database');
  try {
    const out = await repairMissingLead(sequelize, args);
    console.log(JSON.stringify({ event: 'library_identity_repair', ...out, dryRun: !args.apply }));
    return out.refused ? 1 : 0;
  } catch (err) {
    const e = (typeof err === 'object' && err !== null ? err : {}) as { name?: string; parent?: { code?: string } };
    console.error(JSON.stringify({ event: 'library_identity_repair_failed', error_class: e.name ?? 'UnknownError', sql_code: e.parent?.code ?? null }));
    return 1;
  } finally {
    await sequelize.close();
  }
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch(() => { process.exitCode = 1; });
}
