/**
 * The Admissions screen (AO6.1, kit demo/Admissions.html), built from what this platform actually holds.
 *
 *   counts     registrations, confirmed paid, activated, engaged for the target period (today/funnel.ts) and the revenue
 *              recorded on those paid enrollments; each with its source and pull time. Won and revenue link to Payments.
 *   lifecycle  each stage names its system; a stage nobody reads says so instead of a number
 *   pipeline   the platform's own hand-kept sales pipeline (the Pipeline page), linked, never changed here
 *   exceptions today's open admissions alerts (AO5.1)
 *   follow_ups scheduled follow-up appointments due within 7 days, LAST CONTACT FIRST (the longest-waiting first; never
 *              contacted at the very top), with the channel and gist of that contact
 *   open_house registrations per recent event and how many of those registrants later paid
 *   ghl        AO10.1 (M4 D6): the GHL Admissions Pipeline (School of Data Analytics) counted per stage, read through
 *              the GHL source's guard; if GHL does not answer, the section says so and shows no number
 *   not_read   what the kit asks for that nothing reads: the opportunity value in GHL and lost reasons. Shown as
 *              missing, never estimated.
 * Pure assembly (assembleAdmissions) is separate from the reads (buildAdmissions) and tested without a database.
 */
import AdmissionsOpsAlert from '../../../models/AdmissionsOpsAlert';
import { centralDay } from '../alerts/alertEngine';
import { TRIGGERS } from '../alerts/triggers';
import { readSystems } from '../sources/freshnessService';
import { readStageCounts } from '../sources/ghlPipelines';
import { source } from '../sources/sourceRegistry';
import { readFunnel, type FunnelCounts } from '../today/funnel';
import { currentTarget } from '../today/targets';
import { readFollowUps, readOpenHouse, readPaidRevenue, readPipelineStages, type FollowUpRow, type OpenHouseRow, type StageRow } from './admissionsQueries';

const DAY = 86_400_000;
export const GHL_ADMISSIONS_PIPELINE = 'Admissions Pipeline';
export type GhlPipelineRead = { ok: true; pulled_at: string; pipeline: string; total: number; stages: Array<{ stage: string; n: number }> } | { ok: false; reason: string };
const STAGE_ORDER = ['new_lead', 'contacted', 'meeting_scheduled', 'proposal_sent', 'negotiation', 'enrolled', 'lost'];
const STAGE_LABEL: Record<string, string> = { new_lead: 'New lead', contacted: 'Contacted', meeting_scheduled: 'Meeting scheduled', proposal_sent: 'Proposal sent', negotiation: 'Negotiation', enrolled: 'Enrolled', lost: 'Lost' };

export interface Period { label: string; starts_on: string; ends_on: string; from_target: boolean }
export interface AdmissionsInput {
  now: Date; period: Period; funnel: FunnelCounts; revenue: { total: number; enrollments: number };
  stages: StageRow[]; followUps: FollowUpRow[]; openHouse: OpenHouseRow[];
  exceptions: Array<{ id: string; trigger: string; subject_label: string; reason: string }>;
  appSyncedAt: string | null;
  ghl: GhlPipelineRead;
}

/** The target's period when one covers today, else the last 30 days (Central). */
/** Last contact first: never contacted on top, then the oldest last contact, then the earliest due. Deterministic. */
export function sortFollowUps(rows: FollowUpRow[]): FollowUpRow[] {
  const t = (v: Date | string | null) => (v ? new Date(v).getTime() : -Infinity);
  return [...rows].sort((a, b) => t(a.last_at) - t(b.last_at) || t(a.due_at) - t(b.due_at) || a.appointment_id.localeCompare(b.appointment_id));
}

export function periodFor(today: string, target: { label: string; starts_on: string; ends_on: string } | null): Period {
  if (target) return { label: target.label, starts_on: target.starts_on, ends_on: target.ends_on, from_target: true };
  const start = new Date(Date.parse(`${today}T00:00:00Z`) - 29 * DAY).toISOString().slice(0, 10);
  return { label: 'Last 30 days', starts_on: start, ends_on: today, from_target: false };
}

