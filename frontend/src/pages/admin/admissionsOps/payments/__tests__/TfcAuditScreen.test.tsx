import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import TfcAuditScreen from '../TfcAuditScreen';
import { getTfcAudit, uploadTfcExport, type TfcAuditPayload } from '../../../../../services/admissionsOpsTfcApi';

jest.mock('../../../../../services/admissionsOpsTfcApi', () => ({ getTfcAudit: jest.fn(), uploadTfcExport: jest.fn() }));
const get = getTfcAudit as unknown as jest.Mock;
const upload = uploadTfcExport as unknown as jest.Mock;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const AT = '2026-11-20T15:00:00.000Z';
const NOTICE = 'Not confirmed by TFC: default, charge-off and any Colaberry exposure. No balance is described as forgiven or charged off until TFC says so in writing.';
const META = { id: 's-1', file_name: 'tfc-nov.csv', as_of: '2026-11-20', row_count: 2, uploaded_by: 'taiwo@example.test', uploaded_at: AT };
const COLUMNS = { required: 'student, contract_status', optional: 'charge_off, tfc_confirmed_on' };
const DATA: TfcAuditPayload = {
  notice: NOTICE, history: [META], columns: COLUMNS, snapshot: { ...META, source: 'TFC export (CSV upload)' },
  categories: [{ label: 'Cancelled by TFC', n: 2, share: 100 }],
  exceptions: [{ id: 'still_in_ipbc', label: 'Still in IPBC', detail: 'On a cancelled contract.', n: 1 }, { id: 'no_withdrawal_request', label: 'No request on file', detail: 'x', n: 0 }, { id: 'prior_extension', label: 'Prior extension', detail: 'y', n: 0 }],
  accounts: [
    { row: 2, account_id: null, student: 'Renee Okafor', contract_status: 'Cancelled', initiated_by: 'TFC', reason: 'Nonpayment', academic_status: 'Active in IPBC', payment_history: 'Extended Aug 15',
      charge_off: { state: 'not_confirmed', text: 'Not confirmed', file_says: '$4,200 charged off' }, exceptions: [{ id: 'still_in_ipbc', label: 'Still in IPBC' }] },
    { row: 3, account_id: null, student: 'Carlos Mendez', contract_status: 'Cancelled', initiated_by: 'TFC', reason: 'Nonpayment', academic_status: 'Suspended', payment_history: 'x',
      charge_off: { state: 'confirmed', text: '$1,800 (TFC confirmed 2026-11-20)', confirmed_on: '2026-11-20' }, exceptions: [] },
  ],
};
let host: HTMLDivElement; let root: Root;
beforeEach(() => { jest.clearAllMocks(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); get.mockResolvedValue(DATA); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { root.render(<MemoryRouter><TfcAuditScreen /></MemoryRouter>); }); await flush(); };
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
const setInput = (el: HTMLInputElement, value: string) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => { set?.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
};
const choose = async (csv: string) => {
  const input = host.querySelector('#tfc-file') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: [new File([csv], 'tfc-dec.csv', { type: 'text/csv' })], configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  setInput(host.querySelector('#tfc-as-of') as HTMLInputElement, '2026-11-28');
  await act(async () => { (host.querySelector('[data-testid="tfc-upload"] button[type="submit"]') as HTMLButtonElement).click(); });
  // Wait for the outcome itself (FileReader and the upload resolve asynchronously; a fixed delay flaked under parallel
  // jest), up to 3 seconds.
  for (let i = 0; i < 300 && !(q('tfc-upload-errors') || q('tfc-upload-ok') || q('tfc-upload-failed')); i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  }
  await flush();
};

describe('AO6.4 TFC audit screen', () => {
  it('the notice is always shown; columns stay apart; charge-off is confirmed only where TFC confirmed it', async () => {
    await mount();
    expect(q('tfc-notice')?.textContent).toBe(NOTICE);
    const heads = [...host.querySelectorAll('[data-testid="tfc-accounts"] thead th')].map((t) => t.textContent);
    expect(heads).toEqual(['Student', 'Contract status', 'Started by', 'Reason on record', 'Academic status', 'Payment history', 'Charge-off', 'Exception']);
    expect(q('tfc-row-2')?.querySelector('[data-state]')?.textContent).toBe('Not confirmedExport says: $4,200 charged off');
    expect(q('tfc-row-3')?.querySelector('[data-state="confirmed"]')?.textContent).toBe('$1,800 (TFC confirmed 2026-11-20)');
    expect(q('tfc-row-2')?.textContent).toContain('Still in IPBC');
    expect(q('tfc-exceptions')?.textContent).toContain('1 still in ipbc');
    expect(q('tfc-history')?.textContent).toContain('2026-11-20: tfc-nov.csv, 2 accounts');
  });
  it('no snapshot: the notice and the expected columns still show, with the upload', async () => {
    get.mockResolvedValue({ ...DATA, snapshot: null, categories: [], exceptions: [], accounts: [], history: [] });
    await mount();
    expect(q('tfc-notice')?.textContent).toBe(NOTICE);
    expect(q('tfc-empty')?.textContent).toContain('student, contract_status');
    expect(q('tfc-upload')).not.toBeNull();
  });
  it('a malformed file lists each row to fix and the audit is not reloaded', async () => {
    get.mockResolvedValue({ ...DATA, snapshot: null, accounts: [] });
    upload.mockResolvedValue({ ok: false, error: 'The file was not stored: fix the rows below and upload it again.', errors: [{ row: 3, column: 'contract_status', message: '"Paused" is not one of: active, cancelled, withdrawn, completed.' }, { row: null, column: null, message: 'The file has 2001 accounts; the limit is 2000.' }], total_errors: 51 });
    await mount();
    await choose('student\nA');
    expect(upload).toHaveBeenCalledWith({ file_name: 'tfc-dec.csv', as_of: '2026-11-28', csv: 'student\nA' });
    expect(q('tfc-upload-errors')?.textContent).toContain('Row 3, contract_status: "Paused" is not one of');
    expect(q('tfc-upload-errors')?.textContent).toContain('(51 problems, the first 2 listed)');
    expect(q('tfc-upload-errors')?.textContent).toContain('The file: The file has 2001 accounts');
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('the same file again says nothing was added; a stored file reloads the audit; a failed load says so', async () => {
    upload.mockResolvedValueOnce({ ok: true, created: false, snapshot: META }).mockResolvedValueOnce({ ok: true, created: true, snapshot: { ...META, row_count: 31 } });
    await mount();
    await choose('same');
    expect(q('tfc-upload-ok')?.textContent).toContain('This file is already stored');
    expect(q('tfc-upload-ok')?.textContent).toContain('Nothing was added.');
    await choose('new');
    expect(get).toHaveBeenCalledTimes(3);
    act(() => root.unmount()); root = createRoot(host);
    get.mockRejectedValue(new Error('x'));
    await mount();
    expect(q('tfc-error')).not.toBeNull();
  });
});
