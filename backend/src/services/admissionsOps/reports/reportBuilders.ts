/**
 * A builder per report whose sources are connected (AO8.1). Each returns figures; every figure names its source and
 * when it was pulled, and says whether it belongs to the period ('period') or is the state when built ('now', for a
 * figure the platform keeps no history of). Builders read only, through the screens' own read modules where one
 * exists, so a report and its screen never disagree. A report that needs an unconnected system has no builder.
 */
import { readPaidRevenue, readPipelineStages } from '../admissions/admissionsQueries';
import { readCohorts, readMembers } from '../academics/academicsQueries';
import { nextAnniversary } from '../academics/academicsOverview';
import { readFailures, readPlanMix } from '../payments/paymentsQueries';
import { readInvoices } from '../compliance/complianceQueries';
import { assembleAudit } from '../tfc/tfcAudit';
import { latestSnapshot } from '../tfc/tfcStore';
import { readFunnel } from '../today/funnel';
import { centralDay } from '../alerts/alertEngine';
import type { ReportId } from './reportCatalog';
import type { Period } from './reportPeriods';
import { readCancellations, readConversions, readLeadsInPeriod, readWithdrawalsNow } from './reportQueries';

export interface Figure { key: string; label: string; value: number | null; unit: 'count' | 'usd' | 'percent'; kind: 'period' | 'now'; source: string; pulled_at: string; note: string | null }
export type Builder = (p: Period, now: Date) => Promise<Figure[]>;

const APP = 'app.colaberry';
const fig = (now: Date, key: string, label: string, value: number | null, o: Partial<Pick<Figure, 'unit' | 'kind' | 'source' | 'note'>> = {}): Figure =>
  ({ key, label, value, unit: o.unit ?? 'count', kind: o.kind ?? 'period', source: o.source ?? APP, pulled_at: now.toISOString(), note: o.note ?? null });
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
/** A moment falls in a period when its Central calendar day does (so daylight saving never moves it across a boundary). */
const inPeriod = (t: number, p: Period) => { const d = centralDay(new Date(t)); return d >= p.start && d <= p.end; };

