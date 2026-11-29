import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import StudentsScreen from '../StudentsScreen';
import OpsSearchBox from '../../OpsSearchBox';
import { applyFilters } from '../studentsFilter';
import {
  deleteView, getReviewQueue, getStudents, listViews, saveView, searchStudents,
  type StatusCell, type StudentRow, type StudentsPayload,
} from '../../../../../services/admissionsOpsStudentsApi';

jest.mock('../../../../../services/admissionsOpsStudentsApi', () => ({
  getStudents: jest.fn(), searchStudents: jest.fn(), listViews: jest.fn(), saveView: jest.fn(), deleteView: jest.fn(), getReviewQueue: jest.fn(),
}));
const m = { getStudents, searchStudents, listViews, saveView, deleteView, getReviewQueue } as unknown as Record<string, jest.Mock>;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const AT = '2026-11-30T15:00:00.000Z';
const cell = (value: string, source: StatusCell['source']): StatusCell => ({ value, detail: null, source, as_of: source ? AT : null });
const row = (ref: string, name: string, over: Partial<StudentRow>): StudentRow => ({
  ref, name, program: 'IPBC', cohort: 'IPBC', payment_plan: 'TFC', priority: 'normal',
  academic: cell('Active', 'app_colaberry'), contract: cell('Active', 'tfc'), financial: cell('Current', 'paysimple'), placement: cell('Not applicable', null),
  last_contact: null, needs_attention: null, ...over,
});
// The acceptance case: a cancelled contract beside an active academic status.
const RENEE = row('sample-renee', 'Renee Okafor', { contract: cell('Cancelled', 'tfc'), academic: cell('Active in IPBC', 'app_colaberry'), needs_attention: 'Contract and academics disagree', priority: 'high' });
const AMARA = row('sample-amara', 'Amara Diallo', { program: 'Data Analytics', cohort: 'Spring', payment_plan: 'Paid in full', academic: cell('Completed', 'app_colaberry'), contract: cell('Completed', 'tfc') });
const PAYLOAD: StudentsPayload = { sample: true, generated_at: AT, rows: [AMARA, RENEE] };

