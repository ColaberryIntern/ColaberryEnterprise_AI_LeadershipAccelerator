/**
 * Everything we hold on one Enterprise customer, for Ali's SYNAPSE E-Intake tab (EI1.1).
 *
 * Ali, 2026-12-04: "my tab should have everything there is to know about this customer that is
 * in our database." Built on clientDetail (the admin page's assembly, so the two never disagree)
 * plus what the admin page does not show: the client's own research, their client portal, the
 * emails and calls with them, a dated timeline, and the links to their pages.
 *
 * Failure modes handled: every extra section loads on its own; one that fails is marked
 * `{ unavailable: <error class> }`, logged, and the rest still builds. Never throws.
 * Never includes the signed Command Center and demo links (EI1.2 mints those only on a click).
 * Reads only: running it twice changes nothing and gives the same file.
 */
import type EnterpriseIntake from '../../models/EnterpriseIntake';
import { clientDetail, type ClientDetail } from './enterpriseClientDetail';
import type { ClientPlanReviewData } from './clientPlan/clientPlanActions';

export const EMAIL_CAP = 25;
export const CALL_CAP = 25;
export const PORTAL_ROW_CAP = 50;

export interface Unavailable { unavailable: string }
export type Section<T> = T | Unavailable;
export const isUnavailable = (x: unknown): x is Unavailable =>
  typeof x === 'object' && x !== null && typeof (x as Unavailable).unavailable === 'string';

export type BuildState = 'not_interviewed' | 'waiting' | 'started' | 'refused';
export interface BuildStatus { state: BuildState; startedAt: string | null; reason: string | null; attempts: number; failures: number }
export interface EmailItem { at: string; from: string; subject: string; text: string }
export interface CallItem { at: string; direction: string | null; status: string | null; transcript: string }
export interface PortalRow { title: string; status: string | null; date: string | null }
export interface PortalSummary { enabled: boolean; stage: string | null; trainingSeats: number | null; sections: Record<string, PortalRow[]> }
export interface TimelineItem { at: string; what: string }

export interface ClientFile {
  base: Section<ClientDetail>;
  clientResearch: unknown;
  build: BuildStatus;
  /** 2026-12-29: the full build plan: held or approved, what was flagged, notes, and the hosted pages. */
  buildPlan: Section<ClientPlanReviewData>;
  portal: Section<PortalSummary | null>;
  emails: Section<EmailItem[]>;
  calls: Section<CallItem[]>;
  timeline: TimelineItem[];
  urls: { enterprise: string; basecampList: string | null; basecampProject: string | null; website: string | null };
}

const iso = (d: unknown): string | null => {
  if (!d) return null;
  const t = new Date(d as string | Date);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
};

function logUnavailable(section: string, intakeId: string, err: unknown): Unavailable {
  const e = err as { name?: string; message?: string };
  const errorClass = e?.name && e.name !== 'Error' ? e.name : 'SectionReadError';
  console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'e_intake_section_failed',
    outcome: 'failure', error_class: errorClass, context: { section, intake_id: intakeId, message: String(e?.message ?? '').slice(0, 200) } }));
  return { unavailable: errorClass };
}

async function section<T>(name: string, intakeId: string, read: () => Promise<T>): Promise<Section<T>> {
  try { return await read(); } catch (err) { return logUnavailable(name, intakeId, err); }
}

/** Pure: the build state from columns already on the intake (never calls the build service). */
export function buildStatusOf(i: Pick<EnterpriseIntake, 'understanding_id' | 'interviewed_at' | 'demo_started_at' | 'demo_reason' | 'demo_attempts' | 'demo_failures'>): BuildStatus {
  const base = { startedAt: iso(i.demo_started_at), reason: i.demo_reason || null, attempts: i.demo_attempts || 0, failures: i.demo_failures || 0 };
  if (!i.understanding_id || !i.interviewed_at) return { state: 'not_interviewed', ...base };
  if (i.demo_started_at) return { state: 'started', ...base };
  if (i.demo_reason) return { state: 'refused', ...base };
  return { state: 'waiting', ...base };
}

