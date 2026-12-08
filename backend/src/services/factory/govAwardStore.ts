/**
 * govAwardStore (GV3.4): a gov contract's recorded result and Ali's award approval.
 *
 * Tables (additive and lazy: CREATE TABLE IF NOT EXISTS on first use, the govAssignRuns pattern; read by nothing else):
 *   gov_results          UNIQUE (project_id)  one result per contract, INSERT ... ON CONFLICT DO NOTHING, then read back
 *   gov_award_approvals  UNIQUE (project_id)  one approval per contract, plus the delivery list it opened (list_id, list_url)
 *
 * approve() is ONE transaction: lock the delivery project row (SELECT ... FOR UPDATE), require the result `won`, record the
 * approval (ON CONFLICT DO NOTHING) and move the project to `building` (only from a pre-build status, govAward.decideMove).
 * Either both land or neither does. A second approval (a double click, a retry) returns the first one, created: false.
 * Raw SQL: the lock and the lazy tables have no model; every result is typed at the call site.
 * Failure: a database error propagates (the route answers 500 with its error class); nothing is retried here.
 */
import { QueryTypes, type Transaction } from 'sequelize';
import { decideMove, type ApprovalRecord, type GovResult, type ResultRecord } from './govAward';

export interface ProjectRow { id: string; name: string; status: string }

export type ApproveOutcome =
  | { kind: 'not_found' }
  | { kind: 'not_won'; result: GovResult | null }
  | { kind: 'refused'; status: string }
  | { kind: 'approved'; approval: ApprovalRecord; created: boolean; statusTo: string };

export interface GovAwardStore {
  /** The gov delivery project (project_class government_public_sector), or null. */
  project: (projectId: string) => Promise<ProjectRow | null>;
  result: (projectId: string) => Promise<ResultRecord | null>;
  insertResult: (r: { projectId: string; result: GovResult; reason: string | null; by: string }) => Promise<{ record: ResultRecord; created: boolean }>;
  approval: (projectId: string) => Promise<ApprovalRecord | null>;
  approve: (projectId: string, by: string) => Promise<ApproveOutcome>;
  setList: (projectId: string, listId: string, listUrl: string) => Promise<void>;
}

/** One statement in (optionally) a transaction. Injected in tests. */
export type AwardQuery = <T>(sql: string, replacements: Record<string, unknown>, tx?: unknown) => Promise<T[]>;
export interface AwardDb { query: AwardQuery; transaction: <T>(fn: (tx: unknown) => Promise<T>) => Promise<T> }

export const CREATE_SQL = [
  `CREATE TABLE IF NOT EXISTS gov_results (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, result text NOT NULL CHECK (result IN ('won', 'lost', 'pass')),
    reason text, recorded_by text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT NOW(),
    CONSTRAINT gov_results_one_per_project UNIQUE (project_id))`,
  `CREATE TABLE IF NOT EXISTS gov_award_approvals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, approved_by text NOT NULL,
    approved_at timestamptz NOT NULL DEFAULT NOW(), status_from text NOT NULL, list_id text, list_url text,
    CONSTRAINT gov_award_approvals_one_per_project UNIQUE (project_id))`,
];

let ready: Promise<void> | null = null;
/** Tests: forget that the tables were made. */
export function resetGovAwardSchema(): void { ready = null; }

async function defaultDb(): Promise<AwardDb> {
  const { sequelize } = await import('../../config/database');
  return {
    query: async <T>(sql: string, replacements: Record<string, unknown>, tx?: unknown) =>
      (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT, ...(tx ? { transaction: tx as Transaction } : {}) })) as unknown as T[],
    transaction: <T>(fn: (tx: unknown) => Promise<T>) => sequelize.transaction((t) => fn(t)),
  };
}

interface ResultRow { id: string; project_id: string; result: GovResult; reason: string | null; recorded_by: string; recorded_at: Date | string }
interface ApprovalRow { id: string; project_id: string; approved_by: string; approved_at: Date | string; status_from: string; list_id: string | null; list_url: string | null }
const iso = (d: Date | string): string => new Date(d).toISOString();
const toResult = (r: ResultRow): ResultRecord => ({ id: String(r.id), projectId: String(r.project_id), result: r.result, reason: r.reason ?? null,
  recordedBy: String(r.recorded_by), recordedAt: iso(r.recorded_at) });
const toApproval = (r: ApprovalRow): ApprovalRecord => ({ id: String(r.id), projectId: String(r.project_id), approvedBy: String(r.approved_by),
  approvedAt: iso(r.approved_at), statusFrom: String(r.status_from), listId: r.list_id ?? null, listUrl: r.list_url ?? null });

