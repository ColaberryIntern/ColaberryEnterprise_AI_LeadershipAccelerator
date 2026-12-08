/**
 * govApprovalsStore (GV2.3): the recorded approvals of a gov contract (govApprovals.ts holds the rules).
 *
 * Table gov_approvals: additive and lazy (CREATE TABLE IF NOT EXISTS on first use, like govAssignRuns.ts / govWorkTabStore.ts).
 * Idempotency: UNIQUE (delivery_project_id, step). Recording inserts ON CONFLICT DO NOTHING; a second approve (a double click,
 * a retry, two people at once) reads back the SAME row, so each step is recorded once with who and when.
 * Failure: a database error propagates (the route answers 500 and logs its error class); nothing is retried here, the click
 * is the retry and it is safe because of the unique index.
 */
import { QueryTypes } from 'sequelize';
import type { ApprovalRecord, ApprovalStep } from './govApprovals';

let ready: Promise<void> | null = null;
async function db() {
  const { sequelize } = await import('../../config/database');
  if (!ready) {
    ready = (async () => {
      await sequelize.query(`CREATE TABLE IF NOT EXISTS gov_approvals (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), delivery_project_id uuid NOT NULL, step text NOT NULL,
        approved_by text NOT NULL, approver_name text NOT NULL, approved_at timestamptz NOT NULL DEFAULT NOW())`);
      await sequelize.query(`CREATE UNIQUE INDEX IF NOT EXISTS gov_approvals_one_per_step ON gov_approvals (delivery_project_id, step)`);
    })().catch((err) => { ready = null; throw err; });
  }
  await ready;
  return sequelize;
}

interface Row { id: string; delivery_project_id: string; step: string; approved_by: string; approver_name: string; approved_at: Date | string }
const COLS = 'id, delivery_project_id, step, approved_by, approver_name, approved_at';
const toRecord = (r: Row): ApprovalRecord => ({ id: String(r.id), projectId: String(r.delivery_project_id), step: r.step as ApprovalStep,
  approvedBy: String(r.approved_by), approverName: String(r.approver_name), approvedAt: new Date(r.approved_at).toISOString() });

/** The approvals recorded for this contract so far (0 to 4). */
export async function listApprovals(projectId: string): Promise<ApprovalRecord[]> {
  const s = await db();
  const rows = await s.query<Row>(`SELECT ${COLS} FROM gov_approvals WHERE delivery_project_id = :p ORDER BY approved_at`,
    { replacements: { p: projectId }, type: QueryTypes.SELECT });
  return rows.map(toRecord);
}

/** Record one step: the first call records it, every later call returns that same record (created: false). */
export async function recordApproval(projectId: string, step: ApprovalStep, by: string, name: string): Promise<{ record: ApprovalRecord; created: boolean }> {
  const s = await db();
  const inserted = await s.query<Row>(`INSERT INTO gov_approvals (delivery_project_id, step, approved_by, approver_name) VALUES (:p, :s, :b, :n)
      ON CONFLICT (delivery_project_id, step) DO NOTHING RETURNING ${COLS}`,
    { replacements: { p: projectId, s: step, b: by.trim().toLowerCase(), n: (name || by).trim().slice(0, 120) }, type: QueryTypes.SELECT });
  if (inserted[0]) return { record: toRecord(inserted[0]), created: true };
  const existing = await s.query<Row>(`SELECT ${COLS} FROM gov_approvals WHERE delivery_project_id = :p AND step = :s LIMIT 1`,
    { replacements: { p: projectId, s: step }, type: QueryTypes.SELECT });
  if (!existing[0]) throw Object.assign(new Error('Could not record or find the approval.'), { error_class: 'ContractViolation' });
  return { record: toRecord(existing[0]), created: false };
}

/** The contract's title (its delivery project name), or null when no such project exists. */
export async function contractTitle(projectId: string): Promise<string | null> {
  const { default: DeliveryProject } = await import('../../models/DeliveryProject');
  const project = await DeliveryProject.findByPk(projectId, { attributes: ['id', 'name'] });
  return project ? String((project as unknown as { name: string }).name || 'Gov contract') : null;
}

/** The platform identity id for an email (the reviewer the gold gate is recorded under), or null. */
export async function identityIdFor(email: string): Promise<string | null> {
  const { default: PlatformIdentity } = await import('../../models/PlatformIdentity');
  const { normalizeEmail } = await import('../../modules/identity/platformIdentityService');
  const identity = await PlatformIdentity.findOne({ where: { primary_email: normalizeEmail(email) } });
  return identity ? String((identity as unknown as { id: string }).id) : null;
}

/** Tests only. */
export function resetApprovalsSchema(): void { ready = null; }
