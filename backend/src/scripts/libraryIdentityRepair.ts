/**
 * READ-ONLY repair plan for a Library identity left unclear by a MISSING LEAD (LB4.5, CC-20261201-hn2n; execution contract C15, D1).
 *
 * D1: a link that points to a lead that no longer exists makes the linked-people lookup unclear, so every approve, send back
 * and reject involving that person is refused (409 IdentityUnclear) until the link is repaired. libraryIdentityDiagnosis.ts
 * names the missing lead's internal id. For THAT lead id, this script counts the dangling references and prints the exact
 * statements that would remove them, with their parameter values, for Ali to approve:
 *   enrollments.lead_id, growth_journey_profiles.lead_id, growth_journey_enrollments.lead_id   set to NULL
 *   platform_identity_links rows with link_type 'lead' naming it                                deleted (linked_entity_id is NOT NULL)
 * explorer_journey_profiles.lead_id has a foreign key, so it cannot point to a missing lead and is not touched.
 *
 * THIS SCRIPT NEVER WRITES. Ali decided on 2026-12-03 to remove the former --apply option: under D1 each repair is a separate
 * change that Ali approves, so the proposed statements are run only after his approval, as that separate change. Removing a
 * reference also removes the link it made. If the two emails are known to be ONE person, restore the lead row instead (from a
 * backup), which keeps the link; handoff.md says how to choose.
 *
 * Run inside the production backend container, which holds the compiled dist/ (not src/), with the deployed database settings:
 *   node dist/scripts/libraryIdentityRepair.js --lead <id>
 * Locally, from backend/: npx ts-node --transpile-only src/scripts/libraryIdentityRepair.ts --lead <id>
 * Output: one JSON line { event, leadId, refused, references, proposedStatements }.
 *
 * Safety and failure modes:
 *   - one transaction that starts with SET TRANSACTION READ ONLY, has a 15 s statement time limit, and always ends in a
 *     rollback: the database itself refuses any write made inside it
 *   - --apply (or any other unknown flag) is a usage error (exit 1); nothing is read
 *   - refuses (exit 1, no statements proposed) when a lead with that id EXISTS: it is not missing, so there is nothing to repair
 *   - a database error prints its class and SQL code only (exit 1)
 *   - idempotent: running it twice on the same database prints the same line
 *   - prints table names, the lead id, counts and SQL only; never an email
 * Exit codes: 0 diagnosis printed (with or without proposed statements), 1 usage error, refused, or error.
 */
import { QueryTypes, type Sequelize } from 'sequelize';

/** Each place a lead id can dangle (D1 links 3, 4 and 5), and the statement that would remove a reference there. */
export const LEAD_REFERENCES = [
  { table: 'enrollments', count: 'SELECT count(*)::int AS n FROM enrollments WHERE lead_id = :id', fix: 'UPDATE enrollments SET lead_id = NULL WHERE lead_id = :id' },
  { table: 'growth_journey_profiles', count: 'SELECT count(*)::int AS n FROM growth_journey_profiles WHERE lead_id = :id',
    fix: 'UPDATE growth_journey_profiles SET lead_id = NULL WHERE lead_id = :id' },
  { table: 'growth_journey_enrollments', count: 'SELECT count(*)::int AS n FROM growth_journey_enrollments WHERE lead_id = :id',
    fix: 'UPDATE growth_journey_enrollments SET lead_id = NULL WHERE lead_id = :id' },
  { table: 'platform_identity_links', count: "SELECT count(*)::int AS n FROM platform_identity_links WHERE link_type = 'lead' AND trim(linked_entity_id) = :text",
    fix: "DELETE FROM platform_identity_links WHERE link_type = 'lead' AND trim(linked_entity_id) = :text" },
] as const;

export const USAGE = 'usage: --lead <missing lead id>';
export const APPLY_REMOVED = 'usage: --lead <missing lead id> (--apply was removed: this script is read-only; each repair is a separate change Ali approves)';

