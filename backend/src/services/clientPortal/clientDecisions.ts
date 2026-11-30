/**
 * The client's Decision log (EP2.4). Reads only through the wall (a question staff have not shown them, or another
 * company's, cannot come back): the questions still waiting on them, and every answer on record with who and when.
 */
import type { Model } from 'sequelize';
import { ClientDecision } from '../../models';
import { clientRead, companyRoster } from './clientPortalReads';
import type { PortalRole } from './clientPortalAccess';
import { decisionTime } from './decisionShared';

export interface ClientDecisionView { id: string; question: string; context: string | null; askedAt: string | null; answer: 'yes' | 'no' | null; answeredBy: string | null; answeredAt: string | null }
export interface ClientDecisionScreen { waiting: ClientDecisionView[]; log: ClientDecisionView[]; canAnswer: boolean }

const v = (m: Model, k: string) => m.get(k) as never;

export async function clientDecisionScreen(orgId: string, role: PortalRole): Promise<ClientDecisionScreen> {
  const [rows, roster] = await Promise.all([clientRead(ClientDecision, orgId, {}, { order: [['created_at', 'ASC']] }), companyRoster(orgId)]);
  const names = new Map(roster.map((p) => [p.enrollmentId, p.name]));
  const all = rows.map((r) => ({
    id: v(r, 'id'), question: v(r, 'question'), context: v(r, 'context'), askedAt: decisionTime(r.get('created_at')), answer: v(r, 'answer'),
    answeredBy: v(r, 'answered_by_enrollment_id') ? names.get(v(r, 'answered_by_enrollment_id')) || 'Your team' : null, answeredAt: decisionTime(r.get('answered_at')),
  })) as ClientDecisionView[];
  return {
    waiting: all.filter((d) => !d.answer),
    log: all.filter((d) => d.answer).sort((a, b) => String(b.answeredAt).localeCompare(String(a.answeredAt))),
    canAnswer: role !== 'viewer',
  };
}
