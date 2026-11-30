// AO8.1 reports: periods in Central days, a builder per connected report on fixtures, every figure with a source, one
// run per report and period (a rebuild refreshes it; an approved run is frozen), the missing-source reports, and the
// comparison with the period before.
const runs: Array<Record<string, unknown>> = [];
const mockQ = { stages: jest.fn(), revenue: jest.fn(), funnel: jest.fn(), cohorts: jest.fn(), members: jest.fn(), failures: jest.fn(), plans: jest.fn(), invoices: jest.fn(),
  snapshot: jest.fn(), leads: jest.fn(), conversions: jest.fn(), cancellations: jest.fn(), withdrawals: jest.fn() };
jest.mock('../../admissions/admissionsQueries', () => ({ readPipelineStages: () => mockQ.stages(), readPaidRevenue: (...a: unknown[]) => mockQ.revenue(...a) }));
jest.mock('../../today/funnel', () => ({ readFunnel: (...a: unknown[]) => mockQ.funnel(...a) }));
jest.mock('../../academics/academicsQueries', () => ({ readCohorts: (...a: unknown[]) => mockQ.cohorts(...a), readMembers: () => mockQ.members() }));
jest.mock('../../payments/paymentsQueries', () => ({ readFailures: () => mockQ.failures(), readPlanMix: () => mockQ.plans() }));
jest.mock('../../compliance/complianceQueries', () => ({ readInvoices: () => mockQ.invoices() }));
jest.mock('../../tfc/tfcStore', () => ({ latestSnapshot: () => mockQ.snapshot() }));
jest.mock('../reportQueries', () => ({ readLeadsInPeriod: (...a: unknown[]) => mockQ.leads(...a), readConversions: (...a: unknown[]) => mockQ.conversions(...a),
  readCancellations: (...a: unknown[]) => mockQ.cancellations(...a), readWithdrawalsNow: () => mockQ.withdrawals() }));
jest.mock('../../../../models/AdmissionsOpsReportRun', () => ({ __esModule: true, default: {
  findOrCreate: jest.fn(async ({ where, defaults }: { where: { run_key: string }; defaults: Record<string, unknown> }) => {
    const hit = runs.find((r) => r.run_key === where.run_key); if (hit) return [hit, false];
    const row: Record<string, unknown> = { id: `run-${runs.length + 1}`, built_at: new Date('2026-11-29T18:00:00Z'), approved_by: null, approved_at: null, ...defaults };
    row.update = async (v: Record<string, unknown>) => Object.assign(row, v);
    runs.push(row); return [row, true];
  }),
  findOne: jest.fn(async ({ where }: { where: { run_key: string } }) => runs.find((r) => r.run_key === where.run_key) ?? null),
  update: jest.fn(async (v: Record<string, unknown>, { where }: { where: { run_key: string; status: string[] } }) => {
    const r = runs.find((x) => x.run_key === where.run_key && where.status.includes(x.status as string)); if (!r) return [0]; Object.assign(r, v); return [1];
  }),
  findAll: jest.fn(async () => [...runs].sort((a, b) => String(b.period_start).localeCompare(String(a.period_start)))),
} }));

import { UniqueConstraintError } from 'sequelize';
import AdmissionsOpsReportRun from '../../../../models/AdmissionsOpsReportRun';
import { periodFromKey, periodOf, previous } from '../reportPeriods';
import { BUILDERS } from '../reportBuilders';
import { REPORTS } from '../reportCatalog';
import { buildRun, compareFigures, listReports, runWithComparison } from '../reportsOverview';

