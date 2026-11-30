// AO6.4 the TFC audit: a malformed file is rejected with row numbers and stores nothing; the same file twice keeps one
// snapshot; exceptions are computed; charge-off is never confirmed without TFC's confirmation date; the notice is always there.
const snaps: Array<Record<string, unknown>> = [];
jest.mock('../../../../models/AdmissionsOpsTfcSnapshot', () => ({
  __esModule: true,
  default: {
    findOrCreate: jest.fn(async ({ where, defaults }: { where: { content_hash: string }; defaults: Record<string, unknown> }) => {
      const hit = snaps.find((s) => s.content_hash === where.content_hash);
      if (hit) return [hit, false];
      const row = { id: `s-${snaps.length + 1}`, created_at: new Date(`2026-12-0${snaps.length + 1}T12:00:00Z`), ...defaults };
      snaps.push(row);
      return [row, true];
    }),
    findOne: jest.fn(async () => [...snaps].sort((a, b) => String(b.as_of).localeCompare(String(a.as_of)))[0] ?? null),
    findAll: jest.fn(async () => [...snaps].sort((a, b) => String(b.as_of).localeCompare(String(a.as_of)))),
  },
}));

import { MAX_ROWS, normalize, parseTfcCsv, type TfcAccount } from '../tfcCsv';
import { TFC_NOTICE, assembleAudit, chargeOffOf, exceptionsOf } from '../tfcAudit';
import { CorruptSnapshot, latestSnapshot, snapshotHistory, uploadSnapshot } from '../tfcStore';

const HEADER = 'Student,Contract Status,Initiated By,Reason,Academic Status,Payment History,Withdrawal Request,Previously Extended,Charge Off,TFC Confirmed On';
const ROWS = [
  'Renee Okafor,Cancelled,TFC,Nonpayment,Active in IPBC,"Extended Aug 15, then 2 missed",no,yes,,',
  'Tobias Grant,Withdrawn,Colaberry,Student request,Active,"Settled, prorated",yes,no,,',
  'Imani Scott,Withdrawn,Colaberry,Student request,Withdrawn,Current at exit,no,no,,',
  'Grace Lin,Cancelled,TFC,Nonpayment,Withdrawn,5 missed,no,no,"$4,200 charged off",',
  'Amara Diallo,Completed,n/a,Paid in full,Completed,All payments made,no,no,,',
  'Carlos Mendez,Cancelled,TFC,Nonpayment,Suspended,Extended Sep 9,no,yes,"$1,800 charged off",2026-11-20',
];
const CSV = [HEADER, ...ROWS].join('\r\n') + '\r\n';
const ok = (text: string) => { const r = parseTfcCsv(text); if (!r.ok) throw new Error(JSON.stringify(r.errors)); return r.accounts; };
const acct = (over: Partial<TfcAccount>): TfcAccount => ({ row: 2, account_id: null, student: 'S', email: null, contract_status: 'cancelled', initiated_by: 'tfc', reason: 'Nonpayment',
  academic_status: 'withdrawn', payment_history: 'x', withdrawal_request: false, previously_extended: false, charge_off: null, tfc_confirmed_on: null, ...over });
beforeEach(() => { snaps.length = 0; });