let host: HTMLDivElement; let root: Root; let where = '';
function Where(): null { const l = useLocation(); where = `${l.pathname}${l.search}`; return null; }
beforeEach(() => {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  m.getStudents.mockResolvedValue(PAYLOAD);
  m.listViews.mockResolvedValue([]);
  m.getReviewQueue.mockResolvedValue([{ id: 'r1', enterprise_ref: 'e1', system: 'app_colaberry', system_id: 'dup-1', reason: 'same name, different email: possible duplicate', created_at: AT }]);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
const mount = async (url = '/admin/admissions-ops/students') => {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[url]}><Where /><Routes><Route path="/admin/admissions-ops/students" element={<StudentsScreen />} /></Routes></MemoryRouter>);
  });
  for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); });
};
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
const change = async (id: string, value: string) => {
  await act(async () => {
    const el = q(id) as HTMLSelectElement;
    const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
    set.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
};

describe('AO4.1 Students', () => {
  it('statuses stay separate: a cancelled contract and an active academic status both render as given, each with its source', async () => {
    await mount();
    expect(q('student-sample-renee-contract')?.textContent).toMatch(/^Cancelled/);
    expect(q('student-sample-renee-academic')?.textContent).toMatch(/^Active in IPBC/);
    expect(q('student-sample-renee-contract-source')?.textContent).toMatch(/^TFC, /);
    expect(q('student-sample-renee-academic-source')?.textContent).toMatch(/^app\.colaberry, /);
    expect(q('student-sample-renee-placement-source')?.textContent).toBe('No system records this');
  });

  it('says it is a sample, shows the ones with something open first, and counts what is shown', async () => {
    await mount();
    expect(q('students-sample')?.textContent).toMatch(/Sample list/);
    const order = [...host.querySelectorAll('[data-testid^="student-row-"]')].map((r) => r.getAttribute('data-testid'));
    expect(order).toEqual(['student-row-sample-renee', 'student-row-sample-amara']);
    expect(q('students-count')?.textContent).toMatch(/^2 of 2 students/);
  });

  it('filters compare each row\'s own value only', async () => {
    await mount();
    await change('filter-contract', 'Completed');
    expect(q('student-row-sample-renee')).toBeNull();
    expect(q('student-row-sample-amara')).not.toBeNull();
    expect(applyFilters(PAYLOAD.rows, { attention_only: true }).map((r) => r.name)).toEqual(['Renee Okafor']);
  });

  it('shows the possible-duplicates queue', async () => {
    await mount();
    expect(q('students-duplicates-count')?.textContent).toBe('1');
    expect(q('students-duplicates')?.textContent).toMatch(/A name alone never merges two people/);
  });

  it('saves the current filters as a named view, and a failed save says so', async () => {
    m.saveView.mockResolvedValue({ id: 'v1', name: 'Completed', filters: { contract: 'Completed' }, updated_at: AT });
    await mount();
    await change('filter-contract', 'Completed');
    await act(async () => {
      const input = q('view-name') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Completed');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { (q('view-save') as HTMLButtonElement).click(); });
    expect(m.saveView).toHaveBeenCalledWith('Completed', { contract: 'Completed' });
    expect(q('view-apply-Completed')).not.toBeNull();
    m.saveView.mockRejectedValue(new Error('500'));
    await act(async () => {
      const input = q('view-name') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Again');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { (q('view-save') as HTMLButtonElement).click(); });
    await act(async () => { await Promise.resolve(); });
    expect(q('views-error')?.textContent).toBe('"Again" was not saved.');
  });

  it('a ?q= search is read live and says what was not connected or did not answer', async () => {
    m.searchStudents.mockResolvedValue({ query: 'renee', by: 'name', hits: [{ system: 'app_colaberry', system_id: 'e1', display_name: 'Renee Okafor', email: null, phone: null, enterprise_ref: 'e1' }, { system: 'ghl', system_id: 'g1', display_name: 'Renee Okafor', email: null, phone: null, enterprise_ref: null }], not_connected: ['tfc'], skipped: [{ system: 'paysimple', error_class: 'TimeoutError' }] });
    await mount('/admin/admissions-ops/students?q=renee');
    expect(m.searchStudents).toHaveBeenCalledWith('renee', 'auto');
    expect(q('search-hit-app_colaberry')?.querySelector('a')?.getAttribute('href')).toBe('/admin/admissions-ops/students/e1');
    expect(q('search-hit-ghl')?.querySelector('a')).toBeNull();
    expect(q('search-hit-ghl')?.textContent).toMatch(/not linked to a student yet/);
    expect(q('search-not-connected')?.textContent).toMatch(/TFC/);
    expect(q('search-skipped')?.textContent).toMatch(/PaySimple \(TimeoutError\)/);
  });

  it('a chosen key in the URL is passed on (a GHL contact id has no shape of its own); an unknown one falls back to Any', async () => {
    m.searchStudents.mockResolvedValue({ query: 'abc123XYZ', by: 'ghl_contact', hits: [], not_connected: [], skipped: [] });
    await mount('/admin/admissions-ops/students?q=abc123XYZ&by=ghl_contact');
    expect(m.searchStudents).toHaveBeenCalledWith('abc123XYZ', 'ghl_contact');
    act(() => root.unmount());
    root = createRoot(host);
    m.searchStudents.mockClear();
    await mount('/admin/admissions-ops/students?q=renee&by=sql');
    expect(m.searchStudents).toHaveBeenCalledWith('renee', 'auto');
  });

  it('a failed search shows no partial list', async () => {
    m.searchStudents.mockRejectedValue(new Error('500'));
    await mount('/admin/admissions-ops/students?q=renee');
    expect(q('search-error')).not.toBeNull();
    expect(q('search-results')).toBeNull();
  });
});

describe('AO4.1 header search box', () => {
  it('opens Students with the query, encoded; an empty box does nothing', async () => {
    await act(async () => { root.render(<MemoryRouter initialEntries={['/admin/admissions-ops']}><Where /><OpsSearchBox /></MemoryRouter>); });
    const submit = async () => { await act(async () => { (q('ops-search-submit') as HTMLButtonElement).click(); }); };
    await submit();
    expect(where).toBe('/admin/admissions-ops');
    await act(async () => {
      const input = q('ops-search-input') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, " o'brien & co ");
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await submit();
    expect(where).toBe(`/admin/admissions-ops/students?${new URLSearchParams({ q: "o'brien & co" }).toString()}`);
    await act(async () => {
      const sel = q('ops-search-by') as HTMLSelectElement;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, 'ghl_contact');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const input = q('ops-search-input') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'abc123XYZ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await submit();
    expect(where).toBe('/admin/admissions-ops/students?q=abc123XYZ&by=ghl_contact');
  });
});
