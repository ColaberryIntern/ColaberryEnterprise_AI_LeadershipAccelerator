/**
 * Stop guard R2 (plan X5, trace 2.10): the restore decisions, with the database mocked.
 * The row SQL runs against Postgres in killSwitchRestore.integration.test.ts.
 */
const mk = {
  query: jest.fn(), strict: jest.fn(), activate: jest.fn(), rows: jest.fn(), ledger: jest.fn(), cancel: jest.fn(),
};
jest.mock('../launchSafety', () => ({ isKillSwitchActiveStrict: () => mk.strict() }));
jest.mock('../campaignService', () => ({ activateCampaign: (...a: unknown[]) => mk.activate(...a) }));
jest.mock('../settingsService', () => ({ getSetting: jest.fn().mockResolvedValue(null) }));
jest.mock('../scheduling/cancelScheduledMessage', () => ({ cancelScheduledMessagesWhere: (...a: unknown[]) => mk.cancel(...a) }));
jest.mock('../scheduling/killSwitchQueueHold', () => ({ insertKillSwitchLedger: (...a: unknown[]) => mk.ledger(...a) }));
jest.mock('../scheduling/killSwitchRestoreRows', () => ({
  ...jest.requireActual('../scheduling/killSwitchRestoreRows'),
  restoreHeldRows: (...a: unknown[]) => mk.rows(...a),
}));

import { sequelize } from '../../config/database';
import { restoreCampaigns, changedSinceSnapshot, RestoreRefusedError, RestoreRequest } from '../killSwitchRestore';
import { ActivationBlockedError } from '../campaignActivationGate';

const AID = '6f1c2b0e-3d6a-4f43-9a52-0c7d6b8e1a11';
const C1 = '0a7e3a2c-5b0d-4f86-8d7e-6e2a9a1d3c44';
const C2 = '1b8f4b3d-6c1e-4a97-9e8f-7f3b0b2e4d55';
const PAUSED_AT = '2026-12-08T10:00:00.000Z';

interface World { campaigns: Array<{ id: string; status: string; updated_at: string }>; markers: Array<{ event_type: string; entity_id: string }>; snapshot: boolean; agentEnabled: boolean }
let world: World;

function db(): void {
  mk.query.mockImplementation(async (sql: string) => {
    if (sql.includes('SELECT payload FROM event_ledger')) {
      return world.snapshot ? [{ payload: { kind: 'activation', campaigns: [{ id: C1, updated_at: PAUSED_AT }] } }] : [];
    }
    if (sql.includes('SELECT event_type, entity_id FROM event_ledger')) return world.markers;
    if (sql.includes('FROM campaigns')) return world.campaigns;
    if (sql.includes('FROM ai_agents')) return [{ enabled: world.agentEnabled }];
    return [];
  });
}
const req = (over: Partial<RestoreRequest> = {}): RestoreRequest => ({ activation_id: AID, campaign_ids: [C1], ...over });
const restore = (over: Partial<RestoreRequest> = {}) => restoreCampaigns(req(over), 'ops@example.com');

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(sequelize, 'query').mockImplementation(((...a: unknown[]) => mk.query(...a)) as never);
  world = { campaigns: [{ id: C1, status: 'paused', updated_at: PAUSED_AT }], markers: [], snapshot: true, agentEnabled: true };
  db();
  mk.strict.mockResolvedValue(false);
  mk.activate.mockResolvedValue({});
  mk.rows.mockResolvedValue({ already_restored: false, held: 3, released: 3 });
  mk.cancel.mockResolvedValue(3);
});
afterEach(() => jest.restoreAllMocks());

describe('refused while the switch is on or unreadable', () => {
  it.each<[string, () => void]>([
    ['on', () => mk.strict.mockResolvedValue(true)],
    ['unreadable', () => mk.strict.mockRejectedValue(new Error('db'))],
  ])('%s: 400 and nothing read or changed', async (_n, set) => {
    set();
    const err = await restore().catch((e: unknown) => e) as RestoreRefusedError;
    expect(err).toBeInstanceOf(RestoreRefusedError);
    expect(err.status).toBe(400);
    expect(mk.query).not.toHaveBeenCalled();
    expect(mk.activate).not.toHaveBeenCalled();
    expect(mk.rows).not.toHaveBeenCalled();
  });

  it('unknown activation: 404', async () => {
    world.snapshot = false;
    await expect(restore()).rejects.toMatchObject({ status: 404 });
  });
});