export function assembleAdmissions(i: AdmissionsInput) {
  const pulled = i.now.toISOString();
  const app = { source: 'app_colaberry' as const, pulled_at: pulled };
  const byStage = new Map(i.stages.map((s) => [s.stage, s.n]));
  const label = new Map(TRIGGERS.map((t) => [t.id, t.label]));
  return {
    generated_at: pulled,
    period: i.period,
    counts: [
      { key: 'registrations', label: 'Registered', value: i.funnel.registrations, ...app, link: null },
      { key: 'confirmed_paid', label: 'Confirmed paid', value: i.funnel.confirmed_paid, ...app, link: '/admin/admissions-ops/payments' },
      { key: 'activated', label: 'Activated', value: i.funnel.activated, ...app, link: null },
      { key: 'engaged', label: 'Engaged this week', value: i.funnel.engaged, ...app, link: null },
      { key: 'revenue', label: 'Revenue recorded on paid enrollments', value: Math.round(i.revenue.total), ...app, link: '/admin/admissions-ops/payments' },
    ],
    lifecycle: [
      i.ghl.ok
        ? { stage: 'Lead and opportunity', system: 'ghl' as const, value: i.ghl.total, pulled_at: i.ghl.pulled_at, note: `Every opportunity in the GHL ${i.ghl.pipeline}, open or closed` }
        : { stage: 'Lead and opportunity', system: 'ghl' as const, value: null, pulled_at: null, note: `Not read: ${i.ghl.reason}` },
      { stage: 'Registered', system: 'app_colaberry' as const, value: i.funnel.registrations, pulled_at: pulled, note: null },
      { stage: 'Paid', system: 'app_colaberry' as const, value: i.funnel.confirmed_paid, pulled_at: pulled, note: 'payment_status, or a paying PaySimple subscription' },
      { stage: 'Activated', system: 'app_colaberry' as const, value: i.funnel.activated, pulled_at: pulled, note: null },
      { stage: 'Engaged', system: 'app_colaberry' as const, value: i.funnel.engaged, pulled_at: pulled, note: 'card or page activity in the last 7 days' },
    ],
    pipeline: {
      source: 'app_colaberry' as const, pulled_at: pulled, link: '/admin/pipeline', note: 'The hand-kept sales pipeline on the Pipeline page. Changed there, never here.',
      stages: STAGE_ORDER.map((s) => ({ stage: s, label: STAGE_LABEL[s], n: byStage.get(s) ?? 0 })),
    },
    ghl_pipeline: i.ghl.ok
      ? { source: 'ghl' as const, pulled_at: i.ghl.pulled_at, pipeline: i.ghl.pipeline, total: i.ghl.total, stages: i.ghl.stages, unread: null }
      : { source: 'ghl' as const, pulled_at: null, pipeline: GHL_ADMISSIONS_PIPELINE, total: null, stages: [], unread: i.ghl.reason },
    exceptions: i.exceptions.map((e) => ({ id: e.id, trigger: label.get(e.trigger) ?? e.trigger, subject: e.subject_label, reason: e.reason })),
    follow_ups: sortFollowUps(i.followUps).map((f) => ({
      appointment_id: f.appointment_id, lead_id: f.lead_id, name: f.name?.trim() || f.email || `Lead ${f.lead_id}`, due_at: new Date(f.due_at).toISOString(), title: f.title,
      last_contact: f.last_at ? { at: new Date(f.last_at).toISOString(), channel: f.last_channel ?? 'unknown', gist: (f.last_gist ?? '').trim().slice(0, 140) || null } : null,
      link: `/admin/leads/${f.lead_id}`,
    })),
    open_house: { ...app, events: i.openHouse.map((o) => ({ event_id: o.event_id, first_registered: new Date(o.first_registered).toISOString(), registered: o.registered, linked: o.linked, paid_after: o.paid_after })) },
    not_read: [
      { what: 'Opportunity value in GHL', why: 'Stages and won or lost status are read; the money value on each opportunity is not added up', needs: 'A decision on which value counts as won revenue (Payments already holds what was paid)' },
      { what: 'Lost reasons', why: 'No system records why a lead was lost', needs: 'A place to record it (GHL or the Pipeline page)' },
      { what: 'Open House attendance and no-shows', why: 'Attendance lives in the Eventbrite roster and the live-session records the Open House attendees page reads', needs: 'Open the Open House attendees page' },
    ],
    sources: { app_colaberry: i.appSyncedAt },
  };
}
export type AdmissionsPayload = ReturnType<typeof assembleAdmissions>;

export async function buildAdmissions(now: Date = new Date()) {
  const today = centralDay(now);
  const target = await currentTarget(today);
  const period = periodFor(today, target);
  const [funnel, revenue, stages, followUps, openHouse, alerts, systems, ghl] = await Promise.all([
    readFunnel(period.starts_on, period.ends_on, now), readPaidRevenue(period.starts_on, period.ends_on), readPipelineStages(),
    readFollowUps(new Date(now.getTime() + 7 * DAY)), readOpenHouse(),
    AdmissionsOpsAlert.findAll({ where: { alert_day: today, status: 'open', section: 'admissions' }, order: [['created_at', 'ASC']], limit: 100 }),
    readSystems(now), readGhlPipeline(now),
  ]);
  return assembleAdmissions({ now, period, funnel, revenue, stages, followUps, openHouse,
    exceptions: alerts.map((a) => ({ id: a.id, trigger: a.trigger, subject_label: a.subject_label, reason: a.reason })),
    appSyncedAt: systems.find((s) => s.id === 'app_colaberry')?.synced_at ?? null, ghl });
}

/** The GHL Admissions Pipeline per stage, through the GHL guard (timeout, capped retry, breaker). Never throws: a
 *  failure becomes a reason the screen shows. Not cached: each Admissions load is 1 + 1 + stages GETs (10 today),
 *  well under GHL v1's per-location limit; a 429 shows as "did not answer", never as a number. */
export async function readGhlPipeline(now: Date): Promise<GhlPipelineRead> {
  try {
    const r = await source('ghl').guard.call('stageCounts', () => readStageCounts(GHL_ADMISSIONS_PIPELINE));
    if (!r) return { ok: false, reason: `GHL has no pipeline named "${GHL_ADMISSIONS_PIPELINE}"` };
    return { ok: true, pulled_at: now.toISOString(), ...r };
  } catch (err) {
    const error_class = (err as { error_class?: string })?.error_class ?? 'UnexpectedError';
    console.warn(JSON.stringify({ timestamp: now.toISOString(), level: 'warn', service: 'backend', event: 'admissions_ops_ghl_pipeline_unread', outcome: 'failure', error_class }));
    return { ok: false, reason: error_class === 'NotConnected' ? 'GHL is not connected' : `GHL did not answer (${error_class})` };
  }
}