const NOW = new Date('2026-11-29T18:00:00Z');
beforeEach(() => {
  runs.length = 0; jest.clearAllMocks();
  mockQ.stages.mockResolvedValue([{ stage: 'new_lead', n: 17000 }, { stage: 'contacted', n: 8800 }]);
  mockQ.revenue.mockResolvedValue({ total: 6659, enrollments: 19 });
  mockQ.funnel.mockImplementation(async (start: string) => (start === '2026-11-23' ? { registrations: 40, confirmed_paid: 10, activated: 9, engaged: 5 } : { registrations: 30, confirmed_paid: 6, activated: 6, engaged: 4 }));
  mockQ.cohorts.mockResolvedValue([{ id: 'c1', name: 'December AI cohort', students: 31, attendance: null }]);
  mockQ.members.mockResolvedValue([{ enrollment_id: 'e1', plan: 'monthly', converted_at: '2026-10-25T15:00:00Z' }, { enrollment_id: 'e2', plan: 'annual', converted_at: '2025-11-10T15:00:00Z' }]);
  mockQ.failures.mockResolvedValue([{ enrollment_id: 'e5' }, { enrollment_id: 'e6' }]);
  mockQ.plans.mockResolvedValue([{ plan: 'monthly', n: 27 }, { plan: 'annual', n: 8 }]);
  mockQ.invoices.mockResolvedValue([{ payment_status: 'paid' }, { payment_status: 'pending_invoice' }]);
  mockQ.snapshot.mockResolvedValue(null);
  mockQ.leads.mockResolvedValue({ created: 120, moved: 14 });
  mockQ.conversions.mockResolvedValue({ annual: 1, monthly: 3 });
  mockQ.cancellations.mockResolvedValue(2);
  mockQ.withdrawals.mockResolvedValue({ withdrawn: 12, suspended: 3 });
});

describe('AO8.1 periods are Central calendar days', () => {
  it('weekly runs Monday to Sunday; monthly is the calendar month; daily is the day', () => {
    expect(periodOf('weekly', '2026-11-29')).toEqual({ cadence: 'weekly', key: 'W2026-11-23', start: '2026-11-23', end: '2026-11-29', label: 'Week of Nov 23' });
    expect(periodOf('weekly', '2026-11-23').key).toBe('W2026-11-23');
    expect(periodOf('monthly', '2026-02-14')).toMatchObject({ key: 'M2026-02', start: '2026-02-01', end: '2026-02-28', label: 'February 2026' });
    expect(periodOf('monthly', '2028-02-03').end).toBe('2028-02-29');
    expect(periodOf('daily', '2026-11-29')).toMatchObject({ key: 'D2026-11-29', start: '2026-11-29', end: '2026-11-29' });
  });
  it('the period before crosses months, years and the DST change without losing a day', () => {
    expect(previous(periodOf('weekly', '2026-11-04')).key).toBe('W2026-10-26'); // the week that holds the Nov 1 fall-back
    expect(previous(periodOf('monthly', '2027-01-15')).key).toBe('M2026-12');
    expect(previous(periodOf('daily', '2027-03-15')).key).toBe('D2027-03-14');
    expect(previous(periodOf('weekly', '2027-01-01'))).toMatchObject({ key: 'W2026-12-21', end: '2026-12-27' });
  });
  it('a key parses back; a malformed key, an unreal date or a week key that is not a Monday is null', () => {
    expect(periodFromKey('W2026-11-23')?.end).toBe('2026-11-29');
    for (const k of ['W2026-11-24', 'D2026-02-30', 'M2026-13', 'X2026-11-23', 'W2026-11-23; DROP']) expect(periodFromKey(k)).toBeNull();
  });
});

