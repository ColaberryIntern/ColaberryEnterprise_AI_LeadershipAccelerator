/** GV1.4 assign runs: one running run per bid (joined, not doubled), failures saved with their class, stale runs swept. */
const calls: Array<{ sql: string; r: any }> = [];
let running: any = null;
const done: any[] = [];
const mockQuery = jest.fn(async (sql: string, opts: any = {}) => {
  const r = opts.replacements || {};
  calls.push({ sql, r });
  if (/^INSERT INTO gov_assign_runs/.test(sql)) {
    if (running && running.key === r.key) return [];
    running = { id: 'run-' + calls.length, key: r.key, assignee: r.assignee, actor: r.actor, status: 'running', created_at: new Date('2026-12-08T15:00:00Z') };
    return [running];
  }
  if (/^SELECT \* FROM gov_assign_runs WHERE key/.test(sql)) return running && running.key === r.key ? [running] : [];
  if (/SET status = 'done'/.test(sql)) { done.push({ id: r.id, result: JSON.parse(r.r) }); running = null; return []; }
  if (/SET status = 'failed', error_class = :c/.test(sql)) { done.push({ id: r.id, failed: r.c, error: r.e }); running = null; return []; }
  return [];
});
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: [string, any]) => mockQuery(...a) } }));
jest.mock('../govAssignServer', () => ({ runAssign: jest.fn(), classify: (e: any) => e?.errorClass || 'Internal' }));

import { startAssignRun, resetAssignRunsSchema } from '../govAssignRuns';

const KEY = 'gws:735ff75e-295f-4e1b-90f2-1d9f1c849673';
const flush = () => new Promise((r) => setImmediate(r));
let logSpy: jest.SpyInstance;
beforeEach(() => { calls.length = 0; done.length = 0; running = null; resetAssignRunsSchema(); logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => logSpy.mockRestore());

it('creates the table lazily, once', async () => {
  const never = () => new Promise<never>(() => undefined);
  await startAssignRun({ key: KEY, assignee: 'U1', actor: 'Ali@colaberry.com' }, never as never);
  await startAssignRun({ key: KEY, assignee: 'U1', actor: 'ali@colaberry.com' }, never as never);
  expect(calls.filter((c) => /CREATE TABLE IF NOT EXISTS gov_assign_runs/.test(c.sql))).toHaveLength(1);
  expect(calls.filter((c) => /CREATE UNIQUE INDEX IF NOT EXISTS gov_assign_runs_one_running/.test(c.sql))).toHaveLength(1);
});

it('a second press while running joins the same run; the runner runs once', async () => {
  let release!: () => void;
  const runner = jest.fn(() => new Promise<any>((res) => { release = () => res({ text: 'Assigned', steps: [] }); }));
  const a = await startAssignRun({ key: KEY, assignee: 'U1', actor: 'ali@colaberry.com' }, runner);
  const b = await startAssignRun({ key: KEY, assignee: 'U1', actor: 'ali@colaberry.com' }, runner);
  expect(a.started).toBe(true); expect(b.started).toBe(false); expect(b.run.id).toBe(a.run.id);
  expect(runner).toHaveBeenCalledTimes(1);
  expect(runner).toHaveBeenCalledWith({ key: KEY, assignee: 'u1', actor: 'ali@colaberry.com', runId: a.run.id });
  release(); await flush(); await flush();
  expect(done).toEqual([{ id: a.run.id, result: { text: 'Assigned', steps: [] } }]);
});

it('a run that throws is saved as failed with its error class, and the bid is free again', async () => {
  const runner = jest.fn(async () => { throw Object.assign(new Error('materialize timed out after 360s'), { errorClass: 'Timeout' }); });
  const a = await startAssignRun({ key: KEY, assignee: 'U1', actor: 'ali@colaberry.com' }, runner);
  await flush(); await flush();
  expect(done).toEqual([{ id: a.run.id, failed: 'Timeout', error: 'materialize timed out after 360s' }]);
  const b = await startAssignRun({ key: KEY, assignee: 'U1', actor: 'ali@colaberry.com' }, jest.fn(() => new Promise<never>(() => undefined)));
  expect(b.started).toBe(true); expect(b.run.id).not.toBe(a.run.id);
});

it('sweeps a stale running run before claiming', async () => {
  await startAssignRun({ key: KEY, assignee: 'U1', actor: 'ali@colaberry.com' }, jest.fn(() => new Promise<never>(() => undefined)));
  const sweep = calls.find((c) => /error_class = 'Timeout'/.test(c.sql));
  expect(sweep).toBeTruthy();
  expect(sweep!.r).toEqual({ key: KEY, stale: 12 });
  expect(calls.indexOf(sweep!)).toBeLessThan(calls.findIndex((c) => /^INSERT INTO gov_assign_runs/.test(c.sql)));
});
