jest.mock('../coverageWatchStore', () => ({
  writeSnapshot: jest.fn(),
  hasSnapshot: jest.fn(),
  readHistory: jest.fn(),
  claimWeeklySend: jest.fn(),
  releaseWeeklySend: jest.fn(),
}));
jest.mock('../../fleetService', () => ({ getFleetPanels: jest.fn() }));
jest.mock('../../../../config/env', () => ({ env: { frontendUrl: 'https://enterprise.test', emailFrom: 'info@test' } }));

import * as store from '../coverageWatchStore';
import { runDailyCoverageSnapshot, runWeeklyCoverageEmail } from '../coverageWatchJob';
import type { FleetPanels } from '../../fleetTypes';

const s = store as jest.Mocked<typeof store>;
const monday = new Date('2026-12-28T13:20:00Z'); // 07:20 Central
const panels = {
  coverage: { timer_sites: 145, untracked_sites: 1 },
  untracked: [{ location: 'backend/src/a.ts:3', kind: 'cron', schedule: '0 1 * * *', reports_as: null }],
  silent: [],
} as unknown as FleetPanels;

beforeEach(() => {
  jest.resetAllMocks();
  s.readHistory.mockResolvedValue({ rows: [{ snapshot_date: '2026-12-28', item_kind: 'run', item_key: 'run', label: null, location: null, schedule: null }], totalsByDate: new Map() });
});

describe('runDailyCoverageSnapshot', () => {
  it('records the Central date with what the Fleet tab computes', async () => {
    s.writeSnapshot.mockResolvedValue(true);
    const r = await runDailyCoverageSnapshot({ now: monday, readPanels: async () => panels });
    expect(r).toEqual({ date: '2026-12-28', written: true, items: 1 });
    expect(s.writeSnapshot).toHaveBeenCalledWith('2026-12-28', [expect.objectContaining({ kind: 'unwatched_timer', label: 'unnamed' })], { timer_sites: 145, untracked_sites: 1, silent_rows: 0 });
  });

  it('a failed Fleet read writes nothing and throws, so the cron records a failure', async () => {
    await expect(runDailyCoverageSnapshot({ now: monday, readPanels: async () => { throw new Error('db down'); } })).rejects.toThrow('db down');
    expect(s.writeSnapshot).not.toHaveBeenCalled();
  });
});

describe('runWeeklyCoverageEmail', () => {
  it('sends once to Kes by default, even with nothing new', async () => {
    s.hasSnapshot.mockResolvedValue(true);
    s.claimWeeklySend.mockResolvedValue(true);
    const send = jest.fn().mockResolvedValue(undefined);
    const r = await runWeeklyCoverageEmail({ now: monday, env: {}, send });
    expect(r).toMatchObject({ ran: true, to: 'kes@colaberry.com', subject: 'Scheduled job coverage: nothing new this week' });
    expect(send).toHaveBeenCalledWith('kes@colaberry.com', expect.any(String), expect.stringContaining('https://enterprise.test/admin/system/operations'));
    expect(s.readHistory).toHaveBeenCalledWith('2026-12-21');
  });

  it('takes the day\'s snapshot first when it has not run yet', async () => {
    s.hasSnapshot.mockResolvedValue(false);
    s.claimWeeklySend.mockResolvedValue(true);
    const snapshot = jest.fn().mockResolvedValue({ written: true });
    await runWeeklyCoverageEmail({ now: monday, env: {}, send: jest.fn(), snapshot });
    expect(snapshot).toHaveBeenCalledWith(monday);
  });

  it('a second instance (or a rerun) sends nothing', async () => {
    s.hasSnapshot.mockResolvedValue(true);
    s.claimWeeklySend.mockResolvedValue(false);
    const send = jest.fn();
    expect(await runWeeklyCoverageEmail({ now: monday, env: {}, send })).toMatchObject({ ran: false, reason: 'already sent' });
    expect(send).not.toHaveBeenCalled();
  });

  it('a failed send gives the claim back and throws, so a rerun can send', async () => {
    s.hasSnapshot.mockResolvedValue(true);
    s.claimWeeklySend.mockResolvedValue(true);
    const send = jest.fn().mockRejectedValue(Object.assign(new Error('smtp'), { name: 'UpstreamUnavailable' }));
    await expect(runWeeklyCoverageEmail({ now: monday, env: {}, send })).rejects.toThrow('smtp');
    expect(s.releaseWeeklySend).toHaveBeenCalledWith('2026-12-28');
  });

  it('the kill switch stops it before any read or claim', async () => {
    const send = jest.fn();
    expect(await runWeeklyCoverageEmail({ now: monday, env: { FLEET_COVERAGE_WEEKLY_ENABLED: 'false' }, send })).toMatchObject({ ran: false, reason: 'disabled' });
    expect(s.claimWeeklySend).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('sends to the configured recipient when one is set', async () => {
    s.hasSnapshot.mockResolvedValue(true);
    s.claimWeeklySend.mockResolvedValue(true);
    const send = jest.fn();
    await runWeeklyCoverageEmail({ now: monday, env: { FLEET_COVERAGE_WEEKLY_TO: 'someone@colaberry.com' }, send });
    expect(send.mock.calls[0][0]).toBe('someone@colaberry.com');
  });
});
