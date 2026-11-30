/**
 * Staff side of the Decision log (EP2.4): /api/admin/enterprise-clients/:id/portal/decisions.
 * Staff put a yes / no question to the client (keyed, so a double click asks once), choose whether the client sees it,
 * and read the answers with who answered and when. An answered decision is a record: it cannot be hidden again (409).
 */
import { z } from 'zod';
import { QueryTypes, type Model } from 'sequelize';
import { sequelize } from '../../config/database';
import { ClientDecision } from '../../models';
import { staffRead, companyRoster } from './clientPortalReads';
import { DecisionRefused, decisionTime } from './decisionShared';

const text = (max: number) => z.string().trim().min(1).max(max);
export const createDecisionSchema = z.object({
  question: text(300),
  context: z.string().trim().max(2000).nullable().optional(),
  clientVisible: z.boolean(),
  clientKey: text(64),
}).strict();
export const visibilityBody = z.object({ clientVisible: z.boolean() }).strict();

export interface StaffDecision {
  id: string; question: string; context: string | null; clientVisible: boolean; askedAt: string | null;
  answer: 'yes' | 'no' | null; answeredBy: string | null; answeredAt: string | null;
}

const v = (m: Model, k: string) => m.get(k) as never;

export async function listDecisions(orgId: string): Promise<StaffDecision[]> {
  const [rows, roster] = await Promise.all([staffRead(ClientDecision, orgId, {}, { order: [['created_at', 'DESC']] }), companyRoster(orgId)]);
  const names = new Map(roster.map((p) => [p.enrollmentId, p.name]));
  return rows.map((r) => ({
    id: v(r, 'id'), question: v(r, 'question'), context: v(r, 'context'), clientVisible: v(r, 'client_visible'), askedAt: decisionTime(r.get('created_at')),
    answer: v(r, 'answer'), answeredBy: v(r, 'answered_by_enrollment_id') ? names.get(v(r, 'answered_by_enrollment_id')) || 'Client' : null,
    answeredAt: decisionTime(r.get('answered_at')),
  }));
}

export async function createDecision(orgId: string, adminId: string | null, input: z.infer<typeof createDecisionSchema>): Promise<{ id: string; created: boolean }> {
  const rows = await sequelize.query<{ id: string }>(
    `INSERT INTO client_decisions (org_id, client_visible, client_key, question, context, asked_by_admin_id)
     VALUES (:orgId, :clientVisible, :clientKey, :question, :context, :adminId)
     ON CONFLICT (org_id, client_key) WHERE client_key IS NOT NULL DO NOTHING RETURNING id`,
    { type: QueryTypes.SELECT, replacements: { orgId, clientVisible: input.clientVisible, clientKey: input.clientKey, question: input.question, context: input.context ?? null, adminId } },
  );
  if (rows.length) return { id: rows[0].id, created: true };
  const first = await ClientDecision.findOne({ where: { org_id: orgId, client_key: input.clientKey } });
  if (!first) throw new DecisionRefused('Decision not found', 404);
  return { id: v(first, 'id'), created: false };
}

export async function setDecisionVisibility(orgId: string, id: string, visible: boolean): Promise<{ id: string; clientVisible: boolean }> {
  const row = await ClientDecision.findOne({ where: { id, org_id: orgId } });
  if (!row) throw new DecisionRefused('Decision not found', 404);
  const answered = () => new DecisionRefused('The client has answered this; it stays on their record', 409);
  if (!visible && v(row, 'answer')) throw answered();
  // Hiding is conditional in the write itself (EP2.4 verifier): an answer that lands between the read above and this
  // update must not be hidden, so the update only matches a still-unanswered row and 0 rows means "answered meanwhile".
  const where = visible ? { id, org_id: orgId } : { id, org_id: orgId, answer: null };
  const [n] = await ClientDecision.update({ client_visible: visible, updated_at: new Date() }, { where });
  if (n === 0) throw visible ? new DecisionRefused('Decision not found', 404) : answered();
  return { id, clientVisible: visible };
}
