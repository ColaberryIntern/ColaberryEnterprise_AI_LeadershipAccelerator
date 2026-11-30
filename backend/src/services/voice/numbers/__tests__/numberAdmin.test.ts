import { assignNumber, assignRefusal, inboundConfirmPhrase, registerNumber, setNumberInbound, type HeldNumber, type NumberAdminDeps } from '../numberAdmin';

const SID = 'PN' + 'a'.repeat(32);
const TEST_LINE: HeldNumber = { id: 'n1', numberRef: 'test-line', testLine: true, status: 'active', brandSlug: null };
const AGENT = { id: 'p1', name: 'Inbound helper', brandSlug: 'colaberry', direction: 'inbound', tenantOk: true };

function deps(over: Partial<NumberAdminDeps> = {}): NumberAdminDeps {
  return {
    readOwned: jest.fn(async () => ({ sid: SID, e164: '+15555550123', voice: true })),
    findBySid: jest.fn(async () => null), refTakenByOther: jest.fn(async () => false),
    upsertTestNumber: jest.fn(async () => ({ id: 'n1', created: true })),
    getNumber: jest.fn(async () => TEST_LINE), getAgent: jest.fn(async () => AGENT),
    assign: jest.fn(async () => ({ previous: null })), setInbound: jest.fn(async () => undefined),
    ...over,
  };
}

describe('register (AB2.2)', () => {
  it('reads the number from Twilio, stores it as a Test Lab line, and returns only the last 4 digits', async () => {
    const d = deps();
    const r = await registerNumber({ sid: SID, ref: 'test-line-2' }, 'admin-1', d);
    expect(r).toEqual({ status: 201, body: { number: { id: 'n1', numberRef: 'test-line-2', last4: '***0123' }, created: true } });
    expect(d.upsertTestNumber).toHaveBeenCalledWith({ sid: SID, ref: 'test-line-2', e164: '+15555550123' }, 'admin-1');
    expect(JSON.stringify(r)).not.toContain('5555550123');
  });

  it('a repeat is a 200 (idempotent on the SID)', async () => {
    const d = deps({ findBySid: jest.fn(async () => TEST_LINE), upsertTestNumber: jest.fn(async () => ({ id: 'n1', created: false })) });
    expect((await registerNumber({ sid: SID, ref: 'test-line' }, 'a', d)).status).toBe(200);
  });

  it.each<[string, Partial<NumberAdminDeps>, number, string]>([
    ['a number held by another tenant (a Cora or Cory line) is never re-homed', { findBySid: jest.fn(async () => ({ ...TEST_LINE, testLine: false })) }, 409, 'held_by_another_tenant'],
    ['a reference already used by another number', { refTakenByOther: jest.fn(async () => true) }, 409, 'reference_taken'],
    ['not on our Twilio account', { readOwned: jest.fn(async () => { throw Object.assign(new Error('x'), { name: 'NumberNotOwned' }); }) }, 404, 'not_on_our_account'],
    ['Twilio down or slow', { readOwned: jest.fn(async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); }) }, 502, 'twilio_unavailable'],
    ['a number that cannot take calls', { readOwned: jest.fn(async () => ({ sid: SID, e164: '+15555550123', voice: false })) }, 409, 'not_voice_capable'],
  ])('%s: refused, nothing stored', async (_n, over, status, reason) => {
    const d = deps(over);
    expect(await registerNumber({ sid: SID, ref: 'x-line' }, 'a', d)).toEqual({ status, body: { error: 'NumberRefused', reason } });
    expect(d.upsertTestNumber).not.toHaveBeenCalled();
  });

  it('checks ownership and references BEFORE calling Twilio', async () => {
    const d = deps({ findBySid: jest.fn(async () => ({ ...TEST_LINE, testLine: false })) });
    await registerNumber({ sid: SID, ref: 'x-line' }, 'a', d);
    expect(d.readOwned).not.toHaveBeenCalled();
  });
});

