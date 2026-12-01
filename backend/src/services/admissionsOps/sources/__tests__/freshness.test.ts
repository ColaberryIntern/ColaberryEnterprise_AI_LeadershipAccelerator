const mockFindAll = jest.fn();
jest.mock('../../../../models/AdmissionsOpsSourceSyncState', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockFindAll(...a) } }));
let releaseCheck: () => void = () => undefined;
const mockCheckAll = jest.fn(() => new Promise<void>((resolve) => { releaseCheck = resolve; }));
jest.mock('../sourceRegistry', () => {
  const { FIXTURE_ADAPTERS } = jest.requireActual('../fixtureAdapters');
  const live = new Set(['app_colaberry', 'ghl', 'paysimple']);
  return {
    allSources: () => FIXTURE_ADAPTERS.map((a: { id: string }) => ({ adapter: { ...a, connection: live.has(a.id) ? 'live' : 'fixture' } })),
    checkAllSources: () => mockCheckAll(),
  };
});

import { CHECK_EVERY_MIN, STALE_AFTER_MIN, isDue, statusOf, toFreshness, type SyncRow } from '../freshness';
import { checkNow, checkRunning, readSystems } from '../freshnessService';

/** AO3.4: every freshness label comes from source_sync_state; down means down. */
// The real time, not a fixed one: checkNow() reads the real clock, so a fixed NOW made two tests fail once it was
// too far in the past (2026-12-01).
const NOW = new Date();
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);
const row = (status: SyncRow['status'], successMin: number | null, attemptMin: number | null = successMin, errorClass: string | null = null): SyncRow =>
  ({ status, last_success_at: successMin === null ? null : ago(successMin), last_attempt_at: attemptMin === null ? null : ago(attemptMin), last_error_class: errorClass });
const GHL = { id: 'ghl' as const, name: 'GHL', recordFor: 'Lead and opportunity status', connection: 'live' as const };

describe('AO3.4 freshness rule', () => {
  it('ok: a live system checked well inside its limit', () => {
    expect(toFreshness(GHL, row('ok', 3), NOW)).toMatchObject({ status: 'ok', synced_at: ago(3).toISOString(), error_class: null, stale_after_min: 60 });
  });
  it('stale: past the system\'s own limit, even though the last check said ok', () => {
    expect(statusOf('live', row('ok', 61), STALE_AFTER_MIN.ghl, NOW)).toBe('stale');
    expect(statusOf('live', row('ok', 59), STALE_AFTER_MIN.ghl, NOW)).toBe('ok');
    expect(statusOf('live', row('ok', 16), STALE_AFTER_MIN.app_colaberry, NOW)).toBe('stale');
  });
  it('down: a failed last check is down, and the last good pull still shows (never passed off as current)', () => {
    expect(toFreshness(GHL, row('down', 30, 1, 'TimeoutError'), NOW)).toMatchObject({ status: 'down', synced_at: ago(30).toISOString(), error_class: 'TimeoutError' });
  });
  it('never synced: no row, or no success yet, is stale with synced_at null', () => {
    expect(toFreshness(GHL, null, NOW)).toMatchObject({ status: 'stale', synced_at: null, last_checked_at: null });
    expect(toFreshness(GHL, row('down', null, 2, 'AuthError'), NOW)).toMatchObject({ status: 'down', synced_at: null });
  });
  it('a fixture is not connected whatever its row says, and Setup says what it needs', () => {
    const f = toFreshness({ ...GHL, id: 'zendesk', name: 'Zendesk', recordFor: 'Support tickets', connection: 'fixture' }, row('ok', 1), NOW);
    expect(f).toMatchObject({ status: 'not_connected', synced_at: null, agent_reads: 'Nothing yet' });
    expect(f.needed).toMatch(/Zendesk OAuth client with read scope/);
  });
  it('a live system is due a check when never checked or last checked more than five minutes ago; fixtures never', () => {
    expect(isDue('live', null, NOW)).toBe(true);
    expect(isDue('live', row('ok', CHECK_EVERY_MIN + 1), NOW)).toBe(true);
    expect(isDue('live', row('ok', 1), NOW)).toBe(false);
    expect(isDue('fixture', null, NOW)).toBe(false);
  });
});

describe('AO3.4 freshnessService', () => {
  beforeEach(() => { jest.clearAllMocks(); });
  const dbRow = (system: string, r: SyncRow) => ({ system, ...r });

  it('lists all eight systems with a true status, from the stored rows', async () => {
    mockFindAll.mockResolvedValue([dbRow('app_colaberry', row('ok', 2)), dbRow('ghl', row('down', 40, 1, 'UpstreamUnavailable')), dbRow('paysimple', row('ok', 90))]);
    const list = await readSystems(NOW);
    expect(list).toHaveLength(8);
    expect(Object.fromEntries(list.map((s) => [s.id, s.status]))).toEqual({
      ghl: 'down', app_colaberry: 'ok', retool: 'not_connected', tfc: 'not_connected', paysimple: 'stale', gmail: 'not_connected', zendesk: 'not_connected', sheets: 'not_connected',
    });
    releaseCheck();
    await new Promise((r) => setImmediate(r));
  });

  it('a due read starts ONE background check and returns at once; a second read joins it; Check now waits for it', async () => {
    mockFindAll.mockResolvedValue([]); // never checked: all live systems due
    const first = await readSystems(NOW);
    expect(first.find((s) => s.id === 'ghl')?.status).toBe('stale');
    expect(checkRunning()).toBe(true);
    await readSystems(NOW);
    expect(mockCheckAll).toHaveBeenCalledTimes(1);
    let done = false;
    const pending = checkNow().then(() => { done = true; });
    await new Promise((r) => setImmediate(r));
    expect(done).toBe(false);
    expect(mockCheckAll).toHaveBeenCalledTimes(1);
    mockFindAll.mockResolvedValue([dbRow('app_colaberry', row('ok', 0)), dbRow('ghl', row('ok', 0)), dbRow('paysimple', row('ok', 0))]);
    releaseCheck();
    await pending;
    expect(done).toBe(true);
    expect(checkRunning()).toBe(false);
  });

  it('nothing is due when every live system was checked recently: no check starts', async () => {
    mockFindAll.mockResolvedValue([dbRow('app_colaberry', row('ok', 1)), dbRow('ghl', row('ok', 1)), dbRow('paysimple', row('ok', 1))]);
    await readSystems(NOW);
    expect(mockCheckAll).not.toHaveBeenCalled();
  });

  it('a check that throws is logged with its class and clears, so the next read can start another', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockCheckAll.mockImplementationOnce(() => Promise.reject(new Error('db gone')));
    mockFindAll.mockResolvedValue([]);
    await readSystems(NOW);
    await new Promise((r) => setImmediate(r));
    expect(checkRunning()).toBe(false);
    expect(String(errSpy.mock.calls[0][0])).toContain('admissions_ops_source_check_failed');
    errSpy.mockRestore();
  });

  it('a failed read of the table throws (the route turns it into a 500)', async () => {
    mockFindAll.mockRejectedValue(new Error('connection refused'));
    await expect(readSystems(NOW)).rejects.toThrow('connection refused');
  });
});
