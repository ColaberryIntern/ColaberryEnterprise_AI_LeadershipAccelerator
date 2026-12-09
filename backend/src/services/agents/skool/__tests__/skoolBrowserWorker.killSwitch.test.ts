/**
 * Stop-guard R3 + X5 for the Skool browser worker.
 *
 * No existing Skool status can hold a post (see skoolPostingHold.ts), so a held post keeps
 * `approved` and gets metadata.kill_switch_hold = true; the worker's read skips marked rows.
 * A hold is never `failed` and never adds an attempt. With the flag OFF afterwards, nothing
 * held is posted.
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
jest.mock('../../../../config/database', () => ({ sequelize: { query: jest.fn(async () => [{ count: 0 }]), literal: (s: string) => s } }));
jest.mock('../../../../models', () => ({
  SkoolResponse: {
    findAll: jest.fn(async ({ where, limit }: any) => mockRows
      .filter((r) => r.post_status === where.post_status && r.metadata?.kill_switch_hold !== true)
      .slice(0, limit ?? 100)),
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

import { SkoolTask } from '../../../../models';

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

it('flag off: posts (regression)', async () => {
  mockStrict.mockResolvedValue(false);
  const r = await runSkoolBrowserWorker();
  expect(r).toEqual({ posted: 2, failed: 0 });
  expect(mockClick).toHaveBeenCalledTimes(2);
});
