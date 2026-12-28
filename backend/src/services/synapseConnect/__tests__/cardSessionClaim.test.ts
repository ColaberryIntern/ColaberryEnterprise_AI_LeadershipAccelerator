import express from 'express';
import request from 'supertest';
import { claimCardSession, type ClaimStore } from '../cardSignup';
import { makeClaimCardSessionHandler } from '../../../controllers/cardSessionClaimController';

/**
 * SC8.3: the claim after sign-in (R5_DESIGN_NOTE.md D1 step 4). A visit joins the signed-in enrollment only when the
 * email typed at signup equals the signed-in email, and only once. The store is in memory; its SQL (conditional UPDATE)
 * runs against Postgres in connectSignup.integration.test.ts.
 */
const SID = '5e550000-0000-4000-8000-0000000000c1';
const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

function memoryClaims(rows: Record<string, { signup_email: string | null; enrollment_id: string | null }>, opts: { raceTo?: string } = {}): ClaimStore & { claims: number } {
  const store = {
    claims: 0,
    async find(id: string) { return rows[id] ? { ...rows[id] } : null; },
    async claim(id: string, enrollmentId: string, email: string) {
      store.claims += 1;
      if (opts.raceTo && rows[id]) rows[id].enrollment_id = opts.raceTo; // someone else got there first
      const r = rows[id];
      if (!r || r.enrollment_id !== null || r.signup_email !== email) return false;
      r.enrollment_id = enrollmentId;
      return true;
    },
  };
  return store;
}

describe('claimCardSession', () => {
  it('the matching email claims once; claiming again is idempotent', async () => {
    const rows = { [SID]: { signup_email: 'dana@example.com', enrollment_id: null } };
    const store = memoryClaims(rows);
    expect(await claimCardSession(SID, ME, 'Dana@Example.com ', store)).toBe('claimed');
    expect(rows[SID].enrollment_id).toBe(ME);
    expect(await claimCardSession(SID.toUpperCase(), ME, 'dana@example.com', store)).toBe('already_yours');
    expect(store.claims).toBe(1);
  });

  it('a different signed-in email is refused and nothing changes', async () => {
    const rows = { [SID]: { signup_email: 'dana@example.com', enrollment_id: null } };
    expect(await claimCardSession(SID, ME, 'someone@else.com', memoryClaims(rows))).toBe('other_email');
    expect(rows[SID].enrollment_id).toBeNull();
  });

  it('a visit claimed by another account answers claimed_by_other', async () => {
    const rows = { [SID]: { signup_email: 'dana@example.com', enrollment_id: OTHER } };
    expect(await claimCardSession(SID, ME, 'dana@example.com', memoryClaims(rows))).toBe('claimed_by_other');
    expect(rows[SID].enrollment_id).toBe(OTHER);
  });

  it('not a signup visit, unknown or malformed: no_session', async () => {
    const rows = { [SID]: { signup_email: null, enrollment_id: null } };
    expect(await claimCardSession(SID, ME, 'dana@example.com', memoryClaims(rows))).toBe('no_session');
    expect(await claimCardSession('5e550000-0000-4000-8000-000000000999', ME, 'dana@example.com', memoryClaims(rows))).toBe('no_session');
    expect(await claimCardSession("1' OR '1'='1", ME, 'dana@example.com', memoryClaims(rows))).toBe('no_session');
  });

  it('losing a race to another account answers from what is there now', async () => {
    const rows = { [SID]: { signup_email: 'dana@example.com', enrollment_id: null } };
    expect(await claimCardSession(SID, ME, 'dana@example.com', memoryClaims(rows, { raceTo: OTHER }))).toBe('claimed_by_other');
  });
});