describe('AO8.1 builders on fixtures: every figure has a source and a pull time', () => {
  const week = periodOf('weekly', '2026-11-29');
  it('each connected report builds; each figure names a source; the not-connected ones have no builder', async () => {
    for (const r of REPORTS) {
      if (r.needs) { expect({ id: r.id, builder: Boolean(BUILDERS[r.id]) }).toEqual({ id: r.id, builder: false }); continue; }
      const figs = await BUILDERS[r.id]!(week, NOW);
      expect({ id: r.id, n: figs.length > 0 }).toEqual({ id: r.id, n: true });
      for (const f of figs) expect({ id: r.id, key: f.key, source: f.source.length > 0, pulled: f.pulled_at }).toEqual({ id: r.id, key: f.key, source: true, pulled: NOW.toISOString() });
    }
  });
  it('enrollment and conversion: the four counts, the paid rate and revenue for the period', async () => {
    const f = await BUILDERS.enrollment_conversion!(week, NOW);
    expect(mockQ.funnel).toHaveBeenCalledWith('2026-11-23', '2026-11-29', NOW);
    expect(Object.fromEntries(f.map((x) => [x.key, x.value]))).toEqual({ registrations: 40, confirmed_paid: 10, activated: 9, engaged: 5, paid_rate: 25, revenue: 6659 });
    expect(f.find((x) => x.key === 'engaged')?.kind).toBe('now');
  });
  it('the pipeline names GHL as not read instead of a number', async () => {
    const f = await BUILDERS.opportunity_pipeline!(week, NOW);
    expect(f.find((x) => x.key === 'ghl_opportunities')).toMatchObject({ value: null, source: 'ghl', note: expect.stringContaining('not read') });
  });
  it('withdrawals are labeled as of now (no status-change date exists); TFC with no upload says so', async () => {
    expect((await BUILDERS.withdrawals_suspensions!(week, NOW))[0]).toMatchObject({ value: 12, kind: 'now', note: expect.stringContaining('no status-change date') });
    expect((await BUILDERS.tfc_reconciliation!(week, NOW))[0]).toMatchObject({ value: null, source: 'tfc', note: 'no TFC export uploaded yet' });
  });
  it('membership: renewals due counted from each member own conversion date, in Central days', async () => {
    const f = await BUILDERS.membership_retention!(periodOf('monthly', '2026-11-29'), NOW);
    expect(Object.fromEntries(f.map((x) => [x.key, x.value]))).toEqual({ members: 2, renewals_due: 2, cancelled: 2 });
    const dec = await BUILDERS.membership_retention!(periodOf('monthly', '2026-12-05'), NOW);
    expect(dec.find((x) => x.key === 'renewals_due')?.value).toBe(1); // only the monthly member renews in December
  });
  it('the executive recap is the headline figures of the others, each keeping its source', async () => {
    const f = await BUILDERS.executive_recap!(week, NOW);
    expect(f.map((x) => x.key)).toEqual(['registrations', 'confirmed_paid', 'activated', 'revenue', 'new_leads', 'past_due', 'invoices_unpaid', 'members', 'cancelled']);
  });
});

