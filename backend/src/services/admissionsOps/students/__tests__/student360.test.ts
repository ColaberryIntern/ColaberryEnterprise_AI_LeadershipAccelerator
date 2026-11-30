const mockLinks = jest.fn();
jest.mock('../../../../models/AdmissionsOpsIdentityLink', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockLinks(...a) } }));
const mockSystems = jest.fn();
jest.mock('../../sources/freshnessService', () => ({ readSystems: (...a: unknown[]) => mockSystems(...a) }));
// Every system answers from its fixture; mockLiveIds says which count as connected (the real registry keeps fixtures
// "not connected"). The fixture people are Renee Okafor, Marcus Bell and Dana Whitfield.
let mockLiveIds = new Set<string>();
jest.mock('../../sources/sourceRegistry', () => {
  const { FIXTURE_ADAPTERS } = jest.requireActual('../../sources/fixtureAdapters');
  const { guarded } = jest.requireActual('../../sources/sourceRegistry');
  return { allSources: () => FIXTURE_ADAPTERS.map((a: { id: string }) => guarded({ ...a, connection: mockLiveIds.has(a.id) ? 'live' : 'fixture' }, { timeoutMs: 1000, retries: 0, backoffMs: [], failureThreshold: 99, cooldownMs: 1 })) };
});

import { buildCard, buildLead, mergeHistory, verifiedAndUnknown, type SystemRead } from '../student360Assemble';
import { buildStudent360 } from '../student360';
import { Student360Params, Student360Payload } from '../student360Schema';
import { SourceError } from '../../sources/sourceTypes';
import { FIXTURE_ADAPTERS } from '../../sources/fixtureAdapters';

const NOW = new Date('2026-11-29T15:00:00.000Z');
const SYNC = '2026-11-29T14:55:00.000Z';
const RENEE = 'app_colaberry-renee-okafor';
const link = (system: string, system_id: string, status = 'linked', match_method = 'email', reason: string | null = null) =>
  ({ id: `l-${system}`, enterprise_ref: RENEE, system, system_id, status, match_method, confidence: status === 'linked' ? 'high' : 'low', reason, decided_at: null });
const adapter = (id: string) => FIXTURE_ADAPTERS.find((a) => a.id === id)!;
let warn: jest.SpyInstance;

beforeEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockLiveIds = new Set(['app_colaberry', 'ghl', 'tfc', 'paysimple', 'gmail', 'zendesk']); // retool, sheets stay not connected
  mockSystems.mockResolvedValue(['app_colaberry', 'ghl', 'tfc', 'paysimple', 'gmail', 'zendesk'].map((id) => ({ id, synced_at: SYNC })));
  mockLinks.mockResolvedValue([link('ghl', 'ghl-renee-okafor'), link('tfc', 'tfc-renee-okafor', 'linked', 'system_id'), link('gmail', 'gmail-renee-okafor'),
    link('zendesk', 'zendesk-renee-okafor', 'needs_review', 'name', 'same name, different email: possible duplicate')]);
});

const read = (system: SystemRead['system'], state: SystemRead['state'], extra: Partial<SystemRead> = {}): SystemRead =>
  ({ system, name: system, state, error_class: null, record_ids: [], match: null, facts: [], events: [], synced_at: null, ...extra });

describe('AO4.2 status cards: one per source state, none derived from another', () => {
  it.each([
    ['down', read('tfc', 'down', { error_class: 'TimeoutError', synced_at: SYNC }), 'down', /did not answer \(TimeoutError\)/],
    ['not connected', read('tfc', 'not_connected'), 'not_connected', /not connected/],
    ['not linked', read('tfc', 'not_linked'), 'not_linked', /No tfc record is linked/],
    ['read, holds nothing', read('tfc', 'ok', { record_ids: ['t1'] }), 'not_recorded', /records no contract status/],
  ] as const)('contract source %s', (_l, tfc, state, note) => {
    const c = buildCard('contract', [tfc]);
    expect(c).toMatchObject({ state, source: 'tfc', facts: [] });
    expect(c.note).toMatch(note);
    if (state === 'down') expect(c.synced_at).toBe(SYNC); // a down card still shows the last good sync
  });
  it('known: the fact as the system states it, with its source and that system\'s sync time', () => {
    const tfc = read('tfc', 'ok', { synced_at: SYNC, facts: [{ system: 'tfc', kind: 'contract', value: 'Cancelled by TFC', detail: null, as_of: SYNC }] });
    expect(buildCard('contract', [tfc])).toMatchObject({ state: 'known', source: 'tfc', synced_at: SYNC, facts: [{ value: 'Cancelled by TFC' }] });
  });
  it('a card reads only its own kind: changing the contract never changes the academic card', () => {
    const app = read('app_colaberry', 'ok', { facts: [{ system: 'app_colaberry', kind: 'academic', value: 'Active', detail: null, as_of: SYNC }] });
    const cancelled = read('tfc', 'ok', { facts: [{ system: 'tfc', kind: 'contract', value: 'Cancelled', detail: null, as_of: SYNC }] });
    const active = read('tfc', 'ok', { facts: [{ system: 'tfc', kind: 'contract', value: 'Active', detail: null, as_of: SYNC }] });
    expect(buildCard('academic', [app, cancelled])).toEqual(buildCard('academic', [app, active]));
    expect(buildCard('academic', [app, cancelled]).facts[0].value).toBe('Active');
    expect(buildCard('contract', [app, cancelled]).facts[0].value).toBe('Cancelled');
  });
});