describe('AO6.4 validation: a malformed file is rejected with row numbers', () => {
  it('a good file parses, with quoted commas, n/a and spreadsheet-style headers', () => {
    const a = ok(CSV);
    expect(a).toHaveLength(6);
    expect(a[0]).toMatchObject({ row: 2, student: 'Renee Okafor', contract_status: 'cancelled', academic_status: 'active_in_ipbc', payment_history: 'Extended Aug 15, then 2 missed', previously_extended: true });
    expect(a[4].initiated_by).toBe('not_applicable');
  });
  it('each bad value names its row (the file line, header = 1) and column; nothing is accepted from a bad file', () => {
    const bad = [HEADER, ROWS[0], 'Darius Cole,Paused,TFC,Nonpayment,Active,3 missed,no,maybe,,', ROWS[1], 'Nadia Petrov,Cancelled,TFC,Nonpayment,Active,x,no,no,,2026-02-30'].join('\n');
    const r = parseTfcCsv(bad);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toEqual([
      { row: 3, column: 'contract_status', message: '"Paused" is not one of: active, cancelled, withdrawn, completed.' },
      { row: 3, column: 'previously_extended', message: '"maybe" is not yes or no.' },
      { row: 5, column: 'tfc_confirmed_on', message: '"2026-02-30" is not a real date (YYYY-MM-DD).' },
      { row: 5, column: 'charge_off', message: 'A TFC confirmation date needs the charge-off TFC confirmed.' },
    ]);
  });
  it('a missing, doubled or unknown column is a header (row 1) error', () => {
    const r = parseTfcCsv('student,contract_status,contract_status,colour\nA,cancelled,cancelled,red');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.every((e) => e.row === 1)).toBe(true);
    expect(r.errors.map((e) => e.message)).toEqual(expect.arrayContaining(['Missing the reason column.', 'The contract_status column appears twice.', 'Unknown column colour.']));
  });
  it('a row number stays the file line after a quoted newline; a wrong value count and an unclosed quote are named', () => {
    const r = parseTfcCsv([HEADER, 'A,Cancelled,TFC,"Non\npayment",Active,x,no,no,,', 'B,Cancelled,TFC'].join('\n'));
    expect(!r.ok && r.errors).toEqual([{ row: 4, column: null, message: 'Expected 10 values, found 3.' }]);
    const q = parseTfcCsv([HEADER, ROWS[1], 'C,Cancelled,TFC,"Nonpayment,Active,x,no,no,,'].join('\n'));
    expect(!q.ok && q.errors).toEqual([{ row: 3, column: null, message: 'A quote opened on this row is never closed.' }]);
  });
  it('boundaries: empty file, header only, blank lines skipped, over the row limit, over 50 errors reports the total', () => {
    expect(parseTfcCsv('')).toMatchObject({ ok: false, errors: [{ row: 1, message: 'The file is empty.' }] });
    expect(parseTfcCsv(HEADER)).toMatchObject({ ok: false, errors: [{ row: 2, message: 'The file has a header but no accounts.' }] });
    expect(ok([HEADER, '', ROWS[1], ' , , ', ROWS[2]].join('\n')).map((a) => a.row)).toEqual([3, 5]);
    expect(parseTfcCsv([HEADER, ...Array(MAX_ROWS + 1).fill(ROWS[1])].join('\n'))).toMatchObject({ ok: false, errors: [{ row: null, message: `The file has ${MAX_ROWS + 1} accounts; the limit is ${MAX_ROWS}.` }] });
    const many = parseTfcCsv([HEADER, ...Array(60).fill('A,Paused,TFC,x,Active,x,no,no,,')].join('\n'));
    expect(many).toMatchObject({ ok: false, total_errors: 60 });
    expect(!many.ok && many.errors).toHaveLength(50);
  });
});

describe('AO6.4 the same file twice keeps one snapshot (content hash)', () => {
  it('a second upload of the same content (other line endings, other name) stores nothing new', async () => {
    const first = await uploadSnapshot({ file_name: 'tfc-dec-1.csv', as_of: '2026-12-01', csv: CSV }, 'taiwo@example.test');
    const again = await uploadSnapshot({ file_name: 'copy.csv', as_of: '2026-12-01', csv: normalize(CSV).replace(/\n/g, '\n') + '\n\n' }, 'taiwo@example.test');
    expect(first).toMatchObject({ ok: true, created: true, snapshot: { file_name: 'tfc-dec-1.csv', row_count: 6, uploaded_by: 'taiwo@example.test' } });
    expect(again).toMatchObject({ ok: true, created: false, snapshot: { id: first.ok ? first.snapshot.id : '', file_name: 'tfc-dec-1.csv' } });
    expect(snaps).toHaveLength(1);
  });
  it('a malformed file stores nothing; a changed file is a new snapshot and the newest export date is the one shown', async () => {
    expect(await uploadSnapshot({ file_name: 'bad.csv', as_of: '2026-12-01', csv: 'student\nA' }, 't')).toMatchObject({ ok: false });
    expect(snaps).toHaveLength(0);
    await uploadSnapshot({ file_name: 'nov.csv', as_of: '2026-11-15', csv: CSV }, 't');
    await uploadSnapshot({ file_name: 'dec.csv', as_of: '2026-12-01', csv: [HEADER, ROWS[1]].join('\n') }, 't');
    expect(snaps).toHaveLength(2);
    expect((await latestSnapshot())?.meta).toMatchObject({ file_name: 'dec.csv', row_count: 1 });
    expect((await snapshotHistory()).map((h) => h.file_name)).toEqual(['dec.csv', 'nov.csv']);
  });
  it('a stored row that no longer matches the contract is reported, never shown', async () => {
    snaps.push({ id: 's-x', content_hash: 'h', file_name: 'f', as_of: '2026-12-09', row_count: 1, rows: [{ student: 'A', charge_off: 'forgiven' }], uploaded_by: 't', created_at: new Date() });
    await expect(latestSnapshot()).rejects.toBeInstanceOf(CorruptSnapshot);
  });
});

