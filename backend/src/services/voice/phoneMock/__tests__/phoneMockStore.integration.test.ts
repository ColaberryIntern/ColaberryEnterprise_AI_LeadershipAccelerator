/**
 * Phone mock rows against a REAL Postgres (the CI integration tier).
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts phoneMockStore.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[phoneMockStore.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('phone mock rows against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let S: typeof import('../phoneMockStore');
  const E = '7f333333-3333-4333-8333-333333333333';
  const one = async <T,>(sql: string) => ((await sequelize.query(sql)) as [T[], unknown])[0][0];

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    await (await import('../../../../db/ensureVoiceStudioSchema')).ensureVoiceStudioSchema();
    S = await import('../phoneMockStore');
  });
  const wipe = async () => {
    await sequelize.query(`DELETE FROM voice_calls WHERE id IN (SELECT call_id FROM voice_phone_mocks WHERE enrollment_id = '${E}')`);
    await sequelize.query(`DELETE FROM voice_phone_mocks WHERE enrollment_id = '${E}'`);
  };
  beforeEach(wipe);
  afterAll(async () => { await wipe(); await sequelize.close(); });

  const admit = () => S.admitRequest({ enrollmentId: E, interviewId: null, questions: ['Why this role?', 'A hard problem?', 'Questions for us?'], phone: '+12145550100', perDay: 2 });
  const request = async () => { const a = await admit(); if (!a.ok) throw new Error(a.reason); return a; };
  const call = async (state: string) => (await one<{ id: string }>(
    `INSERT INTO voice_calls (tenant_id, engine, idempotency_key, recipient_ref, purpose, state) VALUES ('${S.MOCK_TENANT_ID}', 'conversation_relay', 'k-${Math.random()}', 'career-prep-mock:x', 'career_prep_phone_mock', '${state}') RETURNING id`)).id;

  it('the number is readable, with consent, only while the request waits to dial; ref numbers are short and opaque', async () => {
    const r = await request();
    expect(r.refNo).toMatch(/^\d{1,6}$/);
    expect(await S.phoneForRef(r.refNo)).toBe('+12145550100');
    expect(await S.consentGiven(r.refNo)).toBe(true);
    await S.markDialing(r.id, await call('dispatching'));
    expect(await S.phoneForRef(r.refNo)).toBeNull();
    expect(await S.consentGiven(r.refNo)).toBe(false);
    expect(await S.phoneForRef('1234567')).toBeNull(); // never a 7-digit reference
  });

  it('a call that ends without a transcript is failed and the number is cleared; a completed one keeps its transcript once', async () => {
    const a = await request(); const ca = await call('no_answer');
    await S.markDialing(a.id, ca);
    await S.callEnded(ca, 'no_answer');
    expect(await one(`SELECT status, error_class, phone_restricted FROM voice_phone_mocks WHERE id = '${a.id}'`)).toEqual({ status: 'failed', error_class: 'no_answer', phone_restricted: null });

    const b = await request(); const cb = await call('completed');
    await S.markDialing(b.id, cb);
    expect(await S.saveTranscript(cb, 'Agent: Why?\nCaller: Because.')).toMatchObject({ id: b.id, questions: ['Why this role?', 'A hard problem?', 'Questions for us?'] });
    expect(await S.saveTranscript(cb, 'a second delivery')).toBeNull(); // replay changes nothing
    await S.callEnded(cb, 'completed');
    expect(await one(`SELECT status, transcript, phone_restricted FROM voice_phone_mocks WHERE id = '${b.id}'`)).toEqual({ status: 'completed', transcript: 'Agent: Why?\nCaller: Because.', phone_restricted: null });
  });

  it('one in flight and two a day per student, even when requests arrive at the same time; refused ones do not count', async () => {
    const burst = await Promise.all([admit(), admit(), admit(), admit()]);
    expect(burst.filter((a) => a.ok)).toHaveLength(1);
    expect(burst.filter((a) => !a.ok).map((a) => (a as { reason: string }).reason)).toEqual(['MockInProgress', 'MockInProgress', 'MockInProgress']);
    const first = burst.find((a) => a.ok) as { id: string };
    await S.markEnded(first.id, 'refused', 'outside_hours');
    expect(await one(`SELECT phone_restricted FROM voice_phone_mocks WHERE id = '${first.id}'`)).toEqual({ phone_restricted: null });
    const b = await request(); await S.markEnded(b.id, 'failed', 'no_answer');
    const c = await request(); await S.markEnded(c.id, 'failed', 'no_answer');
    expect(await admit()).toEqual({ ok: false, reason: 'DailyLimit' });
  });

  it('the sweep fails a request left waiting or dialing and clears its number; a fresh one is untouched', async () => {
    const stale = await request(); const dialing = await request().catch(() => null);
    expect(dialing).toBeNull(); // one in flight
    await sequelize.query(`UPDATE voice_phone_mocks SET created_at = NOW() - INTERVAL '20 minutes' WHERE id = '${stale.id}'`);
    const fresh = await request().catch(() => null);
    expect(fresh).toBeNull(); // still in flight until swept
    const r = await S.sweepPhoneMocks();
    expect(r.stale).toBeGreaterThanOrEqual(1);
    expect(await one(`SELECT status, error_class, phone_restricted FROM voice_phone_mocks WHERE id = '${stale.id}'`)).toEqual({ status: 'failed', error_class: 'stale', phone_restricted: null });
    const next = await request();
    await S.sweepPhoneMocks();
    expect(await one(`SELECT status FROM voice_phone_mocks WHERE id = '${next.id}'`)).toEqual({ status: 'requested' });
  });

  it('a student sees only their own rows, never the number, and transcripts older than 30 days are purged', async () => {
    const a = await request(); const ca = await call('completed');
    await S.markDialing(a.id, ca); await S.saveTranscript(ca, 'old talk'); await S.saveCoaching(a.id, { notes: [] });
    await sequelize.query(`UPDATE voice_phone_mocks SET created_at = NOW() - INTERVAL '31 days' WHERE id = '${a.id}'`);
    const rows = await S.listForStudent(E);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'completed', transcript: null, coaching: null });
    expect(Object.keys(rows[0])).not.toContain('phone_restricted');
    expect(await S.listForStudent('7f444444-4444-4444-8444-444444444444')).toEqual([]);
  });

  it('a stop said at a number on any of our direct calls blocks that number, by its fingerprint', async () => {
    const h = 'f'.repeat(64);
    expect(await S.destinationOptedOut(h)).toBe(false);
    const c = await call('completed');
    await sequelize.query(`UPDATE voice_calls SET state_reason = 'caller_opt_out' WHERE id = '${c}'`);
    await sequelize.query(`INSERT INTO voice_dial_reservations (tenant_id, idempotency_key, destination_hash, purpose, status, lease_expires_at, call_id)
      VALUES ('${S.MOCK_TENANT_ID}', 'k-optout-${Math.random()}', '${h}', 'x', 'accepted', NOW(), '${c}')`);
    expect(await S.destinationOptedOut(h)).toBe(true);
    expect(await S.destinationOptedOut('e'.repeat(64))).toBe(false);
    await sequelize.query(`DELETE FROM voice_dial_reservations WHERE destination_hash = '${h}'`);
  });

  it('a stop said on a mock call blocks the next 30 days', async () => {
    const a = await request(); const ca = await call('completed');
    await S.markDialing(a.id, ca);
    expect(await S.optedOutRecently(E)).toBe(false);
    await sequelize.query(`UPDATE voice_calls SET state_reason = 'caller_opt_out' WHERE id = '${ca}'`);
    expect(await S.optedOutRecently(E)).toBe(true);
  });
});