describe('an unchanged snapshot campaign', () => {
  it('writes restore_started, activates through the governed gate, then releases its held rows at the asked pace', async () => {
    const out = await restore({ per_hour: 60 });
    expect(mk.ledger).toHaveBeenCalledWith('kill_switch_restore_started', 'campaign', C1, expect.objectContaining({ activation_id: AID }));
    expect(mk.ledger.mock.invocationCallOrder[0]).toBeLessThan(mk.activate.mock.invocationCallOrder[0]);
    expect(mk.activate).toHaveBeenCalledWith(C1);
    expect(mk.rows).toHaveBeenCalledWith(expect.objectContaining({ activationId: AID, campaignId: C1, perHour: 60, maxAgeDays: 14 }));
    expect(out.results[0]).toMatchObject({ campaign_id: C1, status: 'restored', released: 3 });
  });

  it('per_hour defaults to 30 (D4)', async () => {
    await restore();
    expect(mk.rows.mock.calls[0][0].perHour).toBe(30);
  });

  it('activation blocked by the gate: reported, and its rows stay held', async () => {
    mk.activate.mockRejectedValue(new ActivationBlockedError({ campaignId: C1, campaignName: 'x', results: [], blockers: ['approved (draft)'], allowed: false }));
    const out = await restore();
    expect(out.results[0]).toMatchObject({ status: 'activation_blocked', blockers: ['approved (draft)'] });
    expect(mk.rows).not.toHaveBeenCalled();
  });

  it('resume after a partial failure: restore_started + now active is OURS, not "changed by a person"', async () => {
    world.markers = [{ event_type: 'kill_switch_restore_started', entity_id: C1 }];
    world.campaigns = [{ id: C1, status: 'active', updated_at: '2026-12-09T09:00:00.000Z' }];
    const out = await restore();
    expect(mk.activate).not.toHaveBeenCalled();
    expect(mk.ledger).not.toHaveBeenCalled();
    expect(out.results[0]).toMatchObject({ status: 'restored' });
  });
});

describe('a campaign a person changed during the stop', () => {
  it.each([
    ['status changed', { status: 'active', updated_at: PAUSED_AT }],
    ['edited (updated_at moved)', { status: 'paused', updated_at: '2026-12-08T11:00:00.000Z' }],
  ])('%s: skipped, nothing activated or released', async (_n, c) => {
    world.campaigns = [{ id: C1, ...c }];
    const out = await restore();
    expect(out.results[0]).toMatchObject({ status: 'changed_by_person' });
    expect(mk.activate).not.toHaveBeenCalled();
    expect(mk.rows).not.toHaveBeenCalled();
    expect(mk.cancel).not.toHaveBeenCalled();
  });

  it('with cancel_held_for_changed: its held rows are cancelled kill_switch_not_restored, never sent', async () => {
    world.campaigns = [{ id: C1, status: 'archived', updated_at: PAUSED_AT }];
    const out = await restore({ cancel_held_for_changed: true });
    expect(mk.cancel).toHaveBeenCalledWith(expect.objectContaining({ campaign_id: C1 }), 'kill_switch_not_restored', { statuses: ['paused'] });
    expect(out.results[0]).toMatchObject({ status: 'changed_by_person_cancelled', cancelled: 3 });
    expect(mk.rows).not.toHaveBeenCalled();
  });
});

describe('idempotency and the other groups', () => {
  it('already restored: skipped, nothing changes', async () => {
    world.markers = [{ event_type: 'kill_switch_campaign_restored', entity_id: C1 }];
    const out = await restore();
    expect(out.results[0]).toEqual({ campaign_id: C1, status: 'already_restored' });
    expect(mk.activate).not.toHaveBeenCalled();
    expect(mk.rows).not.toHaveBeenCalled();
  });

  it('a campaign outside the snapshot (observed stop) is released only if it is active now, without activation', async () => {
    world.campaigns = [{ id: C2, status: 'active', updated_at: PAUSED_AT }];
    expect((await restore({ campaign_ids: [C2] })).results[0]).toMatchObject({ status: 'restored' });
    expect(mk.activate).not.toHaveBeenCalled();
    world.campaigns = [{ id: C2, status: 'paused', updated_at: PAUSED_AT }];
    mk.rows.mockClear();
    expect((await restore({ campaign_ids: [C2] })).results[0]).toMatchObject({ status: 'not_in_snapshot_and_not_active' });
    expect(mk.rows).not.toHaveBeenCalled();
  });

  it('the no-campaign rows only when asked', async () => {
    await restore();
    expect(mk.rows.mock.calls.map(([a]) => a.campaignId)).toEqual([C1]);
    mk.rows.mockClear();
    await restore({ campaign_ids: [], include_no_campaign: true });
    expect(mk.rows.mock.calls.map(([a]) => a.campaignId)).toEqual([null]);
  });

  it('one campaign failing does not stop the next; the failure carries its class only', async () => {
    world.campaigns = [{ id: C1, status: 'paused', updated_at: PAUSED_AT }, { id: C2, status: 'active', updated_at: PAUSED_AT }];
    mk.rows.mockRejectedValueOnce(new Error('row lock')).mockResolvedValueOnce({ already_restored: false, released: 1 });
    const out = await restore({ campaign_ids: [C1, C2] });
    expect(out.results.map((r) => r.status)).toEqual(['failed', 'restored']);
    expect(JSON.stringify(out)).not.toContain('row lock');
  });

  it('says so when the processor agent is still disabled (restoring alone sends nothing)', async () => {
    world.agentEnabled = false;
    const out = await restore();
    expect(out.processor_agent_enabled).toBe(false);
    expect(out.warning).toMatch(/processor agent still disabled/);
  });
});

describe('changedSinceSnapshot', () => {
  const snap = { id: C1, updated_at: PAUSED_AT };
  it('only an untouched paused campaign, or our own resumed activation, counts as unchanged', () => {
    expect(changedSinceSnapshot({ id: C1, status: 'paused', updated_at: new Date(PAUSED_AT) }, snap, false)).toBe(false);
    expect(changedSinceSnapshot({ id: C1, status: 'active', updated_at: PAUSED_AT }, snap, true)).toBe(false);
    expect(changedSinceSnapshot({ id: C1, status: 'active', updated_at: PAUSED_AT }, snap, false)).toBe(true);
    expect(changedSinceSnapshot(undefined, snap, false)).toBe(true);
  });
});
