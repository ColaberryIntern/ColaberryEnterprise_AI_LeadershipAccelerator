/**
 * Stop-guard R3 + X5 for the OpenClaw posting worker.
 *
 * A hold is not a failure: no retry used, no browser fallback, no manual queue, no "posted",
 * signal untouched. Held posts move to `pending_review` (the state the person approve route
 * reads) with their task `cancelled`, so a later run with the switch OFF posts nothing held.
 * Persistence is a tiny in-memory store so that last property is observed, not assumed.
 */
const mockStrict = jest.fn();
jest.mock('../../../launchSafety', () => ({
  isKillSwitchActive: jest.fn(async () => false),
  isKillSwitchActiveStrict: (...a: unknown[]) => mockStrict(...a),
}));

type Row = Record<string, any> & { update: (v: Record<string, any>) => Promise<Row> };
const store: { tasks: Row[]; responses: Map<string, Row>; signals: Map<string, Row> } = { tasks: [], responses: new Map(), signals: new Map() };
function row(v: Record<string, any>): Row {
  const r: Row = { ...v, update: async (p: Record<string, any>) => Object.assign(r, p) };
  return r;
}

jest.mock('../../../../models', () => {
  const { Op } = require('sequelize');
  return {
    OpenclawTask: {
      findAll: jest.fn(async ({ where }: any) => store.tasks.filter((t) => t.task_type === where.task_type && where.status[Op.in].includes(t.status))),
      findOne: jest.fn(async () => null),
      create: jest.fn(async (v: any) => { const r = row({ id: `t${store.tasks.length + 1}`, ...v }); store.tasks.push(r); return r; }),
    },
    OpenclawResponse: {
      findByPk: jest.fn(async (id: string) => store.responses.get(id) ?? null),
      findAll: jest.fn(async () => [...store.responses.values()].filter((r) => r.post_status === 'ready_to_post')),
    },
    OpenclawSignal: { findByPk: jest.fn(async (id: string) => store.signals.get(id) ?? null) },
  };
});
jest.mock('../openclawPlatformPostingService', () => ({
  postToDevTo: jest.fn(), postToHashnode: jest.fn(), postToDiscourse: jest.fn(), postToTwitter: jest.fn(),
  postToBluesky: jest.fn(), postToYouTube: jest.fn(), postToProductHunt: jest.fn(),
  hasPlatformCredentials: jest.fn((p: string) => p === 'devto'),
}));
jest.mock('../openclawBrowserPostingService', () => ({ postViaBrowser: jest.fn(), hasBrowserSupport: jest.fn(() => true) }));
jest.mock('../openclawPlatformStrategy', () => ({ getStrategy: jest.fn(), isPostCreationAllowed: jest.fn(() => true), isHumanExecution: jest.fn(() => false) }));
jest.mock('../openclawCircuitBreaker', () => ({ checkCircuitBreaker: jest.fn(async () => ({ state: 'CLOSED', error_rate: 0 })) }));
jest.mock('../openclawRateLimiter', () => ({ isRateLimited: jest.fn(async () => ({ allowed: true })) }));

import { runOpenclawBrowserWorkerAgent } from '../openclawBrowserWorkerAgent';
import { postToDevTo } from '../openclawPlatformPostingService';
import { postViaBrowser } from '../openclawBrowserPostingService';
import { OpenclawResponse, OpenclawTask } from '../../../../models';
import { AutomatedSendBlockedError } from '../../../automatedSendStop';

const devto = postToDevTo as jest.Mock;
const browser = postViaBrowser as jest.Mock;
const CONFIG = { min_delay_ms: 1, max_delay_ms: 2 };

function seed(retryCount = 0, platform = 'devto') {
  store.tasks = [row({ id: 't1', task_type: 'post_response', status: 'pending', input_data: { response_id: 'r1', retry_count: retryCount }, output_data: null })];
  store.responses = new Map([['r1', row({ id: 'r1', platform, post_status: 'approved', content: 'hello', signal_id: 's1' })]]);
  store.signals = new Map([['s1', row({ id: 's1', status: 'queued', source_url: 'https://dev.to/a/b', details: { id: 42 } })]]);
}
const task = () => store.tasks[0];
const resp = () => store.responses.get('r1')!;
const signal = () => store.signals.get('s1')!;

function expectHeld() {
  expect(resp().post_status).toBe('pending_review');
  expect(task().status).toBe('cancelled');
  expect(task().output_data).toMatchObject({ kill_switch_hold: true });
  expect(task().input_data.retry_count).toBe(0);
  expect(resp().execution_type).toBeUndefined();
  expect(signal().status).toBe('queued');
}

