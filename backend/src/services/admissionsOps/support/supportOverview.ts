/**
 * The Support screen (AO7.1, kit demo/Support.html). Open tickets are the internal ones about a student (the AI staff's
 * DM conversations); Zendesk is shown as NOT connected with what it needs, and no Zendesk number is ever invented.
 * Each ticket with a student carries the paid-without-access check; the same check runs over every student paid in the
 * last 90 days without portal access. The rule: any open ticket for a student shows before anyone replies to them, so
 * no one starts a second thread. Read only; a reply is drafted to Approvals (support.draftReply), never sent.
 */
import { readSystems } from '../sources/freshnessService';
import type { SystemFreshness } from '../sources/freshness';
import { checkAccess, type AccessCheck, type Health } from './accessCheck';
import { readAccess, readOpenTickets, readPaidWithoutAccess, type AccessRow, type TicketRow } from './supportQueries';

const DAY = 86_400_000;
const TYPE_LABEL: Record<string, string> = { student_support: 'Mentor conversation (Reese)', curriculum_support: 'Curriculum conversation (Dara)' };
const ASSIGNED: Record<string, string> = { ai_staff: 'AI staff', human: 'A person', agent: 'An agent', cory: 'Cory', org_member: 'A person' };
export const SUPPORT_RULE = 'Before you reply to a student anywhere else, any open ticket for them shows here first, so no one starts a second thread. A reply is drafted on that ticket and waits in Approvals.';

export interface SupportInput { now: Date; tickets: TicketRow[]; access: AccessRow[]; paidNoAccess: { count: number; rows: AccessRow[] }; systems: SystemFreshness[] }

export function healthOf(systems: SystemFreshness[]): Health {
  const h: Health = {};
  for (const s of systems) if (s.id === 'paysimple' || s.id === 'app_colaberry') h[s.id] = s.status;
  return h;
}

export function assembleSupport(i: SupportInput) {
  const health = healthOf(i.systems);
  const byId = new Map(i.access.map((a) => [a.enrollment_id, a]));
  const checkFor = (id: string | null): AccessCheck | null => { const r = id ? byId.get(id) : undefined; return r ? checkAccess(r, health) : null; };
  const openFor = new Map<string, number>();
  for (const t of i.tickets) if (t.enrollment_id) openFor.set(t.enrollment_id, (openFor.get(t.enrollment_id) ?? 0) + 1);
  const tickets = i.tickets.map((t) => ({
    id: t.id, number: t.ticket_number, title: t.title, type: TYPE_LABEL[t.type] ?? t.type, status: t.status, priority: t.priority,
    open_days: Math.max(0, Math.floor((i.now.getTime() - new Date(t.created_at).getTime()) / DAY)),
    assigned: t.assigned_to_type ? ASSIGNED[t.assigned_to_type] ?? t.assigned_to_type : 'Unassigned',
    student: t.enrollment_id ? { enrollment_id: t.enrollment_id, name: t.full_name?.trim() || 'Unnamed', link: `/admin/admissions-ops/students/${t.enrollment_id}` } : null,
    check: checkFor(t.enrollment_id),
  }));
  const zendesk = i.systems.find((s) => s.id === 'zendesk');
  const typeCounts = new Map<string, number>();
  for (const t of tickets) typeCounts.set(t.type, (typeCounts.get(t.type) ?? 0) + 1);
  return {
    generated_at: i.now.toISOString(),
    zendesk: { state: zendesk && zendesk.status === 'ok' ? 'connected' as const : 'not_connected' as const, needs: zendesk?.needed ?? 'A read-only Zendesk API token and subdomain' },
    tickets,
    by_type: [...typeCounts.entries()].map(([type, n]) => ({ type, n, share: tickets.length ? Math.round((n / tickets.length) * 1000) / 10 : 0 })).sort((a, b) => b.n - a.n),
    paid_without_access: {
      count: i.paidNoAccess.count, window_days: 90,
      students: i.paidNoAccess.rows.map((r) => ({ enrollment_id: r.enrollment_id, name: r.full_name?.trim() || 'Unnamed', link: `/admin/admissions-ops/students/${r.enrollment_id}`,
        open_tickets: openFor.get(r.enrollment_id) ?? 0, check: checkAccess(r, health) })),
    },
    procedure: [
      { step: 'Payment', does: 'Confirm PaySimple charged it' }, { step: 'Enrollment', does: 'Confirm the registration in app.colaberry' },
      { step: 'Activation', does: 'Check whether access was ever granted' }, { step: 'Reply', does: 'Only then draft the answer, on the existing ticket' },
    ],
    rule: SUPPORT_RULE,
  };
}
export type SupportPayload = ReturnType<typeof assembleSupport>;

export async function buildSupport(now: Date = new Date()) {
  const [tickets, paidNoAccess, systems] = await Promise.all([readOpenTickets(), readPaidWithoutAccess(new Date(now.getTime() - 90 * DAY)), readSystems(now)]);
  const access = await readAccess([...new Set(tickets.map((t) => t.enrollment_id).filter((x): x is string => !!x))]);
  return assembleSupport({ now, tickets, access, paidNoAccess, systems });
}

/** One student's check, for the agent's support.checkRecords and the route; null when no such enrollment. */
export async function checkOne(enrollmentId: string, now: Date = new Date()): Promise<AccessCheck | null> {
  const [rows, systems] = await Promise.all([readAccess([enrollmentId]), readSystems(now)]);
  return rows[0] ? checkAccess(rows[0], healthOf(systems)) : null;
}
