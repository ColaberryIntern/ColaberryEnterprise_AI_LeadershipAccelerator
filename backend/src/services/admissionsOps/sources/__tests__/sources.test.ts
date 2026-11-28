const upserts: Array<{ values: Record<string, unknown>; fields: string[] }> = [];
jest.mock('../../../../models/AdmissionsOpsSourceSyncState', () => ({
  __esModule: true,
  default: { upsert: jest.fn(async (values: Record<string, unknown>, opts: { fields: string[] }) => { upserts.push({ values, fields: opts.fields }); return [values, true]; }) },
}));

// The three live adapters (AO3.2) are tested in liveAdapters.test.ts; here they stand in as their fixtures so the
// registry test needs no database, settings or network.
jest.mock('../platformAdapter', () => ({ platformAdapter: jest.requireActual('../fixtureAdapters').FIXTURE_ADAPTERS.find((a: { id: string }) => a.id === 'app_colaberry') }));
jest.mock('../ghlAdapter', () => ({ ghlAdapter: jest.requireActual('../fixtureAdapters').FIXTURE_ADAPTERS.find((a: { id: string }) => a.id === 'ghl') }));
jest.mock('../paysimpleAdapter', () => ({ paysimpleAdapter: jest.requireActual('../fixtureAdapters').FIXTURE_ADAPTERS.find((a: { id: string }) => a.id === 'paysimple') }));

import { FIXTURE_ADAPTERS } from '../fixtureAdapters';
import { allSources, checkAllSources, checkAndRecord, guarded, source } from '../sourceRegistry';
import { SourceError, type SourceAdapter } from '../sourceTypes';

/** AO3.1 the eight fixture adapters, the registry, and the sync-state writer. */
let logSpy: jest.SpyInstance;
beforeEach(() => { upserts.length = 0; logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => logSpy.mockRestore());

describe('AO3.1 fixture adapters', () => {
  it('cover exactly the eight systems, each a fixture that never looks live', async () => {
    expect(FIXTURE_ADAPTERS.map((a) => a.id)).toEqual(['ghl', 'app_colaberry', 'retool', 'tfc', 'paysimple', 'gmail', 'zendesk', 'sheets']);
    for (const a of FIXTURE_ADAPTERS) {
      expect(a.connection).toBe('fixture');
      expect(await a.health()).toEqual({ status: 'not_connected', error_class: null });
      expect(await a.lastSyncedAt()).toBeNull();
    }
  });

  it('find a person by email (any case), phone (any format) or system id, and never by name', async () => {
    const app = FIXTURE_ADAPTERS.find((a) => a.id === 'app_colaberry')!;
    expect((await app.findPerson({ email: 'RENEE.OKAFOR@example.test' }))[0].system_id).toBe('app_colaberry-renee-okafor');
    expect((await app.findPerson({ phone: '(555) 010-0101' })).length).toBe(0); // missing country digit: no fuzzy match
    expect((await app.findPerson({ phone: '+1 555 010 0101' }))[0].display_name).toBe('Renee Okafor');
    expect((await app.findPerson({ systemId: 'app_colaberry-marcus-bell' }))[0].email).toBe('marcus.bell@example.test');
    expect(await app.findPerson({ email: 'Renee Okafor' })).toEqual([]);
  });

  it('each system answers only its own slice: four statuses come from four places, never derived', async () => {
    const facts = async (id: string, sid: string) => (await FIXTURE_ADAPTERS.find((a) => a.id === id)!.statusFacts(sid)).map((f) => `${f.kind}:${f.value}`);
    expect(await facts('app_colaberry', 'app_colaberry-renee-okafor')).toEqual(['academic:Active', 'placement:Not placed']);
    expect(await facts('tfc', 'tfc-renee-okafor')).toEqual(['contract:Cancelled by TFC']);
    expect(await facts('paysimple', 'paysimple-dana-whitfield')).toEqual(['financial:Payment failing']);
    expect(await facts('tfc', 'tfc-marcus-bell')).toEqual([]);
    expect(await facts('retool', 'anything')).toEqual([]);
  });

  it('history comes back stamped with its system', async () => {
    const h = await FIXTURE_ADAPTERS.find((a) => a.id === 'zendesk')!.history('zendesk-renee-okafor');
    expect(h).toEqual([expect.objectContaining({ system: 'zendesk', kind: 'ticket' })]);
  });
});

describe('AO3.1 registry and sync state', () => {
  it('every system is registered behind a guard; an unknown one is NotConnected', () => {
    expect(allSources()).toHaveLength(8);
    expect(source('tfc').adapter.id).toBe('tfc');
    expect(() => source('nope' as never)).toThrow(SourceError);
  });

  it('checkAll records one row per system, idempotent by primary key, as not_connected for fixtures', async () => {
    const now = new Date('2026-12-08T15:00:00Z');
    const recs = await checkAllSources(now);
    expect(recs.map((r) => r.status)).toEqual(Array(8).fill('not_connected'));
    expect(upserts).toHaveLength(8);
    expect(upserts.every((u) => !u.fields.includes('last_success_at'))).toBe(true);
    await checkAllSources(now);
    expect(new Set(upserts.map((u) => u.values.system)).size).toBe(8);
  });

  it('end to end: a system that hangs is recorded as down with TimeoutError, never a hang, keeping the last success', async () => {
    const hangs: SourceAdapter = { ...FIXTURE_ADAPTERS[0], connection: 'live', health: () => new Promise(() => undefined) };
    const rec = await checkAndRecord(guarded(hangs, { timeoutMs: 30, retries: 0, backoffMs: [1], failureThreshold: 5, cooldownMs: 1_000 }), new Date('2026-12-08T15:00:00Z'));
    expect(rec).toMatchObject({ status: 'down', error_class: 'TimeoutError' });
    expect(upserts[0].values).toMatchObject({ status: 'down', last_error_class: 'TimeoutError' });
    expect(upserts[0].fields).not.toContain('last_success_at');
    expect(upserts[0].values).not.toHaveProperty('last_success_at');
  });

  it('a live success sets the last success time; a failure keeps it and records the error class', async () => {
    const live = (impl: SourceAdapter['health']): SourceAdapter => ({ ...FIXTURE_ADAPTERS[0], connection: 'live', health: impl });
    const now = new Date('2026-12-08T15:00:00Z');
    await checkAndRecord(guarded(live(async () => ({ status: 'ok', error_class: null }))), now);
    expect(upserts[0].fields).toContain('last_success_at');
    expect(upserts[0].values).toMatchObject({ status: 'ok', last_success_at: now, connection: 'live' });
    const down = guarded(live(async () => { throw new SourceError('AuthError', 'token expired', 'ghl'); }),
      { timeoutMs: 50, retries: 0, backoffMs: [1], failureThreshold: 5, cooldownMs: 1_000 });
    const rec = await checkAndRecord(down, now);
    expect(rec).toMatchObject({ status: 'down', error_class: 'AuthError' });
    expect(upserts[1].fields).not.toContain('last_success_at');
    expect(upserts[1].values).toMatchObject({ status: 'down', last_error_class: 'AuthError' });
  });
});