describe('assign (AB2.2)', () => {
  it('an inbound agent of the number brand is assigned; clearing (null) is allowed', async () => {
    const d = deps();
    expect(await assignNumber('n1', 'p1', 'a', d)).toEqual({ status: 200, body: { numberId: 'n1', profileId: 'p1', previous: null, unchanged: false } });
    expect(await assignNumber('n1', null, 'a', d)).toMatchObject({ status: 200, body: { profileId: null } });
    expect(d.getAgent).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an outbound-only agent', { ...AGENT, direction: 'outbound' }, 'agent_is_outbound_only'],
    ['another brand', { ...AGENT, brandSlug: 'opportunitylift' }, 'brand_mismatch'],
    ['an agent outside the agent tenant', { ...AGENT, tenantOk: false }, 'agent_not_found'],
  ])('%s is refused', (_n, a, why) => expect(assignRefusal(TEST_LINE, a)).toBe(why));
  it('"both" agents may answer; a branded number needs that brand', () => {
    expect(assignRefusal(TEST_LINE, { ...AGENT, direction: 'both' })).toBeNull();
    expect(assignRefusal({ ...TEST_LINE, brandSlug: 'opportunitylift' }, AGENT)).toBe('brand_mismatch');
  });

  it('only an active Test Lab line can be assigned; unknown number or agent is 404; nothing written', async () => {
    const real = deps({ getNumber: jest.fn(async () => ({ ...TEST_LINE, testLine: false })) });
    expect(await assignNumber('n1', 'p1', 'a', real)).toMatchObject({ status: 409, body: { reason: 'not_an_active_test_line' } });
    const off = deps({ getNumber: jest.fn(async () => ({ ...TEST_LINE, status: 'released' })) });
    expect((await assignNumber('n1', 'p1', 'a', off)).status).toBe(409);
    expect((await assignNumber('n1', 'p1', 'a', deps({ getNumber: jest.fn(async () => null) }))).status).toBe(404);
    expect((await assignNumber('n1', 'p1', 'a', deps({ getAgent: jest.fn(async () => null) }))).status).toBe(404);
    for (const d of [real, off]) expect(d.assign).not.toHaveBeenCalled();
  });
});

describe('inbound on/off (AB2.2)', () => {
  it('turning inbound ON needs the typed phrase naming the line; OFF does not', async () => {
    const d = deps();
    expect(await setNumberInbound('n1', { on: true, hours: 'always', fallback: 'message' }, 'a', d)).toEqual({ status: 400, body: { error: 'ConfirmationRequired', phrase: 'ANSWER CALLS TO test-line' } });
    expect(await setNumberInbound('n1', { on: true, hours: 'always', fallback: 'message', confirm: 'answer calls to test-line' }, 'a', d)).toMatchObject({ status: 400 });
    expect(d.setInbound).not.toHaveBeenCalled();
    const ok = await setNumberInbound('n1', { on: true, hours: 'business', fallback: 'human_line', confirm: inboundConfirmPhrase('test-line') }, 'a', d);
    expect(ok).toEqual({ status: 200, body: { numberId: 'n1', inbound: { enabled: true, engine: 'conversation_relay', hours: 'business', fallback: 'human_line' } } });
    expect((await setNumberInbound('n1', { on: false, hours: 'always', fallback: 'message' }, 'a', d)).status).toBe(200);
    expect(d.setInbound).toHaveBeenLastCalledWith('n1', expect.objectContaining({ enabled: false }), 'a');
  });

  it('a line that is not a Test Lab line cannot be changed, even with the phrase', async () => {
    const d = deps({ getNumber: jest.fn(async () => ({ ...TEST_LINE, testLine: false })) });
    expect(await setNumberInbound('n1', { on: true, hours: 'always', fallback: 'message', confirm: inboundConfirmPhrase('test-line') }, 'a', d)).toMatchObject({ status: 409 });
    expect(d.setInbound).not.toHaveBeenCalled();
  });
});
