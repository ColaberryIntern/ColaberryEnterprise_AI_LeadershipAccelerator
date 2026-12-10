/**
 * Stop-guard R3 + X5 for the Skool browser worker.
 *
 * No existing Skool status can hold a post (see skoolPostingHold.ts), so a held post keeps
 * `approved` and gets metadata.kill_switch_hold = true; the worker's read skips marked rows.
 * A hold is never `failed` and never adds an attempt. With the flag OFF afterwards, nothing
 * held is posted. The findAll fake EVALUATES the `where` it is given (equality, Op.or, Op.not,
 * Op.is null, flat JSONB Op.contains), so dropping `notHeldWhere()` from the worker's read fails
 * a test instead of being masked by the fake. Release goes through the real route.
 */
const mockStrict = jest.fn();
jest.mock('../../../launchSafety', () => ({
  isKillSwitchActive: jest.fn(async () => false),
  isKillSwitchActiveStrict: (...a: unknown[]) => mockStrict(...a),
}));

type Row = Record<string, any> & { update: jest.Mock };
const mockRows: Row[] = [];
function mkRow(id: string): Row {
  const r: Row = { id, post_status: 'approved', response_type: 'reply', body: `body ${id}`, signal_id: 'sig', metadata: {} as Record<string, any>, update: jest.fn() };
  r.update.mockImplementation(async (p: Record<string, any>) => Object.assign(r, p));
  return r;
}
/** Minimal Sequelize `where` evaluator for exactly the operators the Skool read uses; anything else throws. */
function mockMatches(row: Record<string, any>, where: Record<string | symbol, any>): boolean {
  const { Op } = jest.requireActual('sequelize');
  for (const key of Reflect.ownKeys(where)) {
    const cond = where[key as any];
    if (key === Op.or) { if (!cond.some((alt: any) => mockMatches(row, alt))) return false; continue; }
    if (key === Op.not) { if (mockMatches(row, cond)) return false; continue; }
    if (typeof key === 'symbol') throw new Error(`unsupported operator ${String(key)}`);
    const value = row[key];
    if (cond !== null && typeof cond === 'object') {
      for (const op of Reflect.ownKeys(cond)) {
        const bound = cond[op as any];
        if (op === Op.is) { if (bound === null && value != null) return false; }
        else if (op === Op.contains) { if (value == null || !Object.entries(bound).every(([k, v]) => value[k] === v)) return false; }
        else throw new Error(`unsupported operator ${String(op)} on ${String(key)}`);
      }
      continue;
    }
    if (value !== cond) return false;
  }
  return true;
}
jest.mock('../../../../config/database', () => ({ sequelize: { query: jest.fn(async () => [{ count: 0 }]), literal: (s: string) => s } }));
jest.mock('../../../../config/env', () => ({ env: { jwtSecret: 'test-secret', nodeEnv: 'test' } }));
jest.mock('../../../../models', () => ({
  SkoolResponse: {
    findAll: jest.fn(async ({ where, limit }: any) => mockRows.filter((r) => mockMatches(r, where)).slice(0, limit ?? 100)),
    findByPk: jest.fn(async (id: string) => mockRows.find((r) => r.id === id) ?? null),
  },
  SkoolTask: { update: jest.fn(async () => [0]), findAll: jest.fn(async () => []) },
  SkoolSignal: { findByPk: jest.fn(async () => ({ post_url: 'https://www.skool.com/learn-ai/post-1' })) },
}));

