/**
 * SC8.3 integration tier: the card signup and the claim against real Postgres, through the REAL router, limiters,
 * cardSignup default stores (connect_sessions lead link and signup_email), connectLeadBridge default deps, createLead,
 * and the claim's conditional UPDATE. Tables come from their models as in the sibling suites; the SC8.3 ALTER ... ADD
 * COLUMN IF NOT EXISTS statements are taken from the real ensure and run twice over them (they must be no-ops).
 *
 * Injected, and watched: registerManager and requestMagicLink (recorded spies). Their new options are unit-tested in
 * orgWelcomeEmail.test.ts (sendWelcome, crmSync), freeSignupQuiet.test.ts (crmSync), participantMagicLink.signupOptions
 * (fresh, ttlMs, orgName) and enterpriseSignInLifetime.test.ts; a database-backed registerManager journey needs the
 * enrollment, organization and cohort schema and is not part of this suite (stated in the SC8.3 record).
 * Also watched: warm-campaign enrollment (enrollLeadInSequence) and enterprise intake creation, which must not happen.
 *
 * Running it: CI's integration tier gives this suite its own database. With no DATABASE_URL it SKIPS and says so.
 * Never point it at production: it creates and truncates tables.
 */
import type { Express } from 'express';
import type { ModelStatic, Model } from 'sequelize';

jest.setTimeout(180_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[connectSignup.integration] SKIPPED: no DATABASE_URL. It is NOT evidence the signup or the claim writes correctly unless it ran.');
}