export const BUILDERS: Partial<Record<ReportId, Builder>> = {
  async opportunity_pipeline(p, now) {
    const [stages, leads] = await Promise.all([readPipelineStages(), readLeadsInPeriod(p.start, p.end)]);
    return [
      fig(now, 'new_leads', 'New leads in the period', leads.created),
      fig(now, 'new_leads_moved', 'Of those, already past New lead', leads.moved),
      ...stages.sort((a, b) => b.n - a.n).map((s) => fig(now, `stage_${s.stage}`, `Pipeline now: ${s.stage.replace(/_/g, ' ')}`, s.n, { kind: 'now' })),
      fig(now, 'ghl_opportunities', 'GHL opportunities and won deals', null, { source: 'ghl', note: 'not read: the GHL key held is another sub-account (v1 API)' }),
    ];
  },
  async enrollment_conversion(p, now) {
    const [f, rev] = await Promise.all([readFunnel(p.start, p.end, now), readPaidRevenue(p.start, p.end)]);
    return [
      fig(now, 'registrations', 'Registrations', f.registrations),
      fig(now, 'confirmed_paid', 'Confirmed paid', f.confirmed_paid, { note: 'PaySimple-paid enrollments and paying subscriptions started in the period' }),
      fig(now, 'activated', 'Activated (portal access on)', f.activated),
      fig(now, 'engaged', 'Academically engaged (last 7 days)', f.engaged, { kind: 'now' }),
      fig(now, 'paid_rate', 'Paid as a share of registrations', pct(f.confirmed_paid, f.registrations), { unit: 'percent' }),
      fig(now, 'revenue', 'Revenue on paid enrollments', rev.total, { unit: 'usd', source: `${APP} (amount PaySimple verified)` }),
    ];
  },
  async free_to_paid(p, now) {
    const c = await readConversions(p.start, p.end);
    return [
      fig(now, 'conversions', 'Converted to a paid membership', c.annual + c.monthly, { source: `${APP} subscriptions (PaySimple-paid)` }),
      fig(now, 'conversions_annual', 'Annual', c.annual, { source: `${APP} subscriptions (PaySimple-paid)` }),
      fig(now, 'conversions_monthly', 'Monthly', c.monthly, { source: `${APP} subscriptions (PaySimple-paid)` }),
    ];
  },
  async monthly_cohorts(p, now) {
    const today = p.end; const soon = new Date(Date.parse(`${p.end}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
    const cohorts = await readCohorts(today, soon);
    return [
      fig(now, 'cohorts', 'Cohorts in class or starting within 30 days', cohorts.length, { kind: 'now' }),
      ...cohorts.map((c) => fig(now, `cohort_${c.id}`, `${c.name}: paid students`, c.students, { kind: 'now', note: c.attendance === null ? 'no session held yet' : `attendance ${c.attendance}%` })),
    ];
  },
  async payment_plans(_p, now) {
    const plans = await readPlanMix();
    const total = plans.reduce((a, x) => a + x.n, 0);
    return [fig(now, 'paying_accounts', 'Paying accounts', total, { kind: 'now' }),
      ...plans.map((x) => fig(now, `plan_${x.plan}`, `On ${x.plan.replace(/_/g, ' ')}`, x.n, { kind: 'now', note: `${pct(x.n, total) ?? 0}% of paying accounts` }))];
  },
  async failed_outstanding_payments(_p, now) {
    const [failures, invoices] = await Promise.all([readFailures(), readInvoices()]);
    const unpaid = invoices.filter((i) => i.payment_status !== 'paid');
    return [
      fig(now, 'past_due', 'Recurring payments past due', failures.length, { kind: 'now', source: `${APP} subscriptions (as PaySimple reported)` }),
      fig(now, 'invoices_unpaid', 'Invoiced enrollments not yet paid', unpaid.length, { kind: 'now' }),
    ];
  },
  async tfc_reconciliation(_p, now) {
    const snap = await latestSnapshot();
    if (!snap) return [fig(now, 'snapshot', 'TFC export', null, { source: 'tfc', kind: 'now', note: 'no TFC export uploaded yet' })];
    const a = assembleAudit(snap, []);
    const src = `TFC export ${snap.meta.as_of} (${snap.meta.file_name})`;
    return [fig(now, 'accounts', 'Accounts in the export', snap.accounts.length, { kind: 'now', source: src }),
      ...a.exceptions.map((e) => fig(now, `exception_${e.id}`, e.label, e.n, { kind: 'now', source: src })),
      fig(now, 'charge_off_confirmed', 'Charge-offs TFC has confirmed in writing', a.accounts.filter((x) => x.charge_off.state === 'confirmed').length, { kind: 'now', source: src })];
  },
  async withdrawals_suspensions(_p, now) {
    const w = await readWithdrawalsNow();
    const note = 'as of now: the platform keeps no status-change date, so this cannot be bounded to the period';
    return [fig(now, 'withdrawn', 'Withdrawn', w.withdrawn, { kind: 'now', note }), fig(now, 'suspended', 'Suspended', w.suspended, { kind: 'now', note })];
  },
  async membership_retention(p, now) {
    const [members, cancelled] = await Promise.all([readMembers(), readCancellations(p.start, p.end)]);
    // The next anniversary on or after the period's first Central morning (12:00 UTC is always that Central day).
    const from = Date.parse(`${p.start}T12:00:00Z`) - 12 * 3_600_000;
    const renewals = members.filter((m) => inPeriod(nextAnniversary(new Date(m.converted_at).getTime(), m.plan, from), p)).length;
    return [
      fig(now, 'members', 'Paying members', members.length, { kind: 'now', source: `${APP} subscriptions (PaySimple-paid)` }),
      fig(now, 'renewals_due', 'Renewals due in the period', renewals, { source: `${APP} subscriptions (from each conversion date)` }),
      fig(now, 'cancelled', 'Memberships cancelled in the period', cancelled, { source: `${APP} subscriptions` }),
    ];
  },
};

/** The executive recap: headline figures of the other reports for the same period, each keeping its own source. */
BUILDERS.executive_recap = async (p, now) => {
  const pick = async (id: ReportId, keys: string[]) => ((await BUILDERS[id]!(p, now)).filter((f) => keys.includes(f.key)));
  const parts = await Promise.all([
    pick('enrollment_conversion', ['registrations', 'confirmed_paid', 'activated', 'revenue']),
    pick('opportunity_pipeline', ['new_leads']),
    pick('failed_outstanding_payments', ['past_due', 'invoices_unpaid']),
    pick('membership_retention', ['members', 'cancelled']),
  ]);
  return parts.flat();
};