describe('AO6.4 exceptions, charge-off and the notice', () => {
  it('exception rules: still in IPBC, no withdrawal request, prior extension; an account can carry several', () => {
    expect(exceptionsOf(acct({ academic_status: 'active_in_ipbc', previously_extended: true }))).toEqual(['still_in_ipbc', 'prior_extension']);
    expect(exceptionsOf(acct({ contract_status: 'withdrawn', initiated_by: 'colaberry', withdrawal_request: false }))).toEqual(['no_withdrawal_request']);
    expect(exceptionsOf(acct({ contract_status: 'withdrawn', withdrawal_request: true }))).toEqual([]);
    expect(exceptionsOf(acct({ contract_status: 'active', academic_status: 'active_in_ipbc', previously_extended: true }))).toEqual([]);
    expect(exceptionsOf(acct({ contract_status: 'completed', academic_status: 'completed' }))).toEqual([]);
  });
  it('charge-off is confirmed ONLY with the TFC confirmation date; a charge-off the file asserts without one stays not confirmed', () => {
    expect(chargeOffOf(acct({ charge_off: '$4,200 charged off' }))).toEqual({ state: 'not_confirmed', text: 'Not confirmed', file_says: '$4,200 charged off' });
    expect(chargeOffOf(acct({ charge_off: '$1,800', tfc_confirmed_on: '2026-11-20' }))).toEqual({ state: 'confirmed', text: '$1,800 (TFC confirmed 2026-11-20)', confirmed_on: '2026-11-20' });
    expect(chargeOffOf(acct({ contract_status: 'withdrawn', charge_off: 'forgiven' }))).toEqual({ state: 'not_confirmed', text: 'Not confirmed', file_says: 'forgiven' });
    expect(chargeOffOf(acct({ contract_status: 'completed' }))).toEqual({ state: 'not_applicable', text: 'Not applicable' });
  });
  it('the audit keeps the columns apart, counts categories with shares, sorts exceptions first and always carries the notice', async () => {
    await uploadSnapshot({ file_name: 'tfc.csv', as_of: '2026-12-01', csv: CSV }, 'taiwo@example.test');
    const a = assembleAudit(await latestSnapshot(), await snapshotHistory());
    expect(a.notice).toBe(TFC_NOTICE);
    expect(a.snapshot).toMatchObject({ file_name: 'tfc.csv', as_of: '2026-12-01', source: 'TFC export (CSV upload)' });
    expect(a.categories).toEqual([{ label: 'Cancelled by TFC', n: 3, share: 50 }, { label: 'Withdrawn by Colaberry', n: 2, share: 33.3 }, { label: 'Completed', n: 1, share: 16.7 }]);
    expect(a.exceptions.map((e) => [e.id, e.n])).toEqual([['still_in_ipbc', 1], ['no_withdrawal_request', 1], ['prior_extension', 2]]);
    expect(a.accounts.map((r) => r.student)).toEqual(['Renee Okafor', 'Imani Scott', 'Carlos Mendez', 'Amara Diallo', 'Grace Lin', 'Tobias Grant']);
    expect(a.accounts[0]).toMatchObject({ contract_status: 'Cancelled', initiated_by: 'TFC', reason: 'Nonpayment', academic_status: 'Active in IPBC', payment_history: 'Extended Aug 15, then 2 missed',
      charge_off: { state: 'not_confirmed' }, exceptions: [{ id: 'still_in_ipbc', label: 'Still in IPBC' }, { id: 'prior_extension', label: 'Prior extension' }] });
    expect(a.accounts.find((r) => r.student === 'Amara Diallo')).toMatchObject({ initiated_by: 'Not applicable', charge_off: { state: 'not_applicable' } });
    // Grace's file says "$4,200 charged off" with no TFC date: shown as not confirmed. Only Carlos (TFC date) is confirmed.
    expect(a.accounts.filter((r) => r.charge_off.state === 'confirmed').map((r) => [r.student, r.charge_off.text])).toEqual([['Carlos Mendez', '$1,800 charged off (TFC confirmed 2026-11-20)']]);
    expect(a.accounts.find((r) => r.student === 'Grace Lin')?.charge_off).toEqual({ state: 'not_confirmed', text: 'Not confirmed', file_says: '$4,200 charged off' });
  });
  it('no snapshot yet: the notice and the expected columns are still there, nothing is invented', () => {
    const a = assembleAudit(null, []);
    expect(a).toMatchObject({ notice: TFC_NOTICE, snapshot: null, categories: [], exceptions: [], accounts: [] });
    expect(a.columns.required).toContain('contract_status');
  });
});
