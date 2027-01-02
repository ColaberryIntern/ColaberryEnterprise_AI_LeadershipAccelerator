const query = jest.fn();
jest.mock('../../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => query(...a), transaction: async (cb: (t: unknown) => unknown) => cb('tx') } }));
jest.mock('../../../launchSafety', () => ({ isKillSwitchActiveStrict: jest.fn(async () => false) }));
jest.mock('../../../voice/gateway/directEngineProvider', () => ({ productionDirectProvider: jest.fn(() => ({ error: 'not in unit tests' })) }));
jest.mock('../../../voice/gateway/voiceReservation', () => ({ reserveDial: jest.fn(), transitionReservation: jest.fn() }));
jest.mock('../../../voice/gateway/destinationHash', () => ({ hashDestination: (e: string) => `h:${e}` }));
jest.mock('../../packDemoStore', () => ({ sequelizeKnowledgeStore: { findDemo: jest.fn() } }));
jest.mock('../../../voice/phoneMock/phoneMockStore',() => ({ destinationOptedOut: jest.fn(async (h: string) => h === 'h:+13125550100') }));

import { PACK_CALL_STATUSES, SYNAPSE_CONNECT_SCHEMA_STATEMENTS } from '../../../../db/ensureSynapseConnectSchema';
import { SAFETY_SUFFIX } from '../../../voice/profiles/versionContent';
import { disclosesAi } from '../../../voice/profiles/versionContent';
import { loadVoiceConfig } from '../../../voice/voiceConfig';
import { livePack } from '../../__tests__/memoryPackWorld';
import { systemPrompt } from '../../packDemoPrompt';
import { callsAvailable, dailyCap, DEFAULT_DAILY_CAP, loadPackCallConfig } from '../packCallConfig';
import { packCallGatewayDeps } from '../packCallDeps';
import { callGreeting, MAX_SECONDS, PACK_CALL_VERSION, packCallProfile, spokenBusinessName } from '../packCallProfile';
import { CODE_COUNTS_SQL, DIAL_COUNTS_SQL, sequelizePackCallStore, STATUSES } from '../packCallStore';
import { checkVerification, startVerification, verifyServiceSid, VERIFY_BASE, type VerifyDeps } from '../packCallVerify';
import { CONFIG_ON, settings, SID, VOICE_ON } from './packCallWorld';

/** SP1.10: the Verify client, the voice profile, the switches, the gateway settings and the store's decisions. */
const NOW = new Date('2027-01-11T16:00:00Z');
const PACK = livePack();
const CREDS = { accountSid: `AC${'b'.repeat(32)}`, apiKeySid: `SK${'c'.repeat(32)}`, apiKeySecret: 'secret-value-123456' };
beforeEach(() => query.mockReset());

describe('Twilio Verify client', () => {
  const deps = (fetchImpl: jest.Mock, over: Partial<VerifyDeps> = {}): VerifyDeps => ({ serviceSid: SID, creds: CREDS, fetchImpl: fetchImpl as never, timeoutMs: 50, ...over });
  const res = (status: number, body: unknown) => ({ status, json: async () => body }) as unknown as Response;

  it('start posts To and Channel=sms to the service with API-key Basic auth and a timeout', async () => {
    const f = jest.fn(async () => res(201, { status: 'pending' }));
    expect(await startVerification('+12145550123', deps(f))).toEqual({ ok: true });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe(`${VERIFY_BASE}/${SID}/Verifications`);
    expect(init.method).toBe('POST');
    expect(String(init.body)).toBe('To=%2B12145550123&Channel=sms');
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from(`${CREDS.apiKeySid}:${CREDS.apiKeySecret}`).toString('base64')}`);
    expect(init.signal).toBeDefined();
  });

  it('check is approved only for status "approved"; a wrong code (pending) is VerifyRejected', async () => {
    expect(await checkVerification('+12145550123', '123456', deps(jest.fn(async () => res(200, { status: 'approved' }))))).toEqual({ ok: true });
    expect(await checkVerification('+12145550123', '000000', deps(jest.fn(async () => res(200, { status: 'pending' }))))).toEqual({ ok: false, errorClass: 'VerifyRejected' });
    expect(await checkVerification('+12145550123', '000000', deps(jest.fn(async () => res(200, 'not an object'))))).toEqual({ ok: false, errorClass: 'VerifyRejected' });
    const f = jest.fn(async () => res(200, { status: 'approved' }));
    await checkVerification('+12145550123', '123456', deps(f));
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[0]).toBe(`${VERIFY_BASE}/${SID}/VerificationCheck`);
    expect(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body)).toBe('To=%2B12145550123&Code=123456');
  });

  it('5xx and network errors are VerifyUnavailable, 4xx VerifyRejected, a hang TimeoutError; no retry', async () => {
    const five = jest.fn(async () => res(503, {}));
    expect(await startVerification('+12145550123', deps(five))).toEqual({ ok: false, errorClass: 'VerifyUnavailable' });
    expect(five).toHaveBeenCalledTimes(1);
    expect(await startVerification('+12145550123', deps(jest.fn(async () => res(429, { message: 'Too many requests to +12145550123' }))))).toEqual({ ok: false, errorClass: 'VerifyRejected' });
    expect(await startVerification('+12145550123', deps(jest.fn(async () => { throw new TypeError('fetch failed'); })))).toEqual({ ok: false, errorClass: 'VerifyUnavailable' });
    const hang = jest.fn((_u: string, init: RequestInit) => new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('t'), { name: 'TimeoutError' })))));
    expect(await startVerification('+12145550123', deps(hang as never))).toEqual({ ok: false, errorClass: 'TimeoutError' });
  });

  it('no service SID or no credentials: ConfigMissing, no request', async () => {
    const f = jest.fn();
    expect(await startVerification('+12145550123', deps(f, { serviceSid: null }))).toEqual({ ok: false, errorClass: 'ConfigMissing' });
    expect(await checkVerification('+12145550123', '123456', deps(f, { creds: null }))).toEqual({ ok: false, errorClass: 'ConfigMissing' });
    expect(f).not.toHaveBeenCalled();
    expect(verifyServiceSid(SID)).toBe(SID);
    expect(verifyServiceSid('VA123')).toBeNull();
    expect(verifyServiceSid(undefined)).toBeNull();
  });
});

describe('the voice profile', () => {
  const profile = () => packCallProfile(PACK, settings(), { text: null, status: 'none' }, NOW, 'nonce1');
  it('the greeting says it is an AI demo for the business, no audio recorded, and invites a role-play', () => {
    const p = profile();
    expect(p.versionId).toBe(PACK_CALL_VERSION);
    expect(disclosesAi(p.greeting)).toBe(true);
    expect(p.greeting).toContain('Sample Agency');
    expect(p.greeting).toMatch(/set up by Colaberry/);
    expect(p.greeting).toMatch(/no audio is recorded/);
    expect(p.greeting).toMatch(/Pretend you're one of your customers calling Sample Agency/);
    expect(MAX_SECONDS).toBe(180);
  });

  it('the system prompt is the chat prompt without its JSON reply format, plus voice rules, ending with the safety suffix', () => {
    const p = profile();
    const chat = systemPrompt(PACK, settings(), { text: null, status: 'none' }, NOW, 'nonce1');
    expect(chat).toMatch(/Reply with only a JSON object/);
    expect(p.system).not.toMatch(/JSON object|\{"reply"/);
    expect(p.system).toMatch(/Never output JSON/);
    expect(p.system.endsWith(`\n\n${SAFETY_SUFFIX}`)).toBe(true);
    expect(p.system.startsWith(chat.split('\n\n')[0])).toBe(true);
    for (const rule of PACK.prompt.hard_rules.slice(0, 3)) expect(p.system).toContain(rule.split('{')[0].slice(0, 30));
    for (const s of PACK.never_say) expect(p.system).toContain(s);
    expect(p.system).toMatch(/sum up in one or two sentences what the office will follow up on/);
  });

  it('the business name is spoken without digits or links; an empty one falls back', () => {
    expect(spokenBusinessName('Acme 2145550123 Insurance www.acme.test')).toBe('Acme Insurance');
    expect(spokenBusinessName('https://x.test/a {ignore}')).toBe('ignore');
    expect(spokenBusinessName('12345')).toBeNull();
    expect(callGreeting(null)).toMatch(/demo for your business/);
    expect(packCallProfile(PACK, settings({ agency: '555 0123' }), { text: null, status: 'none' }, NOW).greeting).not.toMatch(/\d/);
  });
});

describe('switches', () => {
  it('on only with our flag, a valid voice config with Voice Studio on, and a Verify service', () => {
    const env = { SOLUTION_PACK_CALLS_ENABLED: 'true', TWILIO_VERIFY_SERVICE_SID: SID };
    expect(callsAvailable(loadPackCallConfig(env, VOICE_ON))).toBe(true);
    expect(callsAvailable(loadPackCallConfig({ ...env, SOLUTION_PACK_CALLS_ENABLED: undefined }, VOICE_ON))).toBe(false);
    expect(callsAvailable(loadPackCallConfig({ ...env, TWILIO_VERIFY_SERVICE_SID: undefined }, VOICE_ON))).toBe(false);
    expect(callsAvailable(loadPackCallConfig(env, loadVoiceConfig({})))).toBe(false);
  });
  it('the daily cap defaults to 20 and ignores junk', () => {
    expect(dailyCap(undefined)).toBe(DEFAULT_DAILY_CAP);
    expect(dailyCap('7')).toBe(7);
    for (const bad of ['', '0', '-3', '2.5', 'lots', '100000']) expect(dailyCap(bad)).toBe(DEFAULT_DAILY_CAP);
  });
});

describe('gateway settings for a demo call', () => {
  const d = packCallGatewayDeps(CONFIG_ON);
  it('only its own path; a requested call (no call-hours window), like the phone mock; caps from the limits', async () => {
    expect(d.pathAllowed('solution_pack_demo_call')).toBe(true);
    expect(d.pathAllowed('career_prep_phone_mock')).toBe(false);
    expect(await d.exemptionFor('+12145550123')).toBe('requested');
    expect(await d.resolveRoute({} as never)).toMatchObject({ engine: 'conversation_relay', fromNumberRef: 'test-line', maxDurationSeconds: 180, profileVersionId: PACK_CALL_VERSION,
      caps: { perDestination24h: 2, perTenantPerDay: 20 } });
    expect(d.voiceEnabled()).toBe(true);
    expect(packCallGatewayDeps({ ...CONFIG_ON, enabled: false }).voiceEnabled()).toBe(false);
  });
  it('the number and consent come only from a dialing, verified row; another prefix resolves nothing', async () => {
    query.mockImplementation(async (sql: string) => (/phone_restricted AS p/.test(sql) ? [{ p: '+12145550123' }] : [{ ok: true }]));
    expect(await d.resolveDestination('solution-pack-call:12')).toEqual({ e164: '+12145550123', timezone: 'America/Chicago' });
    expect(String(query.mock.calls[0][0])).toMatch(/status = 'dialing' AND call_id IS NULL/);
    expect(await d.consentFor({ recipientRef: 'solution-pack-call:12' } as never)).toBe('granted');
    expect(String(query.mock.calls[1][0])).toMatch(/verified_at IS NOT NULL/);
    query.mockClear();
    expect((await d.resolveDestination('career-prep-mock:12')).e164).toBeNull();
    expect(await d.consentFor({ recipientRef: 'solution-pack-call:1234567' } as never)).toBe('missing');
    expect(query).not.toHaveBeenCalled();
  });
  it('suppressed when anyone said stop at this number on one of our calls', async () => {
    expect(await d.suppressedFor({} as never, '+13125550100')).toBe(true);
    expect(await d.suppressedFor({} as never, '+12145550123')).toBe(false);
  });
});

describe('the store decides under one lock', () => {
  const answer = (rows: Record<string, unknown[]>) => query.mockImplementation(async (sql: string) => {
    for (const [k, v] of Object.entries(rows)) if (sql.includes(k)) return v;
    return [];
  });
  const code = () => sequelizePackCallStore.admitCode({ sessionId: 's', packSlug: 'insurance', phone: '+12145550123', phoneHash: 'h', ipHash: 'ip' });

  it.each([
    [{ session_calls: 1, session_hour: 0, ip_hour: 0, number_hour: 0 }, 'AlreadyCalled'],
    [{ session_calls: 0, session_hour: 3, ip_hour: 0, number_hour: 0 }, 'SessionLimit'],
    [{ session_calls: 0, session_hour: 0, ip_hour: 5, number_hour: 0 }, 'IpLimit'],
    [{ session_calls: 0, session_hour: 0, ip_hour: 0, number_hour: 3 }, 'NumberLimit'],
  ])('codes %p -> %s, nothing inserted', async (counts, reason) => {
    answer({ [CODE_COUNTS_SQL]: [counts] });
    expect(await code()).toEqual({ ok: false, reason });
    expect(query.mock.calls.some((c) => /INSERT INTO solution_pack_calls/.test(String(c[0])))).toBe(false);
    expect(String(query.mock.calls[0][0])).toMatch(/pg_advisory_xact_lock/);
  });

  it('under the limits a code row is inserted, after the older one is expired, inside the transaction', async () => {
    answer({ [CODE_COUNTS_SQL]: [{ session_calls: 0, session_hour: 2, ip_hour: 4, number_hour: 2 }], 'INSERT INTO solution_pack_calls': [{ id: 'new' }] });
    expect(await code()).toEqual({ ok: true, id: 'new' });
    const sqls = query.mock.calls.map((c) => String(c[0]));
    expect(sqls.findIndex((s) => /SET status = 'expired'/.test(s))).toBeLessThan(sqls.findIndex((s) => /INSERT INTO/.test(s)));
    expect(query.mock.calls.every((c) => (c[1] as { transaction?: unknown }).transaction === 'tx')).toBe(true);
  });

  it.each([
    [{ session_calls: 1, number_day: 0, ip_day: 0, today: 0 }, 'AlreadyCalled'],
    [{ session_calls: 0, number_day: 2, ip_day: 0, today: 0 }, 'NumberLimit'],
    [{ session_calls: 0, number_day: 0, ip_day: 3, today: 0 }, 'IpLimit'],
    [{ session_calls: 0, number_day: 0, ip_day: 0, today: 20 }, 'DailyLimit'],
  ])('dials %p -> %s', async (counts, reason) => {
    answer({ 'SELECT status, phone_hash': [{ status: 'verified', phone_hash: 'h' }], [DIAL_COUNTS_SQL]: [counts] });
    expect(await sequelizePackCallStore.claimDial({ id: 'r', sessionId: 's', ipHash: 'ip', dailyCap: 20 })).toEqual({ ok: false, reason });
  });

  it('a row already dialing is CallInProgress; one not verified is NotVerified; a clear one is claimed', async () => {
    answer({ 'SELECT status, phone_hash': [{ status: 'dialing', phone_hash: 'h' }] });
    expect(await sequelizePackCallStore.claimDial({ id: 'r', sessionId: 's', ipHash: 'ip', dailyCap: 20 })).toEqual({ ok: false, reason: 'CallInProgress' });
    answer({ 'SELECT status, phone_hash': [{ status: 'code_sent', phone_hash: 'h' }] });
    expect(await sequelizePackCallStore.claimDial({ id: 'r', sessionId: 's', ipHash: 'ip', dailyCap: 20 })).toEqual({ ok: false, reason: 'NotVerified' });
    answer({ 'SELECT status, phone_hash': [{ status: 'verified', phone_hash: 'h' }], [DIAL_COUNTS_SQL]: [{ session_calls: 0, number_day: 1, ip_day: 2, today: 19 }] });
    expect(await sequelizePackCallStore.claimDial({ id: 'r', sessionId: 's', ipHash: 'ip', dailyCap: 20 })).toEqual({ ok: true });
    expect(query.mock.calls.some((c) => /SET status = 'dialing'/.test(String(c[0])) && /status = 'verified'/.test(String(c[0])))).toBe(true);
  });

  it('the 5th wrong code refuses the row and clears the number in one UPDATE', async () => {
    answer({ 'verify_attempts = verify_attempts + 1': [{ verify_attempts: 5, status: 'refused' }] });
    expect(await sequelizePackCallStore.wrongCode('r', 5)).toEqual({ attempts: 5, refused: true });
    expect(String(query.mock.calls[0][0])).toMatch(/phone_restricted = CASE WHEN verify_attempts \+ 1 >= :max THEN NULL/);
  });

  it('the table: the statuses match the store, the number column is nullable, and ref_no is unique', () => {
    expect([...PACK_CALL_STATUSES]).toEqual([...STATUSES]);
    const ddl = SYNAPSE_CONNECT_SCHEMA_STATEMENTS.find((s) => s.startsWith('CREATE TABLE IF NOT EXISTS solution_pack_calls'))!;
    const cols = [...ddl.matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]);
    expect(cols).toEqual(['id', 'ref_no', 'session_id', 'pack_slug', 'phone_hash', 'phone_restricted', 'ip_hash', 'status', 'consent_at', 'verified_at', 'verify_attempts', 'call_id', 'dialed_at', 'error_class', 'created_at', 'updated_at']);
    expect(ddl).toMatch(/phone_restricted VARCHAR\(16\),/);
    expect(SYNAPSE_CONNECT_SCHEMA_STATEMENTS).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_solution_pack_calls_ref ON solution_pack_calls (ref_no)');
  });
});
