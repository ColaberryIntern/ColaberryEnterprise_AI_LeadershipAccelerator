/**
 * Read-only diagnosis of an unclear Library identity (LB2.5, CC-20261201-hn2n; execution contract C15, D1).
 *
 * When a decision is refused with 409 IdentityUnclear, D1's linked-people lookup could not give a clear group for the
 * person deciding or for the share's submitter. This prints, for each side asked about, WHY: the reason, the link (query or
 * table) and the internal id of the missing record, or the limit that was reached. It never prints an email: a person is
 * named by side only, and the submitter's email is read from the share inside the database session and never shown.
 * Nothing is repaired: handoff.md says how to repair a link, and each repair is a separate change Ali approves.
 *
 * Run (inside the backend container, with the deployed database settings):
 *   npx ts-node --transpile-only src/scripts/libraryIdentityDiagnosis.ts --version <share version id>
 *   npx ts-node --transpile-only src/scripts/libraryIdentityDiagnosis.ts --version <id> --decider <email of the person deciding>
 * The decider's email is input only. Output: one JSON line per side, then a summary line.
 *
 * Safety: one READ ONLY transaction with a statement time limit, then the connection is closed. Exit code 0 when every side
 * is clear, 2 when any side is unclear, 1 on a usage or database error (its class and SQL code only).
 */
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { createLinkedPeople, MAX_EMAILS, MAX_RECORDS, RECORD_KINDS, type LinkedPeople, type PeopleQuery } from '../services/library/libraryPeople';

export type Side = 'submitter' | 'decider';
export interface DiagnosisLine {
  side: Side;
  clear: boolean;
  reason: string | null;
  link: string | null;
  recordKind: string | null;
  recordId: string | null;
  sqlCode: string | null;
  /** The limit reached, for too_many_emails or too_many_records. */
  limit: string | null;
  /** Counts only, for a clear group. */
  emails: number | null;
  records: Record<string, number> | null;
}

/** Pure: one side's lookup as a printable line. Holds counts, a reason, a link and an internal id; never an email. */
export function describeLookup(side: Side, linked: LinkedPeople): DiagnosisLine {
  if (linked.clear) {
    return { side, clear: true, reason: null, link: null, recordKind: null, recordId: null, sqlCode: null, limit: null, emails: linked.emails.length,
      records: Object.fromEntries(RECORD_KINDS.map((k) => [k, linked.records[k].length])) };
  }
  const d = linked.detail;
  const limit = linked.reason === 'too_many_emails' ? `more than ${MAX_EMAILS} emails` : linked.reason === 'too_many_records' ? `more than ${MAX_RECORDS} records` : null;
  // An id is printed only when it cannot be an email (record ids are uuids, integers or outside ids; never an address).
  const recordId = d.recordId && !d.recordId.includes('@') ? d.recordId : null;
  return { side, clear: false, reason: linked.reason, link: d.link ?? null, recordKind: d.recordKind ?? null, recordId, sqlCode: d.sqlCode ?? null,
    limit, emails: null, records: null };
}

export interface DiagnoseArgs { versionId: string; deciderEmail?: string | null }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parses the command line. Throws a usage error naming the flag, never echoing its value. */
export function parseArgs(argv: readonly string[]): DiagnoseArgs {
  const at = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
  const versionId = at('--version');
  if (!versionId || !UUID.test(versionId)) throw new Error('usage: --version <share version id> [--decider <email>]');
  const deciderEmail = at('--decider');
  if (argv.includes('--decider') && (!deciderEmail || !deciderEmail.includes('@'))) throw new Error('usage: --decider needs an email address');
  return { versionId, deciderEmail: deciderEmail ?? null };
}

/** Runs both lookups in one READ ONLY transaction. A share that does not exist is reported, with no lookup. */
export async function diagnose(db: Sequelize, args: DiagnoseArgs): Promise<{ found: boolean; lines: DiagnosisLine[] }> {
  return db.transaction(async (t: Transaction) => {
    await db.query('SET TRANSACTION READ ONLY', { transaction: t });
    await db.query("SET LOCAL statement_timeout = '15s'", { transaction: t });
    const query: PeopleQuery = async <T extends object>(sql: string, replacements: Record<string, unknown>, tx?: Transaction | null) =>
      db.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction: tx ?? t });
    const lookup = createLinkedPeople(query);
    const share = (await query<{ submitter_email: string }>('SELECT submitter_email FROM library_versions WHERE id::text = lower(:id)', { id: args.versionId }, t))[0];
    if (!share) return { found: false, lines: [] };
    const lines = [describeLookup('submitter', await lookup(share.submitter_email, t))];
    if (args.deciderEmail) lines.push(describeLookup('decider', await lookup(args.deciderEmail, t)));
    return { found: true, lines };
  });
}

async function main(): Promise<number> {
  let args: DiagnoseArgs;
  try { args = parseArgs(process.argv.slice(2)); } catch (err) { console.error((err as Error).message); return 1; }
  const { sequelize } = await import('../config/database');
  try {
    const out = await diagnose(sequelize, args);
    if (!out.found) { console.log(JSON.stringify({ event: 'library_identity_diagnosis', found: false, versionId: args.versionId })); return 1; }
    for (const line of out.lines) console.log(JSON.stringify({ event: 'library_identity_diagnosis', versionId: args.versionId, ...line }));
    const unclear = out.lines.filter((l) => !l.clear).length;
    console.log(JSON.stringify({ event: 'library_identity_diagnosis_summary', versionId: args.versionId, sides: out.lines.length, unclear }));
    return unclear ? 2 : 0;
  } catch (err) {
    const e = (typeof err === 'object' && err !== null ? err : {}) as { name?: string; parent?: { code?: string } };
    console.error(JSON.stringify({ event: 'library_identity_diagnosis_failed', error_class: e.name ?? 'UnknownError', sql_code: e.parent?.code ?? null }));
    return 1;
  } finally {
    await sequelize.close();
  }
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch(() => { process.exitCode = 1; });
}
