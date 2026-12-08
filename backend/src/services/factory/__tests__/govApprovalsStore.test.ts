/** GV2.3 store: the table is lazy, approving twice records ONE row, and a database failure surfaces (never swallowed). */
const rows: any[] = [];
const sqls: string[] = [];
let failNext: Error | null = null;
const mockQuery = jest.fn(async (sql: string, opts: any = {}) => {
  sqls.push(sql);
  if (failNext) { const e = failNext; failNext = null; throw e; }
  const r = opts.replacements || {};
  if (/^INSERT INTO gov_approvals/.test(sql)) {
    if (rows.some((x) => x.delivery_project_id === r.p && x.step === r.s)) return [];
    const row = { id: 'ap-' + (rows.length + 1), delivery_project_id: r.p, step: r.s, approved_by: r.b, approver_name: r.n, approved_at: new Date('2026-12-08T15:40:00Z') };
    rows.push(row); return [row];
  }
  if (/^SELECT .* FROM gov_approvals WHERE delivery_project_id = :p AND step = :s/.test(sql)) return rows.filter((x) => x.delivery_project_id === r.p && x.step === r.s);
  if (/^SELECT .* FROM gov_approvals WHERE delivery_project_id = :p/.test(sql)) return rows.filter((x) => x.delivery_project_id === r.p);
  return [];
});
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: [string, any]) => mockQuery(...a) } }));
const mockFind = jest.fn();
jest.mock('../../../models/DeliveryProject', () => ({ __esModule: true, default: { findByPk: (...a: unknown[]) => mockFind(...a) } }));

import { contractTitle, listApprovals, recordApproval, resetApprovalsSchema } from '../govApprovalsStore';

const P = '11111111-2222-4333-8444-555555555555';
beforeEach(() => { rows.length = 0; sqls.length = 0; failNext = null; resetApprovalsSchema(); mockFind.mockReset(); });

it('creates the table and its unique (project, step) index once, lazily', async () => {
  await listApprovals(P); await listApprovals(P);
  expect(sqls.filter((s) => /CREATE TABLE IF NOT EXISTS gov_approvals/.test(s))).toHaveLength(1);
  expect(sqls.filter((s) => /CREATE UNIQUE INDEX IF NOT EXISTS gov_approvals_one_per_step ON gov_approvals \(delivery_project_id, step\)/.test(s))).toHaveLength(1);
  expect(sqls.some((s) => /ON CONFLICT \(delivery_project_id, step\) DO NOTHING/.test(s))).toBe(false);
});

it('approving twice records once: the second call returns the FIRST record (who and when kept)', async () => {
  const a = await recordApproval(P, 'client_email', 'Ali@Colaberry.com', 'Ali Muwwakkil');
  const b = await recordApproval(P, 'client_email', 'ali@colaberry.com', 'Someone Else');
  expect(a.created).toBe(true); expect(b.created).toBe(false);
  expect(b.record).toEqual(a.record);
  expect(a.record).toEqual({ id: 'ap-1', projectId: P, step: 'client_email', approvedBy: 'ali@colaberry.com', approverName: 'Ali Muwwakkil', approvedAt: '2026-12-08T15:40:00.000Z' });
  expect(rows).toHaveLength(1);
  expect(sqls.some((s) => /ON CONFLICT \(delivery_project_id, step\) DO NOTHING/.test(s))).toBe(true);
});

it('each step and each contract has its own record; empty contract lists none', async () => {
  expect(await listApprovals(P)).toEqual([]);
  await recordApproval(P, 'client_email', 'ali@colaberry.com', 'Ali');
  await recordApproval(P, 'facts_review', 'sharath@colaberry.com', '');
  await recordApproval('99999999-2222-4333-8444-555555555555', 'client_email', 'ali@colaberry.com', 'Ali');
  const mine = await listApprovals(P);
  expect(mine.map((r) => r.step)).toEqual(['client_email', 'facts_review']);
  expect(mine[1].approverName).toBe('sharath@colaberry.com'); // no name: the email stands in
});

it('a database failure propagates, and the schema is tried again next time', async () => {
  failNext = Object.assign(new Error('connection reset'), { name: 'SequelizeConnectionError' });
  await expect(recordApproval(P, 'client_email', 'x@y.com', 'x')).rejects.toThrow('connection reset');
  const r = await recordApproval(P, 'client_email', 'x@y.com', 'x');
  expect(r.created).toBe(true);
});

it('a conflict whose row cannot be read back is a ContractViolation, not a fake record', async () => {
  mockQuery.mockImplementationOnce(async () => []); // CREATE TABLE
  mockQuery.mockImplementationOnce(async () => []); // CREATE INDEX
  mockQuery.mockImplementationOnce(async () => []); // INSERT: conflict
  mockQuery.mockImplementationOnce(async () => []); // SELECT: gone
  await expect(recordApproval(P, 'client_email', 'x@y.com', 'x')).rejects.toMatchObject({ error_class: 'ContractViolation' });
});

it('contractTitle: the project name, or null when there is no such project', async () => {
  mockFind.mockResolvedValueOnce({ name: 'City of Herriman ERP' });
  expect(await contractTitle(P)).toBe('City of Herriman ERP');
  mockFind.mockResolvedValueOnce(null);
  expect(await contractTitle(P)).toBeNull();
});