describe('AO4.2 history and the not-known panel', () => {
  it('one history across systems, newest first; an event with no readable time is left out', () => {
    const h = mergeHistory([
      read('gmail', 'ok', { events: [{ system: 'gmail', at: '2026-11-12T18:20:00.000Z', kind: 'email', summary: 'e', ref: null }] }),
      read('tfc', 'ok', { events: [{ system: 'tfc', at: '2026-11-20T10:00:00Z', kind: 'contract', summary: 'c', ref: null }, { system: 'tfc', at: 'not a date', kind: 'x', summary: 'bad', ref: null }] }),
    ]);
    expect(h.map((e) => e.system)).toEqual(['tfc', 'gmail']);
    expect(h.some((e) => e.summary === 'bad')).toBe(false);
  });
  it('every system appears once: verified when read, otherwise not known with why', () => {
    const r = verifiedAndUnknown([read('app_colaberry', 'ok', { record_ids: ['a'] }), read('tfc', 'down', { error_class: 'AuthError' }), read('ghl', 'not_linked'), read('retool', 'not_connected')]);
    expect(r.verified.map((v) => v.system)).toEqual(['app_colaberry']);
    expect(r.not_known.map((n) => [n.system, n.state])).toEqual([['tfc', 'down'], ['ghl', 'not_linked'], ['retool', 'not_connected']]);
    expect(r.not_known[0].text).toContain('AuthError');
  });
});

describe('AO10.1 the lead line from GHL', () => {
  const ghlRead = (over: Partial<SystemRead>): SystemRead => ({ system: 'ghl', name: 'GHL', state: 'ok', error_class: null, record_ids: ['g1'], match: 'matched on email', facts: [], events: [], synced_at: null, ...over });
  const PULLED = '2026-11-30T12:00:00.000Z';
  it('the GHL lead fact reaches the payload with when GHL set it and when it was pulled', () => {
    const lead = buildLead([ghlRead({ facts: [{ system: 'ghl', kind: 'lead', value: 'Admissions Pipeline: Warm Leads', detail: 'Tags: open-house', as_of: '2026-11-20T15:00:00Z' }] })], PULLED);
    expect(lead).toEqual({ state: 'known', system: 'ghl', value: 'Admissions Pipeline: Warm Leads', detail: 'Tags: open-house', changed_at: '2026-11-20T15:00:00.000Z', pulled_at: PULLED, note: null });
    expect(buildLead([ghlRead({ facts: [{ system: 'ghl', kind: 'lead', value: 'In GHL, no opportunity', detail: null, as_of: PULLED }] })], PULLED)).toMatchObject({ state: 'known', value: 'In GHL, no opportunity' });
    expect(buildLead([ghlRead({ facts: [{ system: 'ghl', kind: 'lead', value: 'In GHL', detail: 'Stage not read: GHL did not answer (UpstreamUnavailable)', as_of: PULLED }] })], PULLED))
      .toMatchObject({ value: 'In GHL', detail: 'Stage not read: GHL did not answer (UpstreamUnavailable)' });
  });
  it('without a lead fact it says why, from the GHL read: down, not linked, read with nothing, not connected', () => {
    expect(buildLead([ghlRead({ state: 'down', error_class: 'TimeoutError' })], PULLED)).toEqual({ state: 'down', system: 'ghl', value: null, detail: null, changed_at: null, pulled_at: null, note: 'GHL did not answer (TimeoutError), so the lead stage is not known right now.' });
    expect(buildLead([ghlRead({ state: 'not_linked' })], PULLED).state).toBe('not_linked');
    expect(buildLead([ghlRead({})], PULLED).state).toBe('not_recorded');
    expect(buildLead([], PULLED).state).toBe('not_connected');
  });
  it('a lead fact never lands in one of the four cards (they stay separate)', () => {
    const reads = [ghlRead({ facts: [{ system: 'ghl', kind: 'lead', value: 'Admissions Pipeline: Customer (won)', detail: null, as_of: PULLED }] })];
    expect((['academic', 'contract', 'financial', 'placement'] as const).every((k) => buildCard(k, reads).facts.length === 0)).toBe(true);
  });
});

