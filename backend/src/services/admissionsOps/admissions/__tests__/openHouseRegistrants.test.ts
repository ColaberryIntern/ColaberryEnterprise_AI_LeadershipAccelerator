const mockQuery = jest.fn();
jest.mock('../../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
const mockReconcile = jest.fn();
jest.mock('../../../attendeeReconciliation', () => ({ reconcileOpenHouseAttendees: (...a: unknown[]) => mockReconcile(...a) }));

import { buildOpenHouseRegistrants, readLeadContacts } from '../openHouseRegistrants';

/** Board request a7cc9323: the Open House registrant list on the Admissions screen (both rosters, phones from leads). */
const NOW = new Date('2026-12-17T14:00:00.000Z');
const EVENT = { event_id: 'oh-1217', name: 'Open House', starts_at: '2026-12-18T00:00:00.000Z', rsvp_url: null };
const reg = (email: string, name: string | null, on_eventbrite: boolean | null) => ({
  email, name, source: 'landing', has_account: false, registered_at: '2026-12-10T15:00:00.000Z',
  reminded_24h: false, reminded_1h: false, on_eventbrite,
});
const rec = (over: Record<string, unknown> = {}) => ({
  event: EVENT,
  eventbrite: { status: 'ok', count: 2, only_on_eventbrite: ['eb@example.test'] },
  ours: { count: 2, registrants: [reg('ada@example.test', 'Ada Lane', true), reg('bo@example.test', '  ', false)] },
  summary: { distinct_people: 3, overlap: 1, only_in_our_funnel: 1 },
  ...over,
});
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('buildOpenHouseRegistrants', () => {
  it('lists both rosters once each, our form first, with phones and Eventbrite-only names from leads', async () => {
    mockReconcile.mockResolvedValue(rec());
    mockQuery.mockResolvedValue([
      { email: 'ada@example.test', name: 'Ada L.', phone: ' 555-0101 ' },
      { email: 'eb@example.test', name: 'Eve Brite', phone: '555-0303' },
    ]);
    const out = await buildOpenHouseRegistrants(NOW);
    expect(out.event).toEqual({ event_id: 'oh-1217', name: 'Open House', starts_at: EVENT.starts_at });
    expect(out.registrants).toEqual([
      { name: 'Ada Lane', email: 'ada@example.test', phone: '555-0101', registered_via: 'both', registered_at: '2026-12-10T15:00:00.000Z' },
      { name: null, email: 'bo@example.test', phone: null, registered_via: 'our_form', registered_at: '2026-12-10T15:00:00.000Z' },
      { name: 'Eve Brite', email: 'eb@example.test', phone: '555-0303', registered_via: 'eventbrite', registered_at: null },
    ]);
    expect(out.phones_status).toBe('ok');
    // one query, every address bound, none interpolated
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0][1].replacements.emails).toEqual(['ada@example.test', 'bo@example.test', 'eb@example.test']);
    expect(mockQuery.mock.calls[0][0]).not.toContain('example.test');
  });

  it('an Eventbrite outage still lists our own registrants and says the roster was not read', async () => {
    mockReconcile.mockResolvedValue(rec({ eventbrite: { status: 'unavailable', count: null, only_on_eventbrite: [] },
      ours: { count: 1, registrants: [reg('ada@example.test', 'Ada Lane', null)] } }));
    mockQuery.mockResolvedValue([]);
    const out = await buildOpenHouseRegistrants(NOW);
    expect(out.eventbrite_status).toBe('unavailable');
    expect(out.registrants).toHaveLength(1);
    expect(out.registrants[0].registered_via).toBe('our_form');
  });

  it('a failed lead lookup keeps the list, nulls the phones, says so, and logs no address', async () => {
    mockReconcile.mockResolvedValue(rec());
    mockQuery.mockRejectedValue(new TypeError('connection reset'));
    const out = await buildOpenHouseRegistrants(NOW);
    expect(out.phones_status).toBe('unavailable');
    expect(out.registrants.map((r) => r.phone)).toEqual([null, null, null]);
    const logged = errSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('open_house_registrant_phones_unavailable');
    expect(logged).not.toContain('@example.test');
  });

  it('no announced event is an empty list, not an error, and reads no leads', async () => {
    mockReconcile.mockResolvedValue(rec({ event: null, eventbrite: { status: 'not_configured', count: null, only_on_eventbrite: [] },
      ours: { count: 0, registrants: [] } }));
    const out = await buildOpenHouseRegistrants(NOW);
    expect(out).toMatchObject({ event: null, registrants: [], eventbrite_status: 'not_configured' });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('a failure in our own roster propagates (the route makes it a 500)', async () => {
    mockReconcile.mockRejectedValue(new Error('pg down'));
    await expect(buildOpenHouseRegistrants(NOW)).rejects.toThrow('pg down');
  });

  it('is read only and idempotent: the same inputs give the same list twice', async () => {
    mockReconcile.mockResolvedValue(rec());
    mockQuery.mockResolvedValue([{ email: 'ada@example.test', name: null, phone: '555-0101' }]);
    const a = await buildOpenHouseRegistrants(NOW);
    const b = await buildOpenHouseRegistrants(NOW);
    expect(b).toEqual(a);
    for (const call of mockQuery.mock.calls) expect(call[0]).toMatch(/^\s*SELECT/);
  });
});

describe('readLeadContacts', () => {
  it('skips the query for an empty list', async () => {
    expect((await readLeadContacts([])).size).toBe(0);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