describe('POST /api/portal/org/claim-card-session handler', () => {
  let spies: jest.SpyInstance[] = [];
  beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
  afterEach(() => spies.forEach((s) => s.mockRestore()));

  let afterClaim: jest.Mock;
  beforeEach(() => { afterClaim = jest.fn(async () => 'created'); });
  const app = (opts: { enabled?: boolean; participant?: { sub: string; email: string } | null; store?: ClaimStore; afterClaim?: jest.Mock }) => {
    const a = express();
    a.use(express.json());
    a.post('/claim', (req, _res, next) => { if (opts.participant) (req as unknown as { participant: unknown }).participant = opts.participant; next(); },
      makeClaimCardSessionHandler({ enabled: () => opts.enabled ?? true, store: opts.store, afterClaim: opts.afterClaim ?? afterClaim }));
    return a;
  };
  const fresh = () => memoryClaims({ [SID]: { signup_email: 'dana@example.com', enrollment_id: null } });
  const dana = { sub: ME, email: 'dana@example.com' };

  it('200 claimed, then 200 again (idempotent)', async () => {
    const store = fresh();
    const a = app({ participant: dana, store });
    expect((await request(a).post('/claim').send({ session_id: SID })).body).toEqual({ claimed: true });
    expect((await request(a).post('/claim').send({ session_id: SID })).status).toBe(200);
  });

  it('SC9.1: a 200 claim makes the draft intake (once per request, with the visit, enrollment and correlation id)', async () => {
    const cid = '7c0e0000-0000-4000-8000-0000000000bb';
    const store = fresh();
    const a = app({ participant: dana, store });
    await request(a).post('/claim').set('X-Correlation-ID', cid).send({ session_id: SID });
    await request(a).post('/claim').send({ session_id: SID }); // already_yours: still 200, the draft call is idempotent
    expect(afterClaim).toHaveBeenCalledTimes(2);
    expect(afterClaim.mock.calls[0][0]).toEqual({ sessionId: SID, enrollmentId: ME, correlationId: cid });
  });

  it('SC9.1: no draft for a refused claim (403, 409, 404)', async () => {
    await request(app({ participant: { sub: ME, email: 'other@example.com' }, store: fresh() })).post('/claim').send({ session_id: SID });
    await request(app({ participant: dana, store: memoryClaims({ [SID]: { signup_email: 'dana@example.com', enrollment_id: OTHER } }) })).post('/claim').send({ session_id: SID });
    await request(app({ participant: dana, store: memoryClaims({}) })).post('/claim').send({ session_id: SID });
    expect(afterClaim).not.toHaveBeenCalled();
  });

  it('SC9.1: a failing draft never fails the claim: still 200, the failure logged with its class', async () => {
    const boom = jest.fn(async () => { throw Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }); });
    const res = await request(app({ participant: dana, store: fresh(), afterClaim: boom })).post('/claim').send({ session_id: SID });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ claimed: true });
    const line = spies[2].mock.calls.map((c) => String(c[0])).find((l) => l.includes('synapse_connect_draft_create_failed'));
    expect(JSON.parse(line as string)).toMatchObject({ error_class: 'SequelizeConnectionError', outcome: 'partial' });
  });

  it('carries the caller\'s correlation id (echoed back), or mints one', async () => {
    const cid = '7c0e0000-0000-4000-8000-0000000000aa';
    const withId = await request(app({ participant: dana, store: fresh() })).post('/claim').set('X-Correlation-ID', cid).send({ session_id: SID });
    expect(withId.headers['x-correlation-id']).toBe(cid);
    const without = await request(app({ participant: dana, store: fresh() })).post('/claim').send({ session_id: SID });
    expect(without.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
    // NF-6 (SC8.5): the claim's log line carries the same id the response echoed.
    const claims = spies[0].mock.calls.map((c) => String(c[0])).filter((l) => l.includes('"synapse_connect_card_claim"')).map((l) => JSON.parse(l));
    expect(claims.map((l) => l.correlation_id)).toEqual([cid, without.headers['x-correlation-id']]);
  });

  it('403 another email, 409 claimed by another account, 404 unknown visit, 400 bad body', async () => {
    expect((await request(app({ participant: { sub: ME, email: 'x@y.com' }, store: fresh() })).post('/claim').send({ session_id: SID })).status).toBe(403);
    const taken = memoryClaims({ [SID]: { signup_email: 'dana@example.com', enrollment_id: OTHER } });
    expect((await request(app({ participant: dana, store: taken })).post('/claim').send({ session_id: SID })).status).toBe(409);
    expect((await request(app({ participant: dana, store: fresh() })).post('/claim').send({ session_id: '5e550000-0000-4000-8000-000000000999' })).status).toBe(404);
    expect((await request(app({ participant: dana, store: fresh() })).post('/claim').send({})).status).toBe(400);
    expect((await request(app({ participant: dana, store: fresh() })).post('/claim').send({ session_id: SID, enrollment_id: OTHER })).status).toBe(400);
  });

  it('401 without a participant; 404 when Synapse Connect is off (nothing claimed)', async () => {
    expect((await request(app({ participant: null, store: fresh() })).post('/claim').send({ session_id: SID })).status).toBe(401);
    const store = fresh();
    expect((await request(app({ enabled: false, participant: dana, store })).post('/claim').send({ session_id: SID })).status).toBe(404);
    expect(store.claims).toBe(0);
  });

  it('a store failure is a plain 500 with the error class logged', async () => {
    const broken: ClaimStore = { find: async () => { throw Object.assign(new Error('terminated'), { name: 'SequelizeConnectionError' }); }, claim: async () => false };
    const res = await request(app({ participant: dana, store: broken })).post('/claim').send({ session_id: SID });
    expect(res.status).toBe(500);
    const logged = spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
    expect(logged.find((l) => l.event === 'synapse_connect_card_claim_failed')).toMatchObject({ error_class: 'SequelizeConnectionError' });
  });
});

describe('the claim route is mounted behind requireParticipant', () => {
  it('participantRoutes wires POST /api/portal/org/claim-card-session with requireParticipant', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', '..', 'routes', 'participantRoutes.ts'), 'utf8');
    expect(src).toMatch(/router\.post\('\/api\/portal\/org\/claim-card-session', requireParticipant, handleClaimCardSession\)/);
  });
});
