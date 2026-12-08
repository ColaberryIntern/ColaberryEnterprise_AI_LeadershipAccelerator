/** GV2.1 store: the table is lazy, opening twice returns ONE record, and a database failure surfaces (never swallowed). */
const rows: any[] = [];
const sqls: string[] = [];
let failNext: Error | null = null;
const mockQuery = jest.fn(async (sql: string, opts: any = {}) => {
  sqls.push(sql);
  if (failNext) { const e = failNext; failNext = null; throw e; }
  const r = opts.replacements || {};
  if (/^INSERT INTO gov_work_tabs/.test(sql)) {
    if (rows.some((x) => x.delivery_project_id === r.p && x.tab === r.t)) return [];
    const row = { id: 'tab-' + (rows.length + 1), delivery_project_id: r.p, tab: r.t, opened_by: r.b, instructions: r.i, opened_at: new Date('2026-12-08T15:40:00Z') };
    rows.push(row); return [row];
  }
  if (/^SELECT .* FROM gov_work_tabs WHERE delivery_project_id = :p AND tab = :t/.test(sql)) return rows.filter((x) => x.delivery_project_id === r.p && x.tab === r.t);
  if (/^SELECT .* FROM gov_work_tabs WHERE delivery_project_id = :p/.test(sql)) return rows.filter((x) => x.delivery_project_id === r.p);
  return [];
});
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: [string, any]) => mockQuery(...a) } }));

import { openedTabs, openTab, resetWorkTabSchema } from '../govWorkTabStore';

const P = '11111111-2222-4333-8444-555555555555';
beforeEach(() => { rows.length = 0; sqls.length = 0; failNext = null; resetWorkTabSchema(); });

it('creates the table and its unique index once, lazily', async () => {
  await openedTabs(P); await openedTabs(P);
  expect(sqls.filter((s) => /CREATE TABLE IF NOT EXISTS gov_work_tabs/.test(s))).toHaveLength(1);
  expect(sqls.filter((s) => /CREATE UNIQUE INDEX IF NOT EXISTS gov_work_tabs_one_per_tab ON gov_work_tabs \(delivery_project_id, tab\)/.test(s))).toHaveLength(1);
});

it('opening twice gives the same record; the second open keeps the FIRST instructions', async () => {
  const a = await openTab(P, 'orient', 'Omolola@gmail.com', 'first prompt');
  const b = await openTab(P, 'orient', 'ali@colaberry.com', 'second prompt');
  expect(a.created).toBe(true); expect(b.created).toBe(false);
  expect(b.record).toEqual(a.record);
  expect(a.record).toEqual({ id: 'tab-1', tab: 'orient', openedBy: 'omolola@gmail.com', openedAt: '2026-12-08T15:40:00.000Z', instructions: 'first prompt' });
  expect(rows).toHaveLength(1);
  expect(await openedTabs(P)).toEqual([a.record]);
});

it('each tab and each contract has its own record', async () => {
  await openTab(P, 'orient', 'x@y.com', 'o'); await openTab(P, 'draft', 'x@y.com', 'd');
  await openTab('99999999-2222-4333-8444-555555555555', 'orient', 'x@y.com', 'o2');
  expect((await openedTabs(P)).map((r) => r.tab)).toEqual(['orient', 'draft']);
});

it('a database failure propagates, and the schema is tried again next time', async () => {
  failNext = Object.assign(new Error('connection reset'), { name: 'SequelizeConnectionError' });
  await expect(openTab(P, 'orient', 'x@y.com', 'o')).rejects.toThrow('connection reset');
  const r = await openTab(P, 'orient', 'x@y.com', 'o');
  expect(r.created).toBe(true);
  expect(sqls.filter((s) => /CREATE TABLE IF NOT EXISTS gov_work_tabs/.test(s))).toHaveLength(2);
});