/** Pure: every dated thing about the customer, oldest first. */
export function timelineOf(i: EnterpriseIntake, emails: Section<EmailItem[]>, calls: Section<CallItem[]>): TimelineItem[] {
  const out: TimelineItem[] = [];
  const add = (at: unknown, what: string) => { const t = iso(at); if (t) out.push({ at: t, what }); };
  add(i.createdAt, 'Booked the demo pilot');
  add(i.interview_scheduled_for, 'AI interview planned');
  add(i.interviewed_at, 'AI interview finished');
  add(i.researched_at, 'Research finished');
  add(i.demo_started_at, 'Command Center and demo build started');
  add(i.meeting_booking_at, 'Meeting booked');
  add(i.meeting_start, 'Meeting');
  add(i.ali_brief_sent_at, 'Brief sent to Ali');
  add(i.options_email_sent_at, 'Pilot options email sent');
  add(i.proposal_drafted_at, 'Proposal drafted');
  add(i.proposal_sent_at, 'Proposal sent');
  add(i.signed_at, 'Signed');
  add(i.lost_at, `Lost${i.lost_reason ? `: ${i.lost_reason}` : ''}`);
  if (Array.isArray(emails)) for (const e of emails) add(e.at, `Email ${e.from}: ${e.subject}`);
  if (Array.isArray(calls)) for (const c of calls) add(c.at, `Call${c.direction ? ` (${c.direction})` : ''}`);
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

async function readEmails(i: EnterpriseIntake): Promise<EmailItem[]> {
  const { emailTouches } = await import('./enterpriseIntakeSync');
  // The latest EMAIL_CAP by received date (the sync's oldest-first page would show the oldest), oldest first.
  const touches = await emailTouches(i, new Date(0), EMAIL_CAP, true);
  return touches.map((t) => ({ at: t.at.toISOString(), from: t.who, subject: t.subject, text: t.text.slice(0, 4000) }));
}

async function readCalls(i: EnterpriseIntake): Promise<CallItem[]> {
  if (!i.lead_id) return [];
  const { QueryTypes } = await import('sequelize');
  const EI = (await import('../../models/EnterpriseIntake')).default;
  const rows = (await EI.sequelize!.query(
    `SELECT created_at, direction, status, coalesce(provider_response->>'transcript', '') AS transcript
       FROM communication_logs
      WHERE lead_id = :lead AND channel = 'voice'
      ORDER BY created_at DESC
      LIMIT :cap`,
    { type: QueryTypes.SELECT, replacements: { lead: i.lead_id, cap: CALL_CAP } },
  )) as Array<{ created_at: Date; direction: string | null; status: string | null; transcript: string }>;
  return rows.reverse().map((r) => ({ at: new Date(r.created_at).toISOString(), direction: r.direction, status: r.status, transcript: r.transcript.slice(0, 8000) }));
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const bytes = (n: unknown) => (typeof n === 'number' || (typeof n === 'string' && n !== '') ? ` (${Math.max(1, Math.round(Number(n) / 1024)).toLocaleString('en-US')} KB)` : '');
/** A meeting recap is JSON ({ summary, decisions, actions, recordingUrl }); show its summary, never the object. */
const recapSummary = (recap: unknown): string => {
  const sum = recap && typeof recap === 'object' ? (recap as { summary?: unknown }).summary : null;
  return typeof sum === 'string' && sum.trim() ? `: ${sum.trim().slice(0, 160)}` : '';
};
const money = (cents: unknown) => (cents === null || cents === undefined ? '' : ` $${(Number(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`);

/** Each portal table: label, model export name, how to title a row, which date to show. Read through the governed staff path. */
const PORTAL_TABLES: Array<[string, string, (r: Row) => string, (r: Row) => unknown]> = [
  ['Milestones', 'ClientMilestone', (r) => str(r.title), (r) => r.due_on],
  ['Requests', 'ClientRequest', (r) => `${str(r.title)}${r.owner_name ? ` (owner: ${str(r.owner_name)})` : ''}`, (r) => r.due_on],
  ['Files', 'ClientFile', (r) => `${str(r.original_name)}${bytes(r.size_bytes)} (${r.direction === 'from_client' ? 'from the client' : 'to the client'})`, (r) => r.created_at],
  ['Meetings', 'ClientMeeting', (r) => `Meeting${recapSummary(r.recap)}`, (r) => r.starts_at],
  ['Decisions', 'ClientDecision', (r) => `${str(r.question)}${r.answer ? ` → ${str(r.answer)}` : ''}`, (r) => r.answered_at || r.created_at],
  ['Issues', 'ClientIssue', (r) => `#${str(r.number)} ${str(r.title)}${r.severity ? ` (${str(r.severity)})` : ''}`, (r) => r.created_at],
  ['Proposals', 'ClientProposal', (r) => `v${str(r.version)} ${str(r.title)}`, (r) => r.created_at],
  ['Contracts', 'ClientContract', (r) => `${str(r.title)}${r.term ? ` (${str(r.term)})` : ''}`, (r) => r.signed_on || r.created_at],
  ['Invoices', 'ClientInvoice', (r) => `${str(r.number)} ${str(r.description)}${money(r.amount_cents)}`.trim(), (r) => r.paid_on || r.sent_on || r.due_on],
  ['Training invites', 'ClientTrainingInvite', (r) => str(r.email), (r) => r.sent_at || r.created_at],
];

function portalRow(row: Row, title: (r: Row) => string, date: (r: Row) => unknown): PortalRow {
  return { title: (title(row) || '(untitled)').slice(0, 240), status: (row.status as string) ?? null, date: iso(date(row)) };
}

async function readPortal(i: EnterpriseIntake): Promise<PortalSummary | null> {
  if (!i.org_id) return null;
  const models = (await import('../../models')) as unknown as Record<string, unknown>;
  const { staffRead } = await import('../clientPortal/clientPortalReads');
  const portal = (await (models.ClientPortal as { findByPk: (id: string) => Promise<{ get: (k: string) => unknown } | null> }).findByPk(i.org_id));
  const sections: Record<string, PortalRow[]> = {};
  for (const [label, modelName, title, date] of PORTAL_TABLES) {
    const model = models[modelName];
    if (!model) continue;
    const rows = await staffRead(model as never, i.org_id, {}, { order: [['created_at', 'DESC']], limit: PORTAL_ROW_CAP });
    sections[label] = rows.map((r) => portalRow(r.get({ plain: true }) as Row, title, date));
  }
  const training = await (models.ClientTraining as { findByPk: (id: string) => Promise<{ get: (k: string) => unknown } | null> }).findByPk(i.org_id);
  const seats = training?.get('seats');
  return { enabled: portal?.get('enabled') === true, stage: (portal?.get('stage') as string | undefined) ?? null, trainingSeats: seats === undefined || seats === null ? null : Number(seats), sections };
}

/** The whole file for one intake. Never throws; never holds a signed link. */
export async function clientFileFor(i: EnterpriseIntake, frontendUrl: string): Promise<ClientFile> {
  const [base, emails, calls, portal, buildPlan] = await Promise.all([
    section('detail', i.id, () => clientDetail(i)),
    section('emails', i.id, () => readEmails(i)),
    section('calls', i.id, () => readCalls(i)),
    section('portal', i.id, () => readPortal(i)),
    section('build_plan', i.id, async () => (await import('./clientPlan/clientPlanActions')).clientPlanReview(i.id)),
  ]);
  return {
    base,
    clientResearch: i.client_research ?? null,
    build: buildStatusOf(i),
    buildPlan,
    portal,
    emails,
    calls,
    timeline: timelineOf(i, emails, calls),
    urls: {
      enterprise: `${frontendUrl.replace(/\/+$/, '')}/admin/enterprise-clients/${i.id}`,
      basecampList: isUnavailable(base) ? null : base.basecampUrl,
      basecampProject: isUnavailable(base) ? null : base.projectUrl,
      website: i.website || null,
    },
  };
}
