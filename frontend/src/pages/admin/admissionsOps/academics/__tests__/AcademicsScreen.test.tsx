import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AcademicsScreen from '../AcademicsScreen';
import { getAcademics, type AcademicsPayload } from '../../../../../services/admissionsOpsAcademicsApi';

jest.mock('../../../../../services/admissionsOpsAcademicsApi', () => ({ getAcademics: jest.fn() }));
const get = getAcademics as unknown as jest.Mock;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const AT = '2026-12-02T16:00:00.000Z';
const DATA: AcademicsPayload = {
  generated_at: AT, source: 'app_colaberry', pulled_at: AT,
  cohorts: [
    { id: 'c1', name: 'December 2026', program: 'AI Systems Architect', start_date: '2026-12-01', first_session: '2026-11-25', last_session: '2027-02-20', students: 31, sessions_held: true, average_completion: 38, attendance: 80, not_started: 1, at_risk: 2 },
    { id: 'c3', name: 'January 2027', program: null, start_date: '2027-01-05', first_session: '2027-01-05', last_session: '2027-03-30', students: 0, sessions_held: false, average_completion: null, attendance: null, not_started: null, at_risk: 0 },
  ],
  nudges: [{ enrollment_id: 'e2', name: 'Dana', cohort: 'December 2026', changed: 'Recurring payment is past due', step: 'Resolve the payment first, then re-engage', last_activity: null, link: '/admin/admissions-ops/students/e2' }],
  status_mix: [{ status: 'active', n: 120, share: 82.2 }, { status: 'withdrawn', n: 26, share: 17.8 }],
  membership: { members: 35, anniversaries_this_month: 7, next_30_days: [{ enrollment_id: 'm1', name: 'A', plan: 'monthly', converted_on: '2026-10-14', anniversary: '2026-12-14' }], note: 'From each conversion date, not the cohort date.' },
  completion: { finished_all_cards: 5, certificates_issued: null },
  not_read: [{ what: 'Certificates issued', why: 'Not recorded' }],
};
let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); get.mockResolvedValue(DATA); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const mount = async () => { await act(async () => { root.render(<MemoryRouter><AcademicsScreen /></MemoryRouter>); }); for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); }); };
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);

describe('AO6.2 Academics screen', () => {
  it('cohorts show completion and attendance; a class that has not met says so instead of 0%', async () => {
    await mount();
    expect(q('cohort-c1')?.textContent).toContain('38%');
    expect(q('cohort-c1')?.textContent).toContain('80%');
    expect(q('cohort-c3')?.textContent).toContain('Not met yet');
    expect(q('cohort-c3')?.textContent).toContain('No students');
    expect(q('cohort-c3')?.textContent).not.toContain('0%');
    expect(q('academics-source')?.textContent).toMatch(/^From app\.colaberry, pulled /);
  });
  it('a nudge shows what changed and one suggested step; anniversaries say they count from the conversion date', async () => {
    await mount();
    expect(q('academics-nudges')?.textContent).toContain('Suggested: Resolve the payment first, then re-engage.');
    expect(q('academics-anniversaries')?.textContent).toBe('35 paying members. 7 billing anniversaries this month.');
    expect(q('academics-next-anniversaries')?.textContent).toContain('2026-12-14: A (monthly, converted 2026-10-14)');
    expect(q('academics-not-read')?.textContent).toContain('Certificates issued.');
  });
  it('no cohorts and no nudges say so; a failed load says so', async () => {
    get.mockResolvedValue({ ...DATA, cohorts: [], nudges: [] });
    await mount();
    expect(q('cohorts-none')).not.toBeNull();
    expect(q('nudges-none')).not.toBeNull();
    act(() => root.unmount()); root = createRoot(host);
    get.mockRejectedValue(new Error('x'));
    await mount();
    expect(q('academics-error')).not.toBeNull();
  });
});