export interface RepairArgs { leadId: number }
export interface StatementParams { id: number; text: string }
/** One statement for Ali to approve: the SQL with named parameters, their values, and the same statement with the values in place. */
export interface ProposedStatement { table: string; references: number; sql: string; params: StatementParams; statement: string }
export interface RepairDiagnosis {
  leadId: number;
  /** 'lead_exists' when a lead with this id is present: nothing is proposed. */
  refused: 'lead_exists' | null;
  /** References found per table. */
  references: Record<string, number>;
  /** The repair statements for the tables with references, in LEAD_REFERENCES order. Never run by this script. */
  proposedStatements: ProposedStatement[];
}

/** Parses the command line. Throws a usage error; never echoes a value. */
export function parseRepairArgs(argv: readonly string[]): RepairArgs {
  if (argv.includes('--apply')) throw new Error(APPLY_REMOVED);
  const i = argv.indexOf('--lead');
  const raw = i >= 0 ? argv[i + 1] : undefined;
  if (!raw || !/^[1-9][0-9]{0,9}$/.test(raw)) throw new Error(USAGE);
  const unknown = argv.filter((a, k) => k !== i && k !== i + 1);
  if (unknown.length) throw new Error(`${USAGE} (unknown argument)`);
  return { leadId: Number(raw) };
}

/** The SQL with the (validated, integer) lead id in place, as Ali would run it. */
function inline(sql: string, p: StatementParams): string {
  return sql.replace(':id', String(p.id)).replace(':text', `'${p.text}'`);
}

/** Counts the references to one missing lead id in one READ ONLY transaction that is always rolled back, and proposes the repair. */
export async function diagnoseMissingLead(db: Sequelize, args: RepairArgs): Promise<RepairDiagnosis> {
  const t = await db.transaction();
  try {
    await db.query('SET TRANSACTION READ ONLY', { transaction: t });
    await db.query("SET LOCAL statement_timeout = '15s'", { transaction: t });
    const params: StatementParams = { id: args.leadId, text: String(args.leadId) };
    const one = async (sql: string) => (await db.query<{ n: number }>(sql, { replacements: { ...params }, type: QueryTypes.SELECT, transaction: t }))[0].n;
    const exists = await one('SELECT count(*)::int AS n FROM leads WHERE id = :id');
    const references: Record<string, number> = {};
    for (const r of LEAD_REFERENCES) references[r.table] = await one(r.count);
    if (exists > 0) return { leadId: args.leadId, refused: 'lead_exists', references, proposedStatements: [] };
    const proposedStatements = LEAD_REFERENCES.filter((r) => references[r.table] > 0)
      .map((r) => ({ table: r.table, references: references[r.table], sql: r.fix, params, statement: inline(r.fix, params) }));
    return { leadId: args.leadId, refused: null, references, proposedStatements };
  } finally {
    await t.rollback();
  }
}

/** Logs a failure as one structured line: event, error class and SQL code only (never a value or an email). */
function logFailure(event: string, err: unknown): void {
  const e = (typeof err === 'object' && err !== null ? err : {}) as { name?: string; parent?: { code?: string } };
  console.error(JSON.stringify({ event, error_class: e.name ?? 'UnknownError', sql_code: e.parent?.code ?? null }));
}

async function main(): Promise<number> {
  let args: RepairArgs;
  try { args = parseRepairArgs(process.argv.slice(2)); } catch (err) { console.error((err as Error).message); return 1; }
  const { sequelize } = await import('../config/database');
  try {
    const out = await diagnoseMissingLead(sequelize, args);
    console.log(JSON.stringify({ event: 'library_identity_repair_diagnosis', readOnly: true, ...out }));
    return out.refused ? 1 : 0;
  } catch (err) {
    logFailure('library_identity_repair_failed', err);
    return 1;
  } finally {
    await sequelize.close();
  }
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch((err: unknown) => {
    logFailure('library_identity_repair_crashed', err);
    process.exitCode = 1;
  });
}
