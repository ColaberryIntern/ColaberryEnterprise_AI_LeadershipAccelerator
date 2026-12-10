/**
 * Stop guard R2 (trace 2.2, 2.3, 2.4, D20): the queue pass gate and the hold, with the database
 * mocked. The real SQL runs against Postgres in killSwitchQueueHold.integration.test.ts.
 */
const m = { query: jest.fn(), strict: jest.fn(), updatedAt: jest.fn() };
const tx = { tx: true };

jest.mock('../../../config/database', () => ({
  sequelize: {
    query: (...a: unknown[]) => m.query(...a),
    transaction: async (work: (t: unknown) => Promise<unknown>) => work(tx),
  },
}));
jest.mock('../../launchSafety', () => ({
  KILL_SWITCH_KEY: 'system_kill_switch',
  isKillSwitchActiveStrict: (...a: unknown[]) => m.strict(...a),
}));
jest.mock('../../settingsService', () => ({ getSettingUpdatedAt: (...a: unknown[]) => m.updatedAt(...a) }));

import { openQueuePass, holdQueueAfterStop, releaseBatchForStop, readStopForQueue } from '../killSwitchQueueHold';

const sqls = () => m.query.mock.calls.map(([s]) => String(s));
const touchedQueue = () => sqls().some((s) => /scheduled_emails/.test(s));

