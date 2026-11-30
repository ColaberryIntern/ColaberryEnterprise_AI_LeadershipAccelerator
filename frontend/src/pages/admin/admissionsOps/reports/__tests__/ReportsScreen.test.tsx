import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ReportsScreen from '../ReportsScreen';
import { buildReport, getReports, getRun, type ReportListItem, type RunDetail } from '../../../../../services/admissionsOpsReportsApi';

jest.mock('../../../../../services/admissionsOpsReportsApi', () => ({ getReports: jest.fn(), buildReport: jest.fn(), getRun: jest.fn() }));
const list = getReports as unknown as jest.Mock;
const build = buildReport as unknown as jest.Mock;
const run = getRun as unknown as jest.Mock;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const AT = '2026-11-29T18:00:00.000Z';
const REPORTS: ReportListItem[] = [
  { id: 'enrollment_conversion', title: 'Enrollment and conversion', cadences: ['daily', 'weekly'], needs: null, latest: null },
  { id: 'support_performance', title: 'Student support performance', cadences: ['weekly'], needs: { system: 'zendesk', what: 'Zendesk, where the support tickets and response times are kept' }, latest: { period_key: 'W2026-11-23', status: 'needs_system', built_at: AT, approved_by: null } },
];
const RUN = { id: 'r1', report: 'enrollment_conversion', period_key: 'W2026-11-23', period_start: '2026-11-23', period_end: '2026-11-29', status: 'built', built_by: 'ali@colaberry.com', built_at: AT, approved_by: null, approved_at: null,
  figures: [
    { key: 'registrations', label: 'Registrations', value: 40, unit: 'count' as const, kind: 'period' as const, source: 'app.colaberry', pulled_at: AT, note: null },
    { key: 'revenue', label: 'Revenue on paid enrollments', value: 6659, unit: 'usd' as const, kind: 'period' as const, source: 'app.colaberry (amount PaySimple verified)', pulled_at: AT, note: null },
    { key: 'engaged', label: 'Academically engaged (last 7 days)', value: 5, unit: 'count' as const, kind: 'now' as const, source: 'app.colaberry', pulled_at: AT, note: null },
  ] };
const DETAIL: RunDetail = { report: { id: 'enrollment_conversion', title: 'Enrollment and conversion', needs: null }, run: RUN, previous: { key: 'W2026-11-16', label: 'Week of Nov 16' },
  comparison: [
    { key: 'registrations', label: 'Registrations', unit: 'count', current: 40, previous: 30, change: 10, basis: 'both periods built from the source' },
    { key: 'revenue', label: 'Revenue', unit: 'usd', current: 6659, previous: 6659, change: 0, basis: 'both periods built from the source' },
    { key: 'engaged', label: 'Engaged', unit: 'count', current: 5, previous: null, change: null, basis: 'no stored run of the period before' },
  ] };
let host: HTMLDivElement; let root: Root;
beforeEach(() => { jest.clearAllMocks(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); list.mockResolvedValue(REPORTS); run.mockResolvedValue(DETAIL); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { root.render(<MemoryRouter><ReportsScreen /></MemoryRouter>); }); await flush(); };
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
const click = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); };

describe('AO8.1 Reports screen', () => {
  it('lists each report with its cadence; an unconnected one says what it needs', async () => {
    await mount();
    expect(q('report-enrollment_conversion')?.textContent).toContain('Daily and Weekly');
    expect(q('report-support_performance')?.textContent).toContain('Needs Zendesk, where the support tickets');
  });
  it('building shows every figure with its source, pull time and the change from the period before', async () => {
    build.mockResolvedValue({ run: RUN, created: true, frozen: false });
    await mount();
    await click([...(q('report-enrollment_conversion')?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Weekly'));
    expect(build).toHaveBeenCalledWith('enrollment_conversion', 'weekly');
    expect(q('reports-msg')?.textContent).toBe('Enrollment and conversion: built for W2026-11-23.');
    expect(q('fig-registrations')?.textContent).toContain('+10');
    expect(q('fig-revenue')?.textContent).toContain('$6,659');
    expect(q('fig-revenue')?.textContent).toContain('no change');
    expect(q('fig-revenue')?.textContent).toContain('app.colaberry (amount PaySimple verified)');
    expect(q('fig-engaged')?.textContent).toContain('as of when built');
    expect(q('fig-engaged')?.textContent).toContain('no stored run of the period before');
    for (const row of host.querySelectorAll('[data-testid^="fig-"]')) expect(row.textContent).toContain('pulled');
  });
  it('an approved period is not rebuilt and says so; a needs-system run shows no figures', async () => {
    build.mockResolvedValue({ run: { ...RUN, status: 'approved' }, created: false, frozen: true });
    await mount();
    await click([...(q('report-enrollment_conversion')?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Weekly'));
    expect(q('reports-msg')?.textContent).toContain('already approved, so it was not rebuilt');
    run.mockResolvedValue({ ...DETAIL, report: { id: 'support_performance', title: 'Student support performance', needs: REPORTS[1].needs }, run: { ...RUN, status: 'needs_system', figures: [] }, comparison: [] });
    await click(q('report-support_performance')?.querySelector('.btn-link'));
    expect(q('run-needs')?.textContent).toContain('Not built: needs Zendesk');
    expect(q('run-figures')).toBeNull();
  });
  it('a failed build and a failed load each say so', async () => {
    build.mockRejectedValue(new Error('x'));
    await mount();
    await click([...(q('report-enrollment_conversion')?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Daily'));
    expect(q('reports-msg')?.textContent).toBe('Enrollment and conversion was not built. Try again.');
    act(() => root.unmount()); root = createRoot(host);
    list.mockRejectedValue(new Error('x'));
    await mount();
    expect(q('reports-error')).not.toBeNull();
  });
});
