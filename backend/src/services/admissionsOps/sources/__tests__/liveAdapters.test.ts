// AO3.2 the three live adapters: read only, exact matching, classified failures, no card or bank data out.
const mockSetting = jest.fn();
jest.mock('../../../settingsService', () => ({ getSetting: (...a: unknown[]) => mockSetting(...a) }));
const enrollment = { findAll: jest.fn(), findByPk: jest.fn(), create: jest.fn(), update: jest.fn(), destroy: jest.fn(), upsert: jest.fn(), bulkCreate: jest.fn() };
jest.mock('../../../../models/Enrollment', () => ({ __esModule: true, default: enrollment }));
const mockQuery = jest.fn();
jest.mock('../../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
jest.mock('../../../paysimpleService', () => {
  class PaySimpleError extends Error { constructor(m: string, readonly errorClass: string) { super(m); } }
  return { PaySimpleError, apiRequest: jest.fn() };
});

import { makeGhlAdapter } from '../ghlAdapter';
import { makePaysimpleAdapter } from '../paysimpleAdapter';
import { platformAdapter } from '../platformAdapter';
import { PaySimpleError } from '../../../paysimpleService';

/**
 * API v2 (Dec 7): a GHL credential is a PAIR, so the default stub answers per key rather than
 * returning one value for everything. A blanket value would also have answered `ghl_v2_version`,
 * quietly sending a nonsense Version header that the real API rejects with a 400.
 */
const V2_SETTINGS: Record<string, unknown> = {
  ghl_v2_token_school_of_data_analytics: 'soda-token',
  ghl_v2_location_school_of_data_analytics: 'soda-location',
};
beforeEach(() => {
  jest.clearAllMocks();
  mockSetting.mockImplementation(async (k: string) => V2_SETTINGS[k]);
});

/**
 * The v2 transport reads `text()` and then parses, so a stub that only offers `json()` looks
 * like an empty body. Both are provided, and they agree.
 */
const json = (body: unknown, status = 200) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
  text: async () => JSON.stringify(body),
}) as unknown as Response;