describe('AO4.2 buildStudent360 against the adapters', () => {
  it('reads each system through its CONFIRMED link only; the payload passes its contract', async () => {
    const pay = jest.spyOn(adapter('paysimple'), 'statusFacts');
    const zen = jest.spyOn(adapter('zendesk'), 'statusFacts');
    const r = (await buildStudent360(RENEE, NOW))!;
    expect(Student360Payload.safeParse(r).success).toBe(true);
    expect(r.lead.system).toBe('ghl');
    expect(r.sample).toBe(false);
    expect(r.identity).toMatchObject({ name: 'Renee Okafor', email: 'renee.okafor@example.test' });
    expect(r.cards.academic).toMatchObject({ state: 'known', source: 'app_colaberry', synced_at: SYNC, facts: [{ value: 'Active' }] });
    expect(r.cards.contract).toMatchObject({ state: 'known', source: 'tfc', facts: [{ value: 'Cancelled by TFC' }] });
    expect(r.cards.financial).toMatchObject({ state: 'not_linked', source: 'paysimple' });
    expect(r.cards.placement).toMatchObject({ state: 'known', facts: [{ value: 'Not placed' }] });
    expect(pay).not.toHaveBeenCalled(); // no PaySimple link, so PaySimple is never asked about an id it did not give us
    expect(zen).not.toHaveBeenCalled(); // a needs_review candidate is not read as the student's record
    expect(new Set(r.history.map((e) => e.system))).toEqual(new Set(['tfc', 'app_colaberry', 'gmail', 'ghl']));
    expect(r.not_known.map((n) => n.system).sort()).toEqual(['paysimple', 'retool', 'sheets', 'zendesk']);
    expect(r.open_items).toEqual([expect.objectContaining({ kind: 'identity_review', system: 'zendesk' })]);
    // AO4.4: each link carries its id, so a person can confirm or reject the queued one from Student 360
    expect(r.identity.links.find((l) => l.system === 'zendesk')).toMatchObject({ id: 'l-zendesk', status: 'needs_review' });
    expect(mockLinks.mock.calls[0][0].where).toEqual({ enterprise_ref: RENEE });
  });

  it('a source that is down shows its card as down with the last good sync, is logged, and is an open item', async () => {
    jest.spyOn(adapter('tfc'), 'statusFacts').mockRejectedValue(new SourceError('TimeoutError', 'slow', 'tfc'));
    const r = (await buildStudent360(RENEE, NOW))!;
    expect(r.cards.contract).toMatchObject({ state: 'down', source: 'tfc', synced_at: SYNC, facts: [] });
    expect(r.cards.academic.state).toBe('known'); // the others still answer
    expect(r.systems.find((s) => s.system === 'tfc')).toMatchObject({ state: 'down', error_class: 'TimeoutError' });
    expect(r.open_items.some((o) => o.kind === 'source_down' && o.system === 'tfc')).toBe(true);
    expect(warn.mock.calls.map((c) => String(c[0])).join()).toContain('admissions_ops_360_system_failed');
  });

  it('app.colaberry down: the page still renders from the links, with academic shown as down', async () => {
    jest.spyOn(adapter('app_colaberry'), 'findPerson').mockRejectedValue(new SourceError('UpstreamUnavailable', 'x', 'app_colaberry'));
    const r = (await buildStudent360(RENEE, NOW))!;
    expect(r.cards.academic.state).toBe('down');
    expect(r.cards.contract.state).toBe('known');
    expect(r.identity.name).toBe(RENEE);
  });

  it('an unknown student is null (404); a fixture is never read as a real student', async () => {
    expect(await buildStudent360('app_colaberry-nobody', NOW)).toBeNull();
    mockLiveIds = new Set(['ghl']);
    expect(await buildStudent360(RENEE, NOW)).toBeNull();
  });

  it('freshness failing leaves sync times empty rather than failing the page', async () => {
    mockSystems.mockRejectedValue(new Error('db'));
    const r = (await buildStudent360(RENEE, NOW))!;
    expect(r.cards.academic).toMatchObject({ state: 'known', synced_at: null });
  });

  it('is deterministic: the same reads give the same payload', async () => {
    expect(await buildStudent360(RENEE, NOW)).toEqual(await buildStudent360(RENEE, NOW));
  });
});

describe('AO4.2 sample students', () => {
  it('a sample person shows the same statuses as the Students list, labelled sample', async () => {
    const r = (await buildStudent360('sample-renee-okafor', NOW))!;
    expect(Student360Payload.safeParse(r).success).toBe(true);
    expect(r.sample).toBe(true);
    expect(r.cards.academic).toMatchObject({ state: 'sample', source: 'app_colaberry', facts: [{ value: 'Active in IPBC' }] });
    expect(r.cards.contract).toMatchObject({ state: 'sample', source: 'tfc', facts: [{ value: 'Cancelled' }] });
    expect(r.open_items[0].text).toBe('Contract and academics disagree');
    expect(mockLinks).not.toHaveBeenCalled();
  });
  it('a status no system records for the programme is not applicable; an unknown sample is null', async () => {
    expect((await buildStudent360('sample-marcus-bell', NOW))!.cards.placement).toMatchObject({ state: 'not_applicable', source: null });
    expect(await buildStudent360('sample-nobody', NOW)).toBeNull();
  });
  it('the ref in a URL is letters, digits and dashes only', () => {
    for (const ref of ['../etc', "x' OR 1=1", 'a b', '', 'x'.repeat(65)]) expect(Student360Params.safeParse({ ref }).success).toBe(false);
    expect(Student360Params.safeParse({ ref: '11111111-1111-4111-8111-111111111111' }).success).toBe(true);
  });
});