describeIfDb('card signup and claim against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let request: typeof import('supertest');
  let enrollSpy: jest.SpyInstance;
  let intakeSpy: jest.SpyInstance;
  let claim: typeof import('../cardSignup').claimCardSession;
  const registerManager = jest.fn(async (input: { company?: string | null; name: string }) => ({ organization: { name: input.company || input.name } }));
  const requestMagicLink = jest.fn(async () => ({ success: true }));
  const ME = '11111111-1111-4111-8111-111111111111';
  const OTHER = '22222222-2222-4222-8222-222222222222';
  let sourceId = '';
  let alters: string[] = [];

  const explain = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
    try { return await run(); } catch (err) { throw new Error(`${what} failed: ${(err as Error).message}`); }
  };

  async function createFromModel(model: ModelStatic<Model>): Promise<void> {
    const attrs: Record<string, Record<string, unknown>> = {};
    for (const [key, a] of Object.entries(model.getAttributes())) {
      const def = a as unknown as Record<string, unknown>;
      attrs[String(def.field ?? key)] = {
        type: def.type, allowNull: def.allowNull, primaryKey: def.primaryKey, autoIncrement: def.autoIncrement,
        ...(def.defaultValue !== undefined ? { defaultValue: def.defaultValue } : {}),
      };
    }
    await explain(`creating ${model.getTableName()}`, () => sequelize.getQueryInterface().createTable(model.getTableName() as string, attrs as never));
  }

  async function freshApp(): Promise<Express> {
    const express = (await import('express')).default;
    const { mountSynapseConnect } = await import('../mount');
    const { createAliPublicRouter } = await import('../../../routes/aliPublicRoutes');
    const { defaultSignupDeps } = await import('../cardSignup');
    const app = express();
    app.use(express.json());
    const signup = { ...defaultSignupDeps, registerManager: registerManager as never, requestMagicLink: requestMagicLink as never };
    mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ signup }) }, true);
    return app;
  }

  let seq = 0;
  async function newSession(): Promise<string> {
    seq += 1;
    const id = `5e550000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
    await sequelize.query(
      'INSERT INTO connect_sessions (id, field_lead_source_id, correlation_id, model_calls, created_at, updated_at) VALUES (:id, :s, :c, 0, NOW(), NOW())',
      { replacements: { id, s: sourceId, c: '7c0e0000-0000-4000-8000-000000000003' } });
    return id;
  }
  const sessionRow = async (id: string) => ((await sequelize.query(
    'SELECT lead_id, signup_email, enrollment_id FROM connect_sessions WHERE id = :id', { replacements: { id } }))[0] as Array<{ lead_id: number | null; signup_email: string | null; enrollment_id: string | null }>)[0];
  const leads = async () => (await sequelize.query('SELECT id, email, form_type, consent_contact FROM leads ORDER BY id'))[0] as Array<{ id: number; email: string; form_type: string; consent_contact: boolean }>;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    request = (await import('supertest')).default;
    ({ claimCardSession: claim } = await import('../cardSignup'));
    const Lead = (await import('../../../models/Lead')).default as unknown as ModelStatic<Model>;
    const Activity = (await import('../../../models/Activity')).default as unknown as ModelStatic<Model>;
    const { FieldLeadSource, ConnectSession } = await import('../../../models/synapseConnectModels');
    const { SYNAPSE_CONNECT_SCHEMA_STATEMENTS } = await import('../../../db/ensureSynapseConnectSchema');
    const models = await import('../../../models');
    const sequenceService = await import('../../sequenceService');
    const EnterpriseIntake = (await import('../../../models/EnterpriseIntake')).default as unknown as { create: (...a: unknown[]) => unknown };

    await explain('pgcrypto', () => sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto'));
    // Tables as the sibling suites build them; the ConnectSession model now carries signup_email and enrollment_id.
    for (const m of [Lead, Activity, FieldLeadSource, ConnectSession]) await createFromModel(m as unknown as ModelStatic<Model>);
    // The SC8.3 ALTER statements from the real ensure, run twice: on an existing column they must be no-ops.
    // Only the two SC8.3 signup columns; later ALTERs (card performance) are covered by their own suites.
    alters = SYNAPSE_CONNECT_SCHEMA_STATEMENTS.filter((q) => /^ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS (signup_email|enrollment_id) /.test(q));
    for (let i = 0; i < 2; i += 1) for (const q of alters) await explain('SC8.3 ALTER', () => sequelize.query(q));
    await explain('creating lead_sources', () => sequelize.query(
      'CREATE TABLE IF NOT EXISTS lead_sources (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), slug VARCHAR(100) UNIQUE NOT NULL)'));
    await explain('creating entry_points', () => sequelize.query(
      'CREATE TABLE IF NOT EXISTS entry_points (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), source_id UUID NOT NULL, slug VARCHAR(100) NOT NULL, UNIQUE (source_id, slug))'));
    const [reg] = await sequelize.query(`INSERT INTO lead_sources (slug) VALUES ('synapse-connect') RETURNING id`) as [Array<{ id: string }>, unknown];
    await sequelize.query(`INSERT INTO entry_points (source_id, slug) VALUES (:s, 'card_exchange'), (:s, 'card_signup')`, { replacements: { s: reg[0].id } });
    sourceId = '0f1e0000-0000-4000-8000-0000000000c3';
    await sequelize.query(
      `INSERT INTO field_lead_sources (id, slug, code, name, kind, lead_source_id, is_default, is_active, created_at, updated_at)
       VALUES (:id, 'chamber-lunch-2027-02', 'c4t3', 'Chamber lunch', 'event', :reg, false, true, NOW(), NOW())`,
      { replacements: { id: sourceId, reg: reg[0].id } });

    jest.spyOn((models as unknown as { Campaign: { findOne: (...a: unknown[]) => unknown } }).Campaign, 'findOne')
      .mockResolvedValue({ id: 'camp-1', name: 'Inbound Warm Lead Nurture', status: 'active', sequence_id: 'seq-1' } as never);
    enrollSpy = jest.spyOn(sequenceService, 'enrollLeadInSequence').mockResolvedValue(undefined as never);
    intakeSpy = jest.spyOn(EnterpriseIntake, 'create');
  });

  afterAll(async () => { jest.restoreAllMocks(); await sequelize.close(); });

  beforeEach(async () => {
    await sequelize.query('TRUNCATE activities, leads, connect_sessions RESTART IDENTITY');
    registerManager.mockClear(); requestMagicLink.mockClear(); enrollSpy.mockClear(); intakeSpy.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  const url = (id: string) => `/api/ali/session/${id}/signup`;

  it('the ensure carries both ALTERs, and after running them twice both columns exist, nullable', async () => {
    expect(alters).toHaveLength(2);
    const [cols] = await sequelize.query(
      `SELECT column_name, is_nullable, data_type FROM information_schema.columns
        WHERE table_name = 'connect_sessions' AND column_name IN ('signup_email', 'enrollment_id') ORDER BY column_name`) as [Array<Record<string, string>>, unknown];
    expect(cols).toEqual([
      { column_name: 'enrollment_id', is_nullable: 'YES', data_type: 'uuid' },
      { column_name: 'signup_email', is_nullable: 'YES', data_type: 'character varying' },
    ]);
  });

  it('new person: one card_signup lead, the visit holds it and the lowercased email, one account call and one 15-minute link', async () => {
    const app = await freshApp();
    const sid = await newSession();
    const res = await request(app).post(url(sid)).send({ name: 'Dana Reyes', email: 'Dana@Example.com', company: 'Reyes Builders' });
    expect(res.status).toBe(200);
    const rows = await leads();
    expect(rows).toEqual([expect.objectContaining({ email: 'dana@example.com', form_type: 'card_signup', consent_contact: false })]);
    expect(await sessionRow(sid)).toEqual({ lead_id: rows[0].id, signup_email: 'dana@example.com', enrollment_id: null });
    expect(registerManager).toHaveBeenCalledTimes(1);
    expect(registerManager.mock.calls[0][0]).toMatchObject({ sendWelcome: false, crmSync: false, signIn: true, accountType: 'enterprise_customer' });
    expect(requestMagicLink).toHaveBeenCalledTimes(1);
    expect(requestMagicLink.mock.calls[0]).toEqual(['dana@example.com', `/portal/client/card/${sid}`, { fresh: true, ttlMs: 900000, orgName: 'Reyes Builders' }]);
    expect(enrollSpy).not.toHaveBeenCalled();
    expect(intakeSpy).not.toHaveBeenCalled();
  });

  it('an existing lead (met through Exchange) signs up: attached, still one lead', async () => {
    const app = await freshApp();
    const sid = await newSession();
    await request(app).post(`/api/ali/session/${sid}/exchange`).send({ name: 'Dana Reyes', email: 'dana@example.com', interests: ['ai_for_business'], updates: false }).expect(200);
    expect(await leads()).toHaveLength(1);
    const res = await request(app).post(url(sid)).send({ name: 'Dana Reyes', email: 'dana@example.com' });
    expect(res.status).toBe(200);
    expect(await leads()).toHaveLength(1);
    expect((await sessionRow(sid)).signup_email).toBe('dana@example.com');
  });

  it('the same email twice: one lead, two fresh links', async () => {
    const app = await freshApp();
    const sid = await newSession();
    await request(app).post(url(sid)).send({ name: 'Dana Reyes', email: 'dana@example.com' });
    await request(app).post(url(sid)).send({ name: 'Dana Reyes', email: 'dana@example.com' });
    expect(await leads()).toHaveLength(1);
    expect(requestMagicLink).toHaveBeenCalledTimes(2);
  });

  it('the claim: matching email sets enrollment_id once; again is idempotent; another account gets 409-class; another email nothing', async () => {
    const app = await freshApp();
    const sid = await newSession();
    await request(app).post(url(sid)).send({ name: 'Dana Reyes', email: 'dana@example.com' });
    expect(await claim(sid, ME, 'someone@else.com')).toBe('other_email');
    expect((await sessionRow(sid)).enrollment_id).toBeNull();
    expect(await claim(sid, ME, 'DANA@example.com')).toBe('claimed');
    expect((await sessionRow(sid)).enrollment_id).toBe(ME);
    expect(await claim(sid, ME, 'dana@example.com')).toBe('already_yours');
    expect(await claim(sid, OTHER, 'dana@example.com')).toBe('claimed_by_other');
    expect((await sessionRow(sid)).enrollment_id).toBe(ME);
    // After the claim a new signup on the same visit cannot move its email.
    await request(app).post(url(sid)).send({ name: 'Someone', email: 'someone@else.com' });
    expect((await sessionRow(sid)).signup_email).toBe('dana@example.com');
  });

  it('two simultaneous claims by different accounts: exactly one wins', async () => {
    const app = await freshApp();
    const sid = await newSession();
    await request(app).post(url(sid)).send({ name: 'Dana Reyes', email: 'dana@example.com' });
    const results = await Promise.all([claim(sid, ME, 'dana@example.com'), claim(sid, OTHER, 'dana@example.com')]);
    expect(results.filter((r) => r === 'claimed')).toHaveLength(1);
    expect(results.filter((r) => r === 'claimed_by_other')).toHaveLength(1);
  });

  it('a visit with no signup cannot be claimed', async () => {
    const sid = await newSession();
    expect(await claim(sid, ME, 'dana@example.com')).toBe('no_session');
  });
});