describe('AO3.2 GHL adapter', () => {
  const calls: Array<{ url: string; method: string }> = [];
  const fakeFetch = (resp: Response) => jest.fn(async (url: string, init: RequestInit) => { calls.push({ url, method: init.method ?? 'GET' }); return resp; }) as unknown as typeof fetch;
  beforeEach(() => { calls.length = 0; });

  it('finds by exact email only, rejecting GHL fuzzy matches; every request is a GET', async () => {
    const ghl = makeGhlAdapter(fakeFetch(json({ contacts: [
      { id: 'c1abcdef', email: 'renee.okafor@example.test', firstName: 'Renee', lastName: 'Okafor' },
      { id: 'c2abcdef', email: 'renee.okafor2@example.test' },
    ] })));
    const found = await ghl.findPerson({ email: 'Renee.Okafor@example.test' });
    expect(found).toEqual([{ system: 'ghl', system_id: 'c1abcdef', email: 'renee.okafor@example.test', phone: null, display_name: 'Renee Okafor' }]);
    expect(await ghl.findPerson({ email: 'Renee Okafor' })).toEqual([]);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('matches a phone on its last ten digits and refuses short numbers', async () => {
    const ghl = makeGhlAdapter(fakeFetch(json({ contacts: [{ id: 'c3abcdef', phone: '+1 (555) 010-0101' }, { id: 'c4abcdef', phone: '+15550100999' }] })));
    expect((await ghl.findPerson({ phone: '5550100101' })).map((r) => r.system_id)).toEqual(['c3abcdef']);
    expect(await ghl.findPerson({ phone: '0101' })).toEqual([]);
  });

  it('classifies failures: 401 AuthError, 500 UpstreamUnavailable, non-JSON ContractViolation, no key NotConnected', async () => {
    await expect(makeGhlAdapter(fakeFetch(json({}, 401))).health()).rejects.toMatchObject({ error_class: 'AuthError' });
    await expect(makeGhlAdapter(fakeFetch(json({}, 503))).health()).rejects.toMatchObject({ error_class: 'UpstreamUnavailable' });
    // v2 reads text() then parses, so "not JSON" is a body that is not JSON - an edge-proxy
    // HTML error page is the real-world case - rather than a json() that throws.
    const notJson = { status: 200, ok: true, text: async () => '<html>502 Bad Gateway</html>', json: async () => { throw new SyntaxError('x'); } } as unknown as Response;
    await expect(makeGhlAdapter(fakeFetch(notJson)).health()).rejects.toMatchObject({ error_class: 'ContractViolation' });
    await expect(makeGhlAdapter(fakeFetch(json({ nope: 1 }))).health()).rejects.toMatchObject({ error_class: 'ContractViolation' });
    mockSetting.mockImplementation(async () => null);
    await expect(makeGhlAdapter(fakeFetch(json({ contacts: [] }))).health()).rejects.toMatchObject({ error_class: 'NotConnected' });
  });

  it('a contact that is gone (404 on the single-contact read) is not found, not a broken contract', async () => {
    const ghl = makeGhlAdapter(fakeFetch(json({ message: 'not found' }, 404)));
    expect(await ghl.findPerson({ systemId: 'c9abcdef' })).toEqual([]);
    expect(await ghl.statusFacts('c9abcdef')).toEqual([]);
  });

  it('a 404 from the list or search endpoint is an outage: health is down, search fails loud (never "nobody")', async () => {
    const ghl = makeGhlAdapter(fakeFetch(json({ message: 'moved' }, 404)));
    await expect(ghl.health()).rejects.toMatchObject({ error_class: 'UpstreamUnavailable' });
    await expect(ghl.findPerson({ email: 'renee.okafor@example.test' })).rejects.toMatchObject({ error_class: 'UpstreamUnavailable' });
    await expect(ghl.findPerson({ phone: '+1 555 010 0101' })).rejects.toMatchObject({ error_class: 'UpstreamUnavailable' });
  });

  /**
   * The premise of this test CHANGED with v2 and the change is an improvement, so the test now
   * pins the new behaviour rather than the old sentence.
   *
   * Under v1 the stage could only be found by searching opportunities by the contact's EMAIL, so
   * a contact with no email in GHL had its stage reported as "not read" forever. v2 filters
   * `/opportunities/search` by `contactId`, so the email is no longer needed and this group gets
   * its stage read like anyone else. What is still pinned is the part that matters: when the
   * stage genuinely cannot be read, the fact says so in words and NEVER guesses a stage.
   */
  it('a contact with no email now gets its stage read, by contact id rather than email', async () => {
    const byUrl = (u: string) => {
      if (u.includes('/contacts/c1abcdef')) return json({ contact: { id: 'c1abcdef', tags: ['ai-member', 'open-house'] } });
      if (u.includes('/opportunities/pipelines')) return json({ pipelines: [{ id: 'p1', name: 'Admissions Pipeline', stages: [{ id: 's1', name: 'Application Started' }] }] });
      if (u.includes('/opportunities/search')) return json({ opportunities: [{ id: 'o1', pipelineId: 'p1', pipelineStageId: 's1', status: 'open', contactId: 'c1abcdef', updatedAt: '2026-12-01T10:00:00Z' }] });
      return json({});
    };
    const f = jest.fn(async (url: string, init: RequestInit) => { calls.push({ url, method: init.method ?? 'GET' }); return byUrl(String(url)); }) as unknown as typeof fetch;
    const ghl = makeGhlAdapter(f);
    const [fact] = await ghl.statusFacts('c1abcdef');
    expect(fact).toMatchObject({ system: 'ghl', kind: 'lead', value: 'Admissions Pipeline: Application Started', detail: 'Tags: ai-member, open-house' });
    // The search is by contact id. No email is sent, because this contact has none.
    expect(calls.some((c) => c.url.includes('contactId=c1abcdef'))).toBe(true);
    expect(calls.some((c) => c.url.includes('email='))).toBe(false);
    expect(await ghl.statusFacts('bad id!')).toEqual([]);
  });

  it('a stage that cannot be read is NAMED as unread, never guessed', async () => {
    // The contact reads fine; the opportunity search answers with a body that is not usable.
    const byUrl = (u: string) => (u.includes('/contacts/c1abcdef')
      ? json({ contact: { id: 'c1abcdef', tags: ['ai-member', 'open-house'] } })
      : json({ nope: 1 }));
    const f = jest.fn(async (url: string, init: RequestInit) => { calls.push({ url, method: init.method ?? 'GET' }); return byUrl(String(url)); }) as unknown as typeof fetch;
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const [fact] = await makeGhlAdapter(f).statusFacts('c1abcdef');
    expect(fact).toMatchObject({
      system: 'ghl', kind: 'lead', value: 'In GHL',
      detail: 'Stage not read: GHL answered with something that could not be used (ContractViolation). Tags: ai-member, open-house',
    });
  });

  it('AO10.1: reads the School of Data Analytics credential only; the default Agent Cory AI account is never a fallback', async () => {
    // Only the DEFAULT account is provisioned. Reading it would show the wrong person's status
    // as if it were right, so the answer is Not connected and no request is made at all.
    mockSetting.mockImplementation(async (k: string) =>
      ({ ghl_v2_token: 'agent-cory-token', ghl_v2_location: 'agent-cory-location' } as Record<string, unknown>)[k]
    );
    await expect(makeGhlAdapter(fakeFetch(json({ contacts: [] }))).health()).rejects.toMatchObject({ error_class: 'NotConnected' });
    expect(calls).toHaveLength(0);

    // Half provisioned is also Not connected, and is a v2-only failure mode: a Private
    // Integration Token names no sub-account, so a token without a location cannot address one.
    mockSetting.mockImplementation(async (k: string) =>
      ({ ghl_v2_token_school_of_data_analytics: 'soda-token', ghl_v2_token: 'agent-cory-token', ghl_v2_location: 'agent-cory-location' } as Record<string, unknown>)[k]
    );
    await expect(makeGhlAdapter(fakeFetch(json({ contacts: [] }))).health()).rejects.toMatchObject({ error_class: 'NotConnected' });
    expect(calls).toHaveLength(0);

    // Fully provisioned: the School token authenticates, and the School location is the one in
    // the query, so a query naming one location can never be sent with another's token.
    mockSetting.mockImplementation(async (k: string) =>
      ({
        ghl_v2_token_school_of_data_analytics: 'soda-token',
        ghl_v2_location_school_of_data_analytics: 'soda-location',
        ghl_v2_token: 'agent-cory-token',
        ghl_v2_location: 'agent-cory-location',
      } as Record<string, unknown>)[k]
    );
    const seen: string[] = [];
    const urls: string[] = [];
    const f = jest.fn(async (u: string, init: RequestInit) => {
      seen.push(String((init.headers as Record<string, string>).Authorization));
      urls.push(String(u));
      return json({ contacts: [] });
    }) as unknown as typeof fetch;
    await makeGhlAdapter(f).health();
    expect(seen).toEqual(['Bearer soda-token']);
    expect(urls.every((u) => u.includes('locationId=soda-location'))).toBe(true);
    expect(urls.some((u) => u.includes('agent-cory'))).toBe(false);
  });
});

describe('AO3.2 PaySimple adapter', () => {
  const request = jest.fn();
  const ps = makePaysimpleAdapter(request as never, () => true);
  const PAYMENT = { Id: 9, Status: 'Failed', Amount: 199, CustomerId: 42, PaymentDate: '2026-11-26T12:00:00Z', FailureData: { Code: 'x' }, ProviderAuthCode: 'R01' };

  it('every request is a GET', async () => {
    request.mockResolvedValue([{ Id: 42, Email: 'dana.whitfield@example.test', FirstName: 'Dana', LastName: 'Whitfield' }]);
    await ps.findPerson({ email: 'dana.whitfield@example.test' });
    request.mockResolvedValue([PAYMENT]);
    await ps.statusFacts('42');
    await ps.history('42');
    expect(request.mock.calls.every((c) => c[0] === 'GET')).toBe(true);
  });

  it('keeps the exact-email guard (PaySimple may ignore the filter) and never guesses by phone', async () => {
    request.mockResolvedValue([{ Id: 1, Email: 'someone.else@example.test' }, { Id: 42, Email: 'Dana.Whitfield@example.test' }]);
    expect((await ps.findPerson({ email: 'dana.whitfield@example.test' })).map((r) => r.system_id)).toEqual(['42']);
    expect(await ps.findPerson({ phone: '+15550100103' })).toEqual([]);
  });

  /** Answers by path: payments, schedules (wrapped in Response, as PaySimple sometimes does), or customers. */
  const route = (payments: unknown[], schedules: unknown[]) => request.mockImplementation(async (_m: string, path: string) =>
    (path.startsWith('/v4/recurringpayment') ? { Response: schedules } : path.startsWith('/v4/payment') ? payments : []));
  const SCHED = { Id: 5, CustomerId: 42, ScheduleStatus: 'Active', PaymentAmount: 199, AccountId: 777, BillingFrequency: 'Monthly' };

  it('reports the latest payment and every schedule; nothing card-, bank- or account-shaped leaves the adapter', async () => {
    route([PAYMENT, { ...PAYMENT, Id: 10, CustomerId: 7 }], [SCHED, { ...SCHED, Id: 6, CustomerId: 99 }]);
    const facts = await ps.statusFacts('42');
    expect(facts.map((f) => [f.kind, f.value])).toEqual([['financial', 'Payment failing'], ['financial', 'Recurring schedule active']]);
    const out = JSON.stringify([facts, await ps.history('42')]);
    expect(out).not.toMatch(/FailureData|ProviderAuthCode|R01|CardNumber|AccountId|777|Account/);
    expect(await ps.history('42')).toHaveLength(1);
    expect(request.mock.calls.every((c) => c[0] === 'GET')).toBe(true);
    expect(request.mock.calls.some((c) => String(c[1]).startsWith('/v4/recurringpayment'))).toBe(true);
  });

  it('a suspended schedule is stated as suspended', async () => {
    route([PAYMENT], [{ ...SCHED, ScheduleStatus: 'Suspended' }]);
    expect((await ps.statusFacts('42')).map((f) => f.value)).toContain('Recurring schedule suspended');
  });

  it('says so explicitly when no payment falls in the window or no schedule exists (never an empty answer)', async () => {
    route([{ ...PAYMENT, CustomerId: 7 }], []);
    const facts = await ps.statusFacts('42');
    expect(facts.map((f) => f.value)).toEqual(['No recent payment found', 'No recurring schedule']);
    expect(facts[0].detail).toMatch(/newest 600 account payments; older payments were not read/);
  });

  it('a schedule list that is not a list is a ContractViolation', async () => {
    request.mockImplementation(async (_m: string, path: string) => (path.startsWith('/v4/recurringpayment') ? { Response: 'nope' } : []));
    await expect(ps.statusFacts('42')).rejects.toMatchObject({ error_class: 'ContractViolation' });
  });

  it('maps PaySimple error classes and refuses when not configured', async () => {
    request.mockRejectedValue(new (PaySimpleError as unknown as new (m: string, c: string) => Error)('x', 'AuthError'));
    await expect(ps.health()).rejects.toMatchObject({ error_class: 'AuthError' });
    request.mockRejectedValue(new (PaySimpleError as unknown as new (m: string, c: string) => Error)('x', 'RateLimitError'));
    await expect(ps.health()).rejects.toMatchObject({ error_class: 'UpstreamUnavailable' });
    request.mockResolvedValue({ not: 'a list' });
    await expect(ps.findPerson({ email: 'a@example.test' })).rejects.toMatchObject({ error_class: 'ContractViolation' });
    await expect(makePaysimpleAdapter(request as never, () => false).health()).rejects.toMatchObject({ error_class: 'NotConnected' });
  });
});

describe('AO3.2 platform adapter', () => {
  const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });

  it('reads only: no create, update, destroy, upsert or bulkCreate is ever called', async () => {
    enrollment.findAll.mockResolvedValue([row({ id: '11111111-1111-4111-8111-111111111111', email: 'a@example.test', status: 'active' })]);
    enrollment.findByPk.mockResolvedValue(row({ id: 'x', status: 'withdrawn', cohort_id: null, enrolled_at: '2026-10-01T15:00:00Z' }));
    mockQuery.mockResolvedValue([[{ '?column?': 1 }]]);
    await platformAdapter.health();
    await platformAdapter.findPerson({ email: 'a@example.test' });
    await platformAdapter.findPerson({ phone: '+1 555 010 0101' });
    await platformAdapter.statusFacts('11111111-1111-4111-8111-111111111111');
    await platformAdapter.history('11111111-1111-4111-8111-111111111111');
    for (const m of ['create', 'update', 'destroy', 'upsert', 'bulkCreate'] as const) expect(enrollment[m]).not.toHaveBeenCalled();
  });

  it('matches email exactly through lower(), never LIKE, so wildcards cannot widen it; a name is not a key', async () => {
    enrollment.findAll.mockResolvedValue([]);
    await platformAdapter.findPerson({ email: '%@example.test' });
    const where = JSON.stringify(enrollment.findAll.mock.calls[0][0].where);
    expect(where).toMatch(/lower/);
    expect(where).not.toMatch(/iLike|like/i);
    expect(await platformAdapter.findPerson({ email: 'Renee Okafor' })).toEqual([]);
    expect(await platformAdapter.findPerson({ systemId: 'not-a-uuid' })).toEqual([]);
  });

  it('answers academic status only (withdrawn stays withdrawn; nothing about money or contracts)', async () => {
    enrollment.findByPk.mockResolvedValue(row({ status: 'withdrawn', cohort_id: null, enrollment_type: 'standard' }));
    const facts = await platformAdapter.statusFacts('11111111-1111-4111-8111-111111111111');
    expect(facts.map((f) => [f.kind, f.value])).toEqual([['academic', 'Withdrawn']]);
  });

  it('states activation from portal access (paid but not activated is visible)', async () => {
    enrollment.findByPk.mockResolvedValue(row({ status: 'active', cohort_id: null, enrollment_type: 'standard', portal_enabled: false }));
    const [f] = await platformAdapter.statusFacts('11111111-1111-4111-8111-111111111111');
    expect(f.detail).toBe('No cohort assigned; Portal access off (not activated)');
  });

  it('AO3.3 linkedIds returns the stored PaySimple customer id only when it is a real id', async () => {
    enrollment.findByPk.mockResolvedValue(row({ id: 'x', paysimple_customer_id: '4242' }));
    expect(await platformAdapter.linkedIds!('11111111-1111-4111-8111-111111111111')).toEqual({ paysimple: '4242' });
    enrollment.findByPk.mockResolvedValue(row({ id: 'x', paysimple_customer_id: 'n/a' }));
    expect(await platformAdapter.linkedIds!('11111111-1111-4111-8111-111111111111')).toEqual({});
    enrollment.findByPk.mockResolvedValue(row({ id: 'x', paysimple_customer_id: null }));
    expect(await platformAdapter.linkedIds!('11111111-1111-4111-8111-111111111111')).toEqual({});
  });

  it('AO3.3 sameName finds OTHER records with the exact name (never itself), reads only, and skips short names', async () => {
    const ME = '11111111-1111-4111-8111-111111111111';
    const OTHER = '22222222-2222-4222-8222-222222222222';
    enrollment.findByPk.mockResolvedValue(row({ id: ME, full_name: '  Renee Okafor ' }));
    enrollment.findAll.mockResolvedValue([row({ id: ME, full_name: 'Renee Okafor' }), row({ id: OTHER, email: 'r.o@example.test', full_name: 'renee okafor' })]);
    expect((await platformAdapter.sameName!(ME)).map((r) => r.system_id)).toEqual([OTHER]);
    const where = JSON.stringify(enrollment.findAll.mock.calls[0][0].where);
    expect(where).toMatch(/lower/);
    expect(where).toContain('renee okafor');
    expect(where).not.toMatch(/iLike|like/i);
    enrollment.findAll.mockClear();
    enrollment.findByPk.mockResolvedValue(row({ id: ME, full_name: 'Al' }));
    expect(await platformAdapter.sameName!(ME)).toEqual([]);
    expect(enrollment.findAll).not.toHaveBeenCalled();
    for (const m of ['create', 'update', 'destroy', 'upsert', 'bulkCreate'] as const) expect(enrollment[m]).not.toHaveBeenCalled();
  });

  it('AO4.1 searchName sends the text as a bound LIKE value with wildcards escaped, never as SQL, and reads only', async () => {
    enrollment.findAll.mockResolvedValue([row({ id: '11111111-1111-4111-8111-111111111111', email: 'a@example.test', full_name: 'Renee Okafor' })]);
    expect((await platformAdapter.searchName!('Renee')).map((r) => r.display_name)).toEqual(['Renee Okafor']);
    enrollment.findAll.mockClear();
    enrollment.findAll.mockResolvedValue([]);
    await platformAdapter.searchName!("x%'; DROP TABLE enrollments; --_");
    const arg = enrollment.findAll.mock.calls[0][0];
    const like = Object.getOwnPropertySymbols(arg.where.logic).map((sym) => arg.where.logic[sym])[0];
    expect(like).toBe("%x\\%'; drop table enrollments; --\\_%");
    expect(arg.limit).toBe(25);
    enrollment.findAll.mockClear();
    expect(await platformAdapter.searchName!('a')).toEqual([]);
    expect(enrollment.findAll).not.toHaveBeenCalled();
    for (const m of ['create', 'update', 'destroy', 'upsert', 'bulkCreate'] as const) expect(enrollment[m]).not.toHaveBeenCalled();
  });

  it('a database failure is UpstreamUnavailable', async () => {
    mockQuery.mockRejectedValue(new Error('connection terminated'));
    await expect(platformAdapter.health()).rejects.toMatchObject({ error_class: 'UpstreamUnavailable' });
  });
});