/** Counts SUBMIT clicks only (button locators); the comment-box click is not a send. */
const mockClick = jest.fn(async () => undefined);
const mockEl = (sel: string) => ({ isVisible: jest.fn(async () => true), click: sel.includes('button') ? mockClick : jest.fn(async () => undefined), fill: jest.fn(async () => undefined) });
const mockLocator = (sel: string) => ({ last: () => mockEl(sel), first: () => mockEl(sel) });
const mockPage = {
  goto: jest.fn(async () => undefined), fill: jest.fn(async () => undefined), click: jest.fn(async () => undefined),
  waitForTimeout: jest.fn(async () => undefined), url: () => 'https://www.skool.com/home', locator: (sel: string) => mockLocator(sel),
};
const mockLaunch = jest.fn(async () => ({ newPage: async () => mockPage, close: jest.fn(async () => undefined) }));
jest.mock('playwright', () => ({ chromium: { launch: (...a: unknown[]) => (mockLaunch as any)(...a) } }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { SkoolTask } from '../../../../models';
import skoolHoldRoutes from '../../../../routes/admin/skoolHoldRoutes';

let runSkoolBrowserWorker: () => Promise<{ posted: number; failed: number }>;
beforeAll(() => {
  process.env.SKOOL_EMAIL = 'bot@example.com';
  process.env.SKOOL_PASSWORD = 'x';
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  runSkoolBrowserWorker = require('../skoolBrowserWorkerAgent').runSkoolBrowserWorker;
});
afterAll(() => { delete process.env.SKOOL_EMAIL; delete process.env.SKOOL_PASSWORD; });

let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  jest.clearAllMocks();
  mockStrict.mockReset();
  mockRows.length = 0;
  mockRows.push(mkRow('a'), mkRow('b'));
  spies = (['warn', 'error', 'log'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

const held = (r: Row) => r.post_status === 'approved' && r.metadata.kill_switch_hold === true;

it.each([
  ['on', () => mockStrict.mockResolvedValue(true)],
  ['unreadable', () => mockStrict.mockRejectedValue(new Error('db down'))],
])('flag %s: no browser launch, every approved post held, nothing failed', async (_n, arrange) => {
  arrange();
  const r = await runSkoolBrowserWorker();
  expect(mockLaunch).not.toHaveBeenCalled();
  expect(r).toEqual({ posted: 0, failed: 0 });
  expect(mockRows.every(held)).toBe(true);
  expect(SkoolTask.update).not.toHaveBeenCalled();
});

it('X5: a later run with the flag OFF posts nothing that was held', async () => {
  mockStrict.mockResolvedValue(true);
  await runSkoolBrowserWorker();
  mockStrict.mockResolvedValue(false);
  const r = await runSkoolBrowserWorker();
  expect(r.posted).toBe(0);
  expect(mockClick).not.toHaveBeenCalled();
  expect(mockRows.every(held)).toBe(true);
});

it('flag turns on after the first post: the first is posted, the second is held (not failed, no attempt)', async () => {
  // reads: run gate, submit gate #1, postReply assert #1, submit gate #2 -> on
  mockStrict.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);
  const r = await runSkoolBrowserWorker();
  expect(r).toEqual({ posted: 1, failed: 0 });
  expect(mockRows[0].post_status).toBe('posted');
  expect(held(mockRows[1])).toBe(true);
  expect(mockClick).toHaveBeenCalledTimes(1);
  expect(SkoolTask.findAll).not.toHaveBeenCalled(); // the failure path's attempts bookkeeping never ran
});

it('flag turns on inside postReply, right before the click: no click, nothing failed', async () => {
  mockStrict.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);
  const r = await runSkoolBrowserWorker();
  expect(mockClick).not.toHaveBeenCalled();
  expect(r).toEqual({ posted: 0, failed: 0 });
  expect(mockRows.every(held)).toBe(true);
});

it('X5 end to end: held while on, NOT posted once off, posted only after a person releases it', async () => {
  mockRows.length = 0;
  const id = '33333333-3333-4333-8333-333333333333';
  mockRows.push(mkRow(id));
  mockStrict.mockResolvedValue(true);
  await runSkoolBrowserWorker();
  expect(held(mockRows[0])).toBe(true);

  mockStrict.mockResolvedValue(false);
  expect((await runSkoolBrowserWorker()).posted).toBe(0);
  expect(mockClick).not.toHaveBeenCalled();

  const app = express(); app.use(express.json()); app.use(skoolHoldRoutes);
  const token = jwt.sign({ sub: 'admin-1', email: 'admin@example.com', role: 'admin' }, 'test-secret');
  const res = await request(app).post(`/api/admin/skool/responses/${id}/release-hold`).set('Authorization', `Bearer ${token}`);
  expect(res.status).toBe(200);
  expect(held(mockRows[0])).toBe(false);

  const after = await runSkoolBrowserWorker();
  expect(after.posted).toBe(1);
  expect(mockRows[0].post_status).toBe('posted');
  expect(mockClick).toHaveBeenCalledTimes(1);
});

it('a row with NULL metadata is not held and still posts (the where admits NULL)', async () => {
  mockRows.length = 0;
  const r = mkRow('n');
  r.metadata = null as any;
  mockRows.push(r);
  mockStrict.mockResolvedValue(false);
  expect((await runSkoolBrowserWorker()).posted).toBe(1);
});

it('flag off: posts (regression)', async () => {
  mockStrict.mockResolvedValue(false);
  const r = await runSkoolBrowserWorker();
  expect(r).toEqual({ posted: 2, failed: 0 });
  expect(mockClick).toHaveBeenCalledTimes(2);
});