/** Route each query by its text. */
function db(opts: { snapshots?: unknown[]; heldDone?: boolean; snapshotSince?: boolean; heldCampaigns?: unknown[]; holdFails?: boolean } = {}) {
  m.query.mockImplementation(async (sql: string) => {
    if (opts.holdFails && sql.includes("'blocked_reason', 'kill_switch'")) throw new Error('hold update failed');
    if (sql.includes('pg_advisory_xact_lock')) return [[], {}];
    if (sql.includes('NOT EXISTS (SELECT 1 FROM event_ledger h')) return opts.snapshots ?? [];
    if (sql.includes('jsonb_array_elements')) return opts.heldCampaigns ?? [];
    if (sql.includes('event_type = :held AND entity_id = :aid')) return opts.heldDone ? [{ found: 1 }] : [];
    if (sql.includes('created_at >= :since')) return opts.snapshotSince ? [{ found: 1 }] : [];
    if (sql.includes('UPDATE scheduled_emails')) return [[], { rowCount: 4 }];
    return [[], { rowCount: 0 }];
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  m.strict.mockResolvedValue(false);
  m.updatedAt.mockResolvedValue(new Date('2026-12-08T10:00:00Z'));
  db();
});
afterEach(() => jest.restoreAllMocks());

describe('readStopForQueue', () => {
  it('maps the strict X1 verdict', async () => {
    expect(await readStopForQueue()).toBe('off');
    m.strict.mockResolvedValue(true);
    expect(await readStopForQueue()).toBe('on');
    m.strict.mockRejectedValue(new Error('db'));
    expect(await readStopForQueue()).toBe('unreadable');
  });
});

describe('openQueuePass', () => {
  it('flag ON: the pass is stopped and the queue table is never touched', async () => {
    m.strict.mockResolvedValue(true);
    db({ snapshotSince: true });
    expect(await openQueuePass()).toBeNull();
    expect(touchedQueue()).toBe(false);
  });

  it('flag UNREADABLE: stopped, no snapshot write, queue untouched', async () => {
    m.strict.mockRejectedValue(new Error('db down'));
    expect(await openQueuePass()).toBeNull();
    expect(sqls()).toEqual([]);
  });

  it('flag ON with no snapshot covering it (Settings page / script): an observed snapshot is written once (D20)', async () => {
    m.strict.mockResolvedValue(true);
    expect(await openQueuePass()).toBeNull();
    const insert = m.query.mock.calls.find(([s]) => String(s).includes('INSERT INTO event_ledger'))!;
    expect(insert[1].replacements.eventType).toBe('kill_switch_campaign_snapshot');
    expect(JSON.parse(insert[1].replacements.payload)).toMatchObject({ kind: 'observed', campaigns: [] });
    const since = m.query.mock.calls.find(([s]) => String(s).includes('created_at >= :since'))![1].replacements.since as Date;
    expect(since.toISOString()).toBe('2026-12-08T09:59:00.000Z'); // the flag's write minus the skew
  });

  it('flag ON and a snapshot already covers it: nothing written', async () => {
    m.strict.mockResolvedValue(true);
    db({ snapshotSince: true });
    await openQueuePass();
    expect(sqls().some((s) => s.includes('INSERT INTO event_ledger'))).toBe(false);
  });

  it('flag OFF, no snapshot: the pass runs (today path) and nothing is held', async () => {
    expect(await openQueuePass()).toEqual({ heldCampaigns: new Map() });
    expect(sqls().some((s) => s.includes('UPDATE scheduled_emails'))).toBe(false);
  });

  it('flag OFF with an un-held snapshot: the hold UPDATE runs, then the marker, BEFORE the pass is opened', async () => {
    db({ snapshots: [{ activation_id: 'a1', payload: { campaigns: [{ id: 'c1' }] } }] });
    const pass = await openQueuePass();
    expect(pass).not.toBeNull();
    const all = sqls();
    const hold = all.findIndex((s) => s.includes("SET status = 'paused'") && s.includes("'blocked_reason', 'kill_switch'"));
    const marker = all.findIndex((s) => s.includes('INSERT INTO event_ledger'));
    const heldLoad = all.findIndex((s) => s.includes('jsonb_array_elements'));
    expect(hold).toBeGreaterThanOrEqual(0);
    expect(hold).toBeLessThan(marker);
    expect(marker).toBeLessThan(heldLoad); // the hold finished before the pass got its campaign map
  });

  it('flag OFF and the hold UPDATE itself fails: the pass does NOT run (not holding = not sending)', async () => {
    db({ snapshots: [{ activation_id: 'a1', payload: { campaigns: [] } }], holdFails: true });
    expect(await openQueuePass()).toBeNull();
    expect(sqls().some((s) => s.includes('jsonb_array_elements'))).toBe(false); // failed at the hold, not later
    expect((console.error as jest.Mock).mock.calls.flat().join('')).toContain('kill_switch.queue_hold_failed');
  });

  it('flag OFF: the paused-but-not-restored campaigns are returned for the per-row guard', async () => {
    db({ heldCampaigns: [{ activation_id: 'a1', campaign_id: 'c1' }, { activation_id: 'a2', campaign_id: 'c1' }, { activation_id: 'a2', campaign_id: 'c2' }] });
    const pass = await openQueuePass();
    expect([...pass!.heldCampaigns.entries()]).toEqual([['c1', 'a2'], ['c2', 'a2']]); // the latest activation wins
  });
});

describe('holdQueueAfterStop', () => {
  it('holds due rows plus the snapshot campaigns, under the lock, then writes the marker', async () => {
    db({ snapshots: [{ activation_id: 'a1', payload: { campaigns: [{ id: 'c1' }, { id: 'c2' }] } }] });
    expect(await holdQueueAfterStop()).toBe(4);
    const order = sqls().map((s) => (s.includes('pg_advisory') ? 'lock' : s.includes('UPDATE scheduled_emails') ? 'hold' : s.includes('INSERT INTO event_ledger') ? 'marker' : 'other'));
    expect(order.filter((o) => o !== 'other')).toEqual(['lock', 'hold', 'marker']);
    const [holdSql, opts] = m.query.mock.calls.find(([s]) => String(s).includes('UPDATE scheduled_emails'))!;
    expect(holdSql).toContain("SET status = 'paused'");
    expect(holdSql).toContain("'blocked_reason', 'kill_switch'");
    expect(holdSql).toContain("'held_scheduled_for', scheduled_for");
    expect(holdSql).toContain("WHERE status = 'pending' AND (scheduled_for <= NOW() OR campaign_id::text IN (:ids))");
    expect(holdSql).not.toMatch(/attempts_made/);
    expect(opts).toMatchObject({ replacements: { aid: 'a1', ids: ['c1', 'c2'] }, transaction: tx });
  });

  it('an observed snapshot (no campaigns) holds only what came due', async () => {
    db({ snapshots: [{ activation_id: 'a1', payload: { campaigns: [] } }] });
    await holdQueueAfterStop();
    const holdSql = sqls().find((s) => s.includes('UPDATE scheduled_emails'))!;
    expect(holdSql).toContain('(scheduled_for <= NOW())');
    expect(holdSql).not.toContain('IN (:ids)');
  });

  it('idempotent: a snapshot another instance already held is skipped inside the lock', async () => {
    db({ snapshots: [{ activation_id: 'a1', payload: { campaigns: [] } }], heldDone: true });
    expect(await holdQueueAfterStop()).toBe(0);
    expect(sqls().some((s) => s.includes('UPDATE scheduled_emails'))).toBe(false);
  });
});

describe('releaseBatchForStop', () => {
  it('hands back only this processor\'s claimed rows, with no attempt and no new time', async () => {
    expect(await releaseBatchForStop('proc_1', 'on')).toBe(4);
    const [sql, opts] = m.query.mock.calls[0];
    expect(sql).toContain("SET status = 'pending', processing_started_at = NULL, processor_id = NULL");
    expect(sql).toContain("WHERE processor_id = :processorId AND status = 'processing'");
    expect(sql).not.toMatch(/attempts_made|scheduled_for/);
    expect(opts.replacements.processorId).toBe('proc_1');
  });

  it('never throws; a failure is logged with its class', async () => {
    m.query.mockRejectedValue(new Error('db'));
    expect(await releaseBatchForStop('proc_1', 'on')).toBe(0);
    expect((console.error as jest.Mock).mock.calls.flat().join('')).toContain('campaign_queue.batch_release_failed');
  });
});
