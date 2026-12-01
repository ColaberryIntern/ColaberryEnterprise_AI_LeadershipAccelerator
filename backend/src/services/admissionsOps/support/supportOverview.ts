/**
 * The Support screen (AO7.1, kit demo/Support.html). Open tickets are the internal ones about a student (the AI staff's
 * DM conversations). Zendesk (AO10.3) is listed beside them when it is connected: its open tickets, each tied to a
 * student only through a confirmed identity link; otherwise it is shown as not connected (with what it needs) or as
 * down (with the reason), and no Zendesk number is ever invented.
 * Each ticket with a student carries the paid-without-access check; the same check runs over every student paid in the
 * last 90 days without portal access. The rule: any open ticket for a student shows before anyone replies to them, so
 * no one starts a second thread. Read only; a reply is drafted to Approvals (support.draftReply), never sent.
 */
import { readSystems } from '../sources/freshnessService';
import type { SystemFreshness } from '../sources/freshness';
import { checkAccess, type AccessCheck, type Health } from './accessCheck';
import { readAccess, readOpenTickets, readPaidWithoutAccess, type AccessRow, type TicketRow } from './supportQueries';
import { readZendeskOpen, type ZendeskRead } from './zendeskTickets';

const DAY = 86_400_000;
const TYPE_LABEL: Record<string, string> = { student_support: 'Mentor conversation (Reese)', curriculum_support: 'Curriculum conversation (Dara)' };
const ASSIGNED: Record<string, string> = { ai_staff: 'AI staff', human: 'A person', agent: 'An agent', cory: 'Cory', org_member: 'A person' };
export const SUPPORT_RULE = 'Before you reply to a student anywhere else, any open ticket for them shows here first, so no one starts a second thread. A reply is drafted on that ticket and waits in Approvals.';

export interface SupportInput { now: Date; tickets: TicketRow[]; access: AccessRow[]; paidNoAccess: { count: number; rows: AccessRow[] }; systems: SystemFreshness[]; zendesk?: ZendeskRead }

const studentLink = (ref: string) => `/admin/admissions-ops/students/${ref}`;

/** The Zendesk block: its own state, never inferred from another system. */
export function zendeskBlock(read: ZendeskRead, needs: string) {
  const base = { needs, pulled_at: null as string | null, unread: null as string | null, total: null as number | null, tickets: [] as Array<{ id: number; subject: string; status: string; updated_at: string; requester: string; url: string; student: { enrollment_id: string; link: string } | null }> };
  if (read.state === 'not_connected') return { ...base, state: 'not_connected' as const };
  if (read.state === 'down') return { ...base, state: 'down' as const, unread: read.reason };
  return { ...base, state: 'connected' as const, pulled_at: read.pulled_at, total: read.total,
    tickets: read.tickets.map((t) => ({ id: t.id, subject: t.subject, status: t.status, updated_at: t.updated_at, requester: t.requester, url: t.url,
      student: t.enterprise_ref ? { enrollment_id: t.enterprise_ref, link: studentLink(t.enterprise_ref) } : null })) };
}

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
  const zendeskNeeds = i.systems.find((s) => s.id === 'zendesk')?.needed ?? 'A Zendesk OAuth client with read scope, approved once';
  const typeCounts = new Map<string, number>();
  for (const t of tickets) typeCounts.set(t.type, (typeCounts.get(t.type) ?? 0) + 1);
  return {
    generated_at: i.now.toISOString(),
    zendesk: zendeskBlock(i.zendesk ?? { state: 'not_connected' }, zendeskNeeds),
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
  const [tickets, paidNoAccess, systems, zendesk] = await Promise.all([readOpenTickets(), readPaidWithoutAccess(new Date(now.getTime() - 90 * DAY)), readSystems(now), readZendeskOpen(now)]);
  const access = await readAccess([...new Set(tickets.map((t) => t.enrollment_id).filter((x): x is string => !!x))]);
  return assembleSupport({ now, tickets, access, paidNoAccess, systems, zendesk });
}

/** One student's check, for the agent's support.checkRecords and the route; null when no such enrollment. */
export async function checkOne(enrollmentId: string, now: Date = new Date()): Promise<AccessCheck | null> {
  const [rows, systems] = await Promise.all([readAccess([enrollmentId]), readSystems(now)]);
  return rows[0] ? checkAccess(rows[0], healthOf(systems)) : null;
}