describe('AO8.1 one run per report and period', () => {
  it('building twice keeps one run and refreshes it; an approved run is never rebuilt over', async () => {
    const a = await buildRun('enrollment_conversion', 'weekly', null, 'taiwo@colaberry.com', NOW);
    mockQ.funnel.mockResolvedValue({ registrations: 41, confirmed_paid: 10, activated: 9, engaged: 5 });
    const b = await buildRun('enrollment_conversion', 'weekly', 'W2026-11-23', 'taiwo@colaberry.com', NOW);
    expect([a.ok && a.created, b.ok && b.created, runs.length]).toEqual([true, false, 1]);
    expect(b.ok && b.run.figures.find((f) => f.key === 'registrations')?.value).toBe(41);
    runs[0].status = 'approved';
    mockQ.funnel.mockResolvedValue({ registrations: 99, confirmed_paid: 10, activated: 9, engaged: 5 });
    const c = await buildRun('enrollment_conversion', 'weekly', 'W2026-11-23', 't', NOW);
    expect(c).toMatchObject({ ok: true, frozen: true });
    expect(c.ok && c.run.figures.find((f) => f.key === 'registrations')?.value).toBe(41);
  });
  it('two first builds at the same moment: the loser on the unique index re-reads the winner and refreshes it, one run', async () => {
    await buildRun('enrollment_conversion', 'weekly', null, 'a', NOW);
    (AdmissionsOpsReportRun.findOrCreate as jest.Mock).mockImplementationOnce(async () => { throw new UniqueConstraintError({}); });
    const b = await buildRun('enrollment_conversion', 'weekly', null, 'b', NOW);
    expect(b).toMatchObject({ ok: true, created: false, frozen: false, run: { built_by: 'b' } });
    expect(runs).toHaveLength(1);
  });
  it('an approval that lands between the read and the rebuild write is not overwritten', async () => {
    await buildRun('enrollment_conversion', 'weekly', null, 'a', NOW);
    (AdmissionsOpsReportRun.findOrCreate as jest.Mock).mockImplementationOnce(async ({ where }: { where: { run_key: string } }) => {
      const r = runs.find((x) => x.run_key === where.run_key)!; const stale = { ...r }; r.status = 'approved'; return [stale, false];
    });
    mockQ.funnel.mockResolvedValue({ registrations: 77, confirmed_paid: 1, activated: 1, engaged: 1 });
    const c = await buildRun('enrollment_conversion', 'weekly', null, 'b', NOW);
    expect(c).toMatchObject({ ok: true, frozen: true, run: { status: 'approved' } });
    expect(c.ok && c.run.figures.find((f) => f.key === 'registrations')?.value).toBe(40);
  });
  it('a report that needs an unconnected system stores a needs_system run with no figures, and says what it needs', async () => {
    const r = await buildRun('support_performance', 'weekly', null, 't', NOW);
    expect(r).toMatchObject({ ok: true, run: { status: 'needs_system', figures: [] } });
    expect((await listReports()).find((x) => x.id === 'support_performance')).toMatchObject({ needs: { system: 'zendesk' }, latest: { status: 'needs_system' } });
  });
  it('an unknown report, a cadence it does not run at, or a mismatched period is refused before anything is built', async () => {
    expect(await buildRun('nope', 'weekly', null, 't', NOW)).toEqual({ ok: false, reason: 'unknown_report' });
    expect(await buildRun('membership_retention', 'daily', null, 't', NOW)).toEqual({ ok: false, reason: 'cadence_not_offered' });
    expect(await buildRun('enrollment_conversion', 'weekly', 'D2026-11-29', 't', NOW)).toEqual({ ok: false, reason: 'bad_period' });
    expect(runs).toHaveLength(0);
  });
});

describe('AO8.1 comparing periods', () => {
  it('period figures compare with the period before built from the source; now figures with the stored earlier run, or say there is none', async () => {
    await buildRun('enrollment_conversion', 'weekly', null, 't', NOW);
    const r = await runWithComparison('enrollment_conversion', 'W2026-11-23', NOW);
    expect(r?.previous.key).toBe('W2026-11-16');
    expect(r?.comparison.find((c) => c.key === 'registrations')).toEqual({ key: 'registrations', label: 'Registrations', unit: 'count', current: 40, previous: 30, change: 10, basis: 'both periods built from the source' });
    expect(r?.comparison.find((c) => c.key === 'engaged')).toMatchObject({ previous: null, change: null, basis: 'no stored run of the period before' });
  });
  it('compareFigures uses a stored earlier run for a now figure', () => {
    const f = (key: string, value: number, kind: 'period' | 'now') => ({ key, label: key, value, unit: 'count' as const, kind, source: 's', pulled_at: NOW.toISOString(), note: null });
    expect(compareFigures([f('members', 35, 'now')], [], [f('members', 33, 'now')])[0]).toMatchObject({ previous: 33, change: 2, basis: 'the stored run of the period before' });
  });
  it('no run yet for that period is null (404 at the route)', async () => {
    expect(await runWithComparison('enrollment_conversion', 'W2026-11-16', NOW)).toBeNull();
  });
});