const RESULT_COLS = 'id, project_id, result, reason, recorded_by, recorded_at';
const APPROVAL_COLS = 'id, project_id, approved_by, approved_at, status_from, list_id, list_url';
const PROJECT_SQL = `SELECT id, name, status FROM delivery_projects WHERE id = :p AND project_class = 'government_public_sector'`;

/** The store over Postgres (or an injected db, for tests). */
export function sqlGovAwardStore(inject?: AwardDb): GovAwardStore {
  const db = async (): Promise<AwardDb> => {
    const d = inject ?? await defaultDb();
    if (!ready) {
      ready = (async () => { for (const sql of CREATE_SQL) await d.query(sql, {}); })().catch((err) => { ready = null; throw err; });
    }
    await ready;
    return d;
  };
  const readResult = async (d: AwardDb, p: string, tx?: unknown): Promise<ResultRecord | null> => {
    const rows = await d.query<ResultRow>(`SELECT ${RESULT_COLS} FROM gov_results WHERE project_id = :p`, { p }, tx);
    return rows[0] ? toResult(rows[0]) : null;
  };
  const readApproval = async (d: AwardDb, p: string, tx?: unknown): Promise<ApprovalRecord | null> => {
    const rows = await d.query<ApprovalRow>(`SELECT ${APPROVAL_COLS} FROM gov_award_approvals WHERE project_id = :p`, { p }, tx);
    return rows[0] ? toApproval(rows[0]) : null;
  };
  return {
    async project(p) {
      const d = await db();
      const rows = await d.query<ProjectRow>(PROJECT_SQL, { p });
      return rows[0] ? { id: String(rows[0].id), name: String(rows[0].name), status: String(rows[0].status) } : null;
    },
    async result(p) { return readResult(await db(), p); },
    async insertResult({ projectId, result, reason, by }) {
      const d = await db();
      const ins = await d.query<ResultRow>(`INSERT INTO gov_results (project_id, result, reason, recorded_by) VALUES (:p, :result, :reason, :by)
        ON CONFLICT (project_id) DO NOTHING RETURNING ${RESULT_COLS}`, { p: projectId, result, reason, by: by.toLowerCase() });
      if (ins[0]) return { record: toResult(ins[0]), created: true };
      const existing = await readResult(d, projectId);
      if (!existing) throw Object.assign(new Error('Could not record or find the result.'), { error_class: 'ContractViolation' });
      return { record: existing, created: false };
    },
    async approval(p) { return readApproval(await db(), p); },
    async approve(projectId, by) {
      const d = await db();
      return d.transaction(async (tx): Promise<ApproveOutcome> => {
        const proj = (await d.query<ProjectRow>(`${PROJECT_SQL} FOR UPDATE`, { p: projectId }, tx))[0];
        if (!proj) return { kind: 'not_found' };
        const result = await readResult(d, projectId, tx);
        if (result?.result !== 'won') return { kind: 'not_won', result: result?.result ?? null };
        const had = await readApproval(d, projectId, tx);
        if (had) return { kind: 'approved', approval: had, created: false, statusTo: String(proj.status) };
        const move = decideMove(String(proj.status));
        if (move === 'refuse') return { kind: 'refused', status: String(proj.status) };
        const ins = await d.query<ApprovalRow>(`INSERT INTO gov_award_approvals (project_id, approved_by, status_from) VALUES (:p, :by, :from)
          ON CONFLICT (project_id) DO NOTHING RETURNING ${APPROVAL_COLS}`, { p: projectId, by: by.toLowerCase(), from: String(proj.status) }, tx);
        if (!ins[0]) {
          const again = await readApproval(d, projectId, tx);
          if (!again) throw Object.assign(new Error('Could not record or find the approval.'), { error_class: 'ContractViolation' });
          return { kind: 'approved', approval: again, created: false, statusTo: String(proj.status) };
        }
        if (move === 'move') {
          await d.query(`UPDATE delivery_projects SET status = 'building', updated_at = NOW() WHERE id = :p AND status = :from RETURNING id`,
            { p: projectId, from: String(proj.status) }, tx);
        }
        return { kind: 'approved', approval: toApproval(ins[0]), created: true, statusTo: 'building' };
      });
    },
    async setList(projectId, listId, listUrl) {
      const d = await db();
      await d.query(`UPDATE gov_award_approvals SET list_id = :listId, list_url = :listUrl WHERE project_id = :p RETURNING id`,
        { p: projectId, listId, listUrl });
    },
  };
}