let warn: jest.SpyInstance; let err: jest.SpyInstance; let log: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  mockStrict.mockReset();
  devto.mockReset(); browser.mockReset();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => { warn.mockRestore(); err.mockRestore(); log.mockRestore(); });

describe('flag on before the run', () => {
  it('posts nothing, skips the orphan sweep, holds the queue, reports no error', async () => {
    seed();
    mockStrict.mockResolvedValue(true);
    const r = await runOpenclawBrowserWorkerAgent('a', CONFIG);
    expect(devto).not.toHaveBeenCalled();
    expect(browser).not.toHaveBeenCalled();
    expect(OpenclawResponse.findAll).not.toHaveBeenCalled(); // orphan sweep never ran
    expect(OpenclawTask.create).not.toHaveBeenCalled();
    expect(r.errors).toEqual([]);
    expect(r.actions_taken.map((a) => a.action)).toEqual(['posting_held']);
    expectHeld();
  });

  it('X5: a later run with the flag OFF posts nothing that was held', async () => {
    seed();
    mockStrict.mockResolvedValue(true);
    await runOpenclawBrowserWorkerAgent('a', CONFIG);
    mockStrict.mockResolvedValue(false);
    devto.mockResolvedValue({ post_url: 'u', platform_post_id: 'p' });
    const r = await runOpenclawBrowserWorkerAgent('a', CONFIG);
    expect(devto).not.toHaveBeenCalled();
    expect(browser).not.toHaveBeenCalled();
    expect(r.actions_taken.filter((a) => a.result === 'success')).toHaveLength(0);
    expect(resp().post_status).toBe('pending_review');
  });

  it('unreadable flag behaves the same (fail closed)', async () => {
    seed();
    mockStrict.mockRejectedValue(new Error('db down'));
    const r = await runOpenclawBrowserWorkerAgent('a', CONFIG);
    expect(devto).not.toHaveBeenCalled();
    expect(r.errors).toEqual([]);
    expectHeld();
  });
});

it('flag off: posts and records posted (regression)', async () => {
  seed();
  mockStrict.mockResolvedValue(false);
  devto.mockResolvedValue({ post_url: 'https://dev.to/a/b', platform_post_id: 'c1' });
  await runOpenclawBrowserWorkerAgent('a', CONFIG);
  expect(devto).toHaveBeenCalledTimes(1);
  expect(resp().post_status).toBe('posted');
  expect(task().status).toBe('completed');
});

it('flag turns on during the delay: the pre-submit gate holds it, nothing is called', async () => {
  seed();
  mockStrict.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);
  await runOpenclawBrowserWorkerAgent('a', CONFIG);
  expect(devto).not.toHaveBeenCalled();
  expect(browser).not.toHaveBeenCalled();
  expectHeld();
});

describe('a block thrown by the API poster', () => {
  it('never falls back to the browser and uses no retry', async () => {
    seed();
    mockStrict.mockResolvedValue(false);
    devto.mockRejectedValue(new AutomatedSendBlockedError('social:devto:before_submit', 'flag_on'));
    await runOpenclawBrowserWorkerAgent('a', CONFIG);
    expect(browser).not.toHaveBeenCalled();
    expectHeld();
  });

  it('at max retries it is not moved to the manual queue and the signal is not responded', async () => {
    seed(3);
    mockStrict.mockResolvedValue(false);
    devto.mockRejectedValue(new AutomatedSendBlockedError('social:devto:before_submit', 'unreadable'));
    await runOpenclawBrowserWorkerAgent('a', CONFIG);
    expect(browser).not.toHaveBeenCalled();
    expect(resp().post_status).toBe('pending_review');
    expect(resp().execution_type).toBeUndefined();
    expect(signal().status).toBe('queued');
    expect(task().input_data.retry_count).toBe(3);
  });

  it('a block thrown by the browser path (no API credentials) is also a hold, not a failure', async () => {
    seed(0, 'reddit');
    mockStrict.mockResolvedValue(false);
    browser.mockRejectedValue(new AutomatedSendBlockedError('social:reddit:before_submit', 'flag_on'));
    await runOpenclawBrowserWorkerAgent('a', CONFIG);
    expect(resp().post_status).toBe('pending_review');
    expect(task().status).toBe('cancelled');
  });
});

it('a real API error still falls back to the browser (regression)', async () => {
  seed();
  mockStrict.mockResolvedValue(false);
  devto.mockRejectedValue(new Error('Dev.to 500'));
  browser.mockResolvedValue({ post_url: 'https://dev.to/a/b', screenshot_path: null, session_id: 'x' });
  await runOpenclawBrowserWorkerAgent('a', CONFIG);
  expect(browser).toHaveBeenCalledTimes(1);
  expect(resp().post_status).toBe('posted');
});
