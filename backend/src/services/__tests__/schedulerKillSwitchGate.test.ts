/**
 * Stop guard R2: the campaign queue processor's call sites (trace 2.2, 2.4, 2.5, 2.6, 2.7).
 * The hold module is mocked here (its SQL is tested in scheduling/__tests__ and against
 * Postgres); this suite proves WHERE the processor asks and what it does with each answer.
 * Every database write and provider is mocked; nothing sends.
 */
const mockEnv: Record<string, unknown> = { jwtSecret: 't', databaseUrl: 'postgres://u:p@localhost:5432/t', enableVoiceCalls: false };
const mk = {
  query: jest.fn(), build: jest.fn(), count: jest.fn(), campaign: jest.fn(), evaluate: jest.fn(), strict: jest.fn(),
  open: jest.fn(), rowStop: jest.fn(), release: jest.fn(), hold: jest.fn(), setSetting: jest.fn(),
};

jest.mock('../../config/env', () => ({ env: mockEnv }));
jest.mock('node-cron', () => ({ schedule: jest.fn() }));
jest.mock('../../models', () => ({
  ScheduledEmail: { build: (...a: unknown[]) => mk.build(...a), count: (...a: unknown[]) => mk.count(...a) },
  Campaign: { findByPk: (...a: unknown[]) => mk.campaign(...a) },
  Lead: { findByPk: jest.fn().mockResolvedValue(null) },
  Cohort: { findOne: jest.fn().mockResolvedValue(null) },
  CampaignLead: {}, StrategyCall: {}, Enrollment: {},
}));
jest.mock('../launchSafety', () => ({
  ...jest.requireActual('../launchSafety'),
  isKillSwitchActiveStrict: (...a: unknown[]) => mk.strict(...a),
}));
jest.mock('../scheduling/killSwitchQueueHold', () => ({
  openQueuePass: (...a: unknown[]) => mk.open(...a),
  readStopForQueue: (...a: unknown[]) => mk.rowStop(...a),
  releaseBatchForStop: (...a: unknown[]) => mk.release(...a),
  holdClaimedRow: (...a: unknown[]) => mk.hold(...a),
}));
jest.mock('../scheduling/claimLease', () => ({
  renewClaim: jest.fn().mockResolvedValue(true), recoverStaleActions: jest.fn(), recoveryLogLines: jest.fn(),
}));
jest.mock('../scheduling/cancelScheduledMessage', () => ({
  cancelScheduledMessage: jest.fn().mockResolvedValue(true),
  cancelScheduledMessagesWhere: jest.fn().mockResolvedValue(0),
  pauseScheduledMessagesWhere: jest.fn().mockResolvedValue(0),
}));
jest.mock('../communicationSafetyService', () => ({ evaluateSend: (...a: unknown[]) => mk.evaluate(...a) }));
jest.mock('../settingsService', () => ({
  getSettingUpdatedAt: jest.fn().mockResolvedValue(null),
  getSetting: jest.fn().mockResolvedValue(null),
  setSetting: (...a: unknown[]) => mk.setSetting(...a),
}));
jest.mock('../sequenceService', () => ({ scheduleNextStep: jest.fn().mockResolvedValue(null) }));
jest.mock('../activityService', () => ({ logActivity: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../aiMessageService', () => ({ generateMessage: jest.fn(), buildConversationHistory: jest.fn().mockResolvedValue('') }));

import { __processScheduledActionsForTests as processScheduledActions } from '../schedulerService';
import { cancelScheduledMessage } from '../scheduling/cancelScheduledMessage';
import { sequelize } from '../../config/database';

jest.setTimeout(30_000);

type Row = Record<string, any>;
function row(id: string, over: Row = {}): Row {
  const r: Row = {
    id, lead_id: 7, campaign_id: null, channel: 'voice', subject: 's', attempts_made: 0, max_attempts: 2,
    ai_instructions: null, metadata: { event_countdown: true }, status: 'processing', ...over,
  };
  r.update = jest.fn(async (patch: Row) => { Object.assign(r, patch); return r; });
  r.reload = jest.fn(async () => r);
  return r;
}

/** Claim returns `rows`; every other query is harmless. */
function claim(rows: Row[]): void {
  mk.query.mockImplementation(async (sql: string) => {
    if (sql.includes('ROW_NUMBER()')) return rows.map((r) => ({ id: r.id }));
    if (sql.includes("SET status = 'processing'")) return rows;
    return [[], { rowCount: 0 }];
  });
  mk.build.mockImplementation((raw: Row) => raw);
}
/**
 * The rows are Open House countdown voice steps and voice is off, so a row that reaches the
 * provider stage is cancelled `voice_disabled` by processVoiceAction: the observable "it got
 * all the way to the send" without any provider.
 */
const reachedSend = (r: Row) => (cancelScheduledMessage as jest.Mock).mock.calls.some(([a, why]) => a === r && why === 'voice_disabled');
const claimIssued =() => mk.query.mock.calls.some(([s]) => String(s).includes("SET status = 'processing'"));

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  // The real Sequelize instance (never connected): its two entry points are replaced.
  jest.spyOn(sequelize, 'query').mockImplementation(((...a: unknown[]) => mk.query(...a)) as never);
  jest.spyOn(sequelize, 'transaction').mockImplementation((async () => ({ commit: jest.fn(), rollback: jest.fn() })) as never);
  mk.open.mockResolvedValue({ heldCampaigns: new Map() });
  mk.rowStop.mockResolvedValue('off');
  mk.strict.mockResolvedValue(false);
  mk.count.mockResolvedValue(0);
  mk.evaluate.mockResolvedValue({ allowed: true, redirect: null });
  mk.release.mockResolvedValue(0);
  mk.hold.mockResolvedValue(true);
  claim([]);
});
afterEach(() => jest.restoreAllMocks());

describe('2.2 the pass gate comes first', () => {
  it('stopped (on or unreadable): no reconcile, no expiry, no claim, no send; the heartbeat is still written', async () => {
    mk.open.mockResolvedValue(null);
    await processScheduledActions();
    expect(mk.query).not.toHaveBeenCalled();
    expect(mk.evaluate).not.toHaveBeenCalled();
    expect(mk.setSetting).toHaveBeenCalledWith('scheduler_heartbeat', expect.any(String));
  });

  it('a stopped pass whose heartbeat write fails stays non-blocking but logs one classified JSON line', async () => {
    mk.open.mockResolvedValue(null);
    mk.setSetting.mockRejectedValueOnce(new Error('db down'));
    await expect(processScheduledActions()).resolves.toBeUndefined();
    const line = (console.error as jest.Mock).mock.calls.flat().map(String).find((s) => s.includes('scheduler_heartbeat_write_failed'))!;
    expect(JSON.parse(line)).toMatchObject({ event: 'scheduler_heartbeat_write_failed', outcome: 'failure', error_class: expect.any(String) });
  });

  it('flag off: today\'s path runs (positive control: the claim is issued and the row is processed)', async () => {
    const r = row('r1');
    claim([r]);
    await processScheduledActions();
    expect(claimIssued()).toBe(true);
    expect(reachedSend(r)).toBe(true);
  });

  it('the stale expiry measures from original_scheduled_for when a restore moved the slot', async () => {
    await processScheduledActions();
    const expiry = mk.query.mock.calls.map(([s]) => String(s)).find((s) => s.includes('auto_expired_stale'))!;
    expect(expiry).toContain("COALESCE((metadata->>'original_scheduled_for')::timestamptz, scheduled_for) < :cutoff");
  });
});

describe('2.4 turned on partway through a batch', () => {
  it('row 1 is processed; at row 2 the rest of the batch is handed back, untouched', async () => {
    const [r1, r2, r3] = [row('r1'), row('r2'), row('r3')];
    claim([r1, r2, r3]);
    mk.rowStop.mockResolvedValueOnce('off').mockResolvedValue('on');
    await processScheduledActions();
    expect(reachedSend(r1)).toBe(true);
    expect(mk.release).toHaveBeenCalledTimes(1);
    expect(mk.release.mock.calls[0][1]).toBe('on');
    for (const r of [r2, r3]) {
      expect(r.update).not.toHaveBeenCalled();
      expect(r.attempts_made).toBe(0);
      expect(reachedSend(r)).toBe(false);
    }
    expect((cancelScheduledMessage as jest.Mock).mock.calls.map(([a]) => a)).toEqual([r1]);
  });
});

describe('2.5 paused-campaign guard', () => {
  it('a campaign the switch paused (not yet restored): the row is HELD, not cancelled', async () => {
    const r = row('r1', { campaign_id: 'c1' });
    claim([r]);
    mk.campaign.mockResolvedValue({ id: 'c1', status: 'paused', settings: {} });
    mk.open.mockResolvedValue({ heldCampaigns: new Map([['c1', 'act-1']]) });
    await processScheduledActions();
    expect(mk.hold).toHaveBeenCalledWith('r1', 'act-1');
    expect(cancelScheduledMessage).not.toHaveBeenCalled();
  });

  it('a campaign a PERSON paused: cancelled campaign_paused as before (positive control)', async () => {
    const r = row('r1', { campaign_id: 'c2' });
    claim([r]);
    mk.campaign.mockResolvedValue({ id: 'c2', status: 'paused', settings: {} });
    mk.open.mockResolvedValue({ heldCampaigns: new Map([['c1', 'act-1']]) });
    await processScheduledActions();
    expect(mk.hold).not.toHaveBeenCalled();
    expect(cancelScheduledMessage).toHaveBeenCalledWith(r, 'campaign_paused');
  });
});

describe('2.6 evaluateSend kill_switch defers', () => {
  it('back to pending, no attempt used, never cancelled', async () => {
    const r = row('r1');
    claim([r]);
    mk.evaluate.mockResolvedValue({ allowed: false, blockedReason: 'kill_switch' });
    await processScheduledActions();
    expect(r.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending', processor_id: null }));
    expect(r.attempts_made).toBe(0);
    expect(cancelScheduledMessage).not.toHaveBeenCalled();
  });
});

describe('2.7 checked again just before the provider', () => {
  it.each<[string, () => void, string]>([
    ['on', () => mk.strict.mockResolvedValue(true), 'flag_on'],
    ['unreadable', () => mk.strict.mockRejectedValue(new Error('db')), 'unreadable'],
  ])('flag %s at send time: no send, no attempt, no failure, the batch is handed back', async (_n, set, cause) => {
    const [r1, r2] = [row('r1'), row('r2')];
    claim([r1, r2]);
    set();
    await processScheduledActions();
    expect(mk.release).toHaveBeenCalledTimes(1);
    expect(mk.release.mock.calls[0][1]).toBe(cause);
    for (const r of [r1, r2]) {
      expect(r.status).toBe('processing'); // handed back by the (mocked) bulk release, never sent/failed
      expect(r.attempts_made).toBe(0);
    }
    expect(mk.evaluate).toHaveBeenCalledTimes(1); // the loop stopped at the first row
  });
});
