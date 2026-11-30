import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ComplianceScreen from '../ComplianceScreen';
import { getCompliance, getDocuments, getLetter, getStaff, logRequest, recordDocument, saveStaff, type CompliancePayload } from '../../../../../services/admissionsOpsComplianceApi';

jest.mock('../../../../../services/admissionsOpsComplianceApi', () => ({ getCompliance: jest.fn(), getDocuments: jest.fn(), getLetter: jest.fn(), logRequest: jest.fn(), getStaff: jest.fn(), saveStaff: jest.fn(), recordDocument: jest.fn() }));
const get = getCompliance as unknown as jest.Mock;
const docs = getDocuments as unknown as jest.Mock;
const letter = getLetter as unknown as jest.Mock;
const log = logRequest as unknown as jest.Mock;
const staff = getStaff as unknown as jest.Mock;
const saveS = saveStaff as unknown as jest.Mock;
const record = recordDocument as unknown as jest.Mock;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const E1 = '8b2f7a8e-1c2d-4e5f-9a0b-1c2d3e4f5a6b';
const DATA: CompliancePayload = {
  generated_at: '2026-11-29T18:00:00.000Z', today: '2026-11-29',
  tiles: { requests_open: 2, overdue: 1, due_within_4_days: 1, deadlines_next_14_days: ['2026-12-01', '2026-12-04'], documents_missing: 3, documents_students: 2, invoices_unpaid: 1, oldest_unpaid_days: 56 },
  requests: [
    { id: 'r1', agency: 'Workforce Solutions', subject: 'Kevin Zhou', student: { enrollment_id: E1, name: 'Kevin Zhou', link: `/admin/admissions-ops/students/${E1}` }, asked: 'Attendance dates', received_on: '2026-11-25', due_on: '2026-12-01', days_left: 2, due: 'Due in 2 days', status: 'open' },
    { id: 'r2', agency: 'TWC', subject: 'Maya Johnson', student: null, asked: 'Enrollment verification', received_on: '2026-11-20', due_on: '2026-11-27', days_left: -2, due: '2 days overdue', status: 'waiting_on_student' },
  ],
  invoices: { source: 'app.colaberry enrollments paid by invoice', rows: [{ enrollment_id: 'e9', name: 'Elijah Ford', billed_to: 'Workforce Solutions', invoiced_on: '2026-10-02', link: '/admin/admissions-ops/students/e9', age_days: 58, payment_found: false, step: 'Escalate' }] },
  not_read: [{ what: 'Agency email', needs: 'A connected company mailbox' }], documents_rule: 'Sensitive documents open only for named compliance staff.',
};
let host: HTMLDivElement; let root: Root;
beforeEach(() => { jest.clearAllMocks(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); get.mockResolvedValue(DATA);
  docs.mockResolvedValue({ ok: true, data: { documents: [{ id: 'd1', enrollment_id: E1, name: 'Kevin Zhou', link: '/x', kind: 'attendance_signoff', period: '2026-10', state: 'missing', note: 'Instructor signature', updated_by: 't', updated_at: '2026-11-20T00:00:00.000Z' }] } });
  staff.mockResolvedValue({ ok: true, data: { emails: ['taiwo@colaberry.com'], may_edit: false } }); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { root.render(<MemoryRouter><ComplianceScreen /></MemoryRouter>); }); await flush(); };
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
const clickText = async (text: string) => { await act(async () => { ([...host.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement).click(); }); await flush(); };

describe('AO7.3 Compliance screen', () => {
  it('requests show their Central deadline, overdue marked; invoices show age and payment found; what is not read is named', async () => {
    await mount();
    expect(q('request-r2')?.textContent).toContain('2 days overdue');
    expect(q('request-r2')?.querySelector('.text-danger')).not.toBeNull();
    expect(q('request-r1')?.textContent).toContain('Due in 2 days');
    expect(q('invoices-list')?.textContent).toContain('58 days, no payment found: escalate');
    expect(q('compliance-tiles')?.textContent).toContain('2026-12-01, 2026-12-04');
    expect(q('compliance-not-read')?.textContent).toContain('Agency email');
  });
  it('named staff see the documents; anyone else sees the rule and the reason, not an error', async () => {
    await mount();
    expect(q('docs-list')?.textContent).toContain('Attendance sign-off, 2026-10: Kevin Zhou (missing; Instructor signature)');
    act(() => root.unmount()); root = createRoot(host);
    docs.mockResolvedValue({ ok: false, status: 403, error: 'Compliance documents open only for named compliance staff.' });
    await mount();
    expect(q('docs-locked')?.textContent).toContain('open only for named compliance staff');
    expect(q('docs-list')).toBeNull();
  });
  it('a letter missing a record is refused with the fields named; a built one says every field came from records', async () => {
    letter.mockResolvedValueOnce({ ok: false, status: 422, error: 'The letter was not built: no record for attended, sessions. Nothing is blanked or typed in.', missing: ['attended', 'sessions'] })
      .mockResolvedValueOnce({ ok: true, data: { ok: true, text: 'Kevin attended 9 of 11 sessions.', fields: ['attended'], template: { doc_key: 'verification-letter', version: 3 } } });
    await mount();
    await clickText('Build the letter from records');
    expect(letter).toHaveBeenCalledWith(E1);
    expect(q('letter-refused')?.textContent).toBe('The letter was not built: no record for attended, sessions. Nothing is blanked or typed in.');
    expect(q('letter-text')).toBeNull();
    await clickText('Build the letter from records');
    expect(q('letter-text')?.textContent).toContain('Kevin attended 9 of 11 sessions.');
    expect(q('letter-text')?.textContent).toContain('template verification-letter version 3. Nothing was typed.');
  });
  it('logging a request: the same one twice says nothing was added; a failed load says so', async () => {
    log.mockResolvedValue({ id: 'r1', created: false });
    await mount();
    const set = (id: string, v: string) => { const el = host.querySelector(`#${id}`) as HTMLInputElement; act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }); };
    set('req-agency', 'TWC'); set('req-subject_label', 'Maya'); set('req-asked', 'Verification'); set('req-received_on', '2026-11-20'); set('req-due_on', '2026-12-04');
    await clickText('Log the request');
    expect(log).toHaveBeenCalledWith({ agency: 'TWC', subject_label: 'Maya', asked: 'Verification', received_on: '2026-11-20', due_on: '2026-12-04', enrollment_id: null });
    expect(q('request-msg')?.textContent).toBe('This request is already logged. Nothing was added.');
    act(() => root.unmount()); root = createRoot(host);
    get.mockRejectedValue(new Error('x'));
    await mount();
    expect(q('compliance-error')).not.toBeNull();
  });
  it('named staff record a document state; an editor edits the list; anyone else sees neither', async () => {
    record.mockResolvedValue({ id: 'd2', created: true });
    await mount();
    expect(q('staff-list')?.textContent).toBe('taiwo@colaberry.com');
    const set = (id: string, v: string) => { const el = host.querySelector(`#${id}`) as HTMLInputElement; act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }); };
    set('doc-student', E1); set('doc-period', '2026-10');
    await clickText('Record');
    expect(record).toHaveBeenCalledWith({ enrollment_id: E1, kind: 'signed_enrollment_form', period: '2026-10', state: 'missing', note: null });
    expect(q('doc-msg')?.textContent).toBe('Recorded.');
    expect(docs).toHaveBeenCalledTimes(2);
    act(() => root.unmount()); root = createRoot(host);
    staff.mockResolvedValue({ ok: true, data: { emails: ['taiwo@colaberry.com'], may_edit: true } });
    saveS.mockResolvedValue({ emails: ['a@colaberry.com', 'taiwo@colaberry.com'] });
    await mount();
    const ta = host.querySelector('#staff-emails') as HTMLTextAreaElement;
    expect(ta.value).toBe('taiwo@colaberry.com');
    act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(ta, 'taiwo@colaberry.com\na@colaberry.com'); ta.dispatchEvent(new Event('input', { bubbles: true })); });
    await clickText('Save the list');
    expect(saveS).toHaveBeenCalledWith(['taiwo@colaberry.com', 'a@colaberry.com']);
    expect(q('staff-msg')?.textContent).toBe('Saved: 2 named.');
    act(() => root.unmount()); root = createRoot(host);
    staff.mockResolvedValue({ ok: false, status: 403, error: 'x' }); docs.mockResolvedValue({ ok: false, status: 403, error: 'Compliance documents open only for named compliance staff.' });
    await mount();
    expect(q('staff-locked')).not.toBeNull();
    expect(q('doc-form')).toBeNull();
  });
});
