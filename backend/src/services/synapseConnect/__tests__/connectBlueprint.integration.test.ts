/**
 * SC4.4 integration tier: Get my AI Blueprint against real Postgres, through the REAL router, limiters, connectBlueprint
 * default store (the conditional token UPDATE on connect_sessions), connectLeadBridge default deps, createLead, and the
 * REAL email ledger (idempotentSend.sendOnce on email_send_ledger). Injected, and only these:
 *   - the analyzer: the deterministic matcher, so no model is called;
 *   - the wire: sendOnce's provider callback, recorded (and failed on demand), so nothing leaves the building;
 *   - the two boundaries the plan forbids, watched: warm-campaign enrollment (spied) and enterprise intake (spied).
 * So "one lead, one email", "a retry sends once" and "an expired token shows the standard card" are proved on the
 * database rules that enforce them in production.
 *
 * Running it: CI's integration tier (scripts/ci/runIntegrationSuites.js) gives this suite its own database. Locally:
 *   docker run --rm -d --name pg-sc-blueprint -p 55453:5432 -e POSTGRES_PASSWORD=pw postgres:16-alpine
 *   DATABASE_URL=postgres://postgres:pw@localhost:55453/postgres npx jest connectBlueprint.integration
 *   docker rm -f pg-sc-blueprint
 * With no DATABASE_URL the suite SKIPS and says so. Never point it at production: it creates and truncates tables.
 */
import type { Express } from 'express';
import type { ModelStatic, Model } from 'sequelize';

jest.setTimeout(180_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[connectBlueprint.integration] SKIPPED: no DATABASE_URL. It is NOT evidence the blueprint link writes correctly unless it ran.');
}

describeIfDb('Get my AI Blueprint against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let request: typeof import('supertest');
  let enrollSpy: jest.SpyInstance;
  let intakeSpy: jest.SpyInstance;
  let registryId = '';
  let blueprintEntryId = '';
  const SOURCE_ID = '0f1e0000-0000-4000-8000-0000000000b1';
  const SLUG = 'ai-summit-dallas-2027-01-12';
  const KEY = 'construction.faster_estimates';
  const CHECK = { perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.6 };
  const ANSWER = 'We are a construction company in Plano with 40 people. Our estimates take forever.';
  let wire: Array<{ recipient: string; subject: string; businessEventId: string }> = [];
  let failNext = 0;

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

  /** A fresh app per test (empty limiter memory), wired to the real defaults except the analyzer and the wire. */
  async function freshApp(): Promise<Express> {
    const express = (await import('express')).default;
    const { mountSynapseConnect } = await import('../mount');
    const { createAliPublicRouter } = await import('../../../routes/aliPublicRoutes');
    const { defaultBlueprintDeps } = await import('../connectBlueprint');
    const { sequelizeAnswerStore } = await import('../connectAnswerService');
    const { matchAnswer } = await import('../expressMatcher');
    const { sendOnce } = await import('../../email/idempotentSend');
    const answers = { store: sequelizeAnswerStore, analyze: async (a: string) => ({ result: matchAnswer(a), analyzer: 'matcher' as const, reason: null }) };
    const send = async (input: { recipient: string; subject: string; businessEventId: string; correlationId?: string }) => {
      const r = await sendOnce({ recipient: input.recipient, subject: input.subject, businessEventId: input.businessEventId, correlationId: input.correlationId }, async () => {
        if (failNext > 0) { failNext -= 1; return { ok: false, error: 'relay down', errorClass: 'UpstreamUnavailable' }; }
        wire.push({ recipient: input.recipient, subject: input.subject, businessEventId: input.businessEventId });
        return { ok: true, messageId: `m-${wire.length}` };
      });
      if (r.outcome === 'sent') return { outcome: 'sent' as const, idempotencyKey: r.idempotencyKey };
      if (r.outcome === 'skipped') return { outcome: 'skipped' as const, reason: r.reason, idempotencyKey: r.idempotencyKey };
      return { outcome: 'failed' as const, idempotencyKey: r.idempotencyKey, errorClass: r.errorClass, error: r.error };
    };
    const app = express();
    app.use(express.json());
    mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ answers, blueprint: { ...defaultBlueprintDeps(), answers, send } }) }, true);
    app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
    return app;
  }

  let seq = 0;
  async function answeredSession(app: Express): Promise<string> {
    seq += 1;
    const id = `5e550000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
    await sequelize.query(
      'INSERT INTO connect_sessions (id, field_lead_source_id, correlation_id, model_calls, created_at, updated_at) VALUES (:id, :s, :c, 0, NOW(), NOW())',
      { replacements: { id, s: SOURCE_ID, c: '7c0e0000-0000-4000-8000-000000000002' } });
    await request(app).post(`/api/ali/session/${id}/answer`).send({ answer: ANSWER }).expect(200);
    return id;
  }

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    request = (await import('supertest')).default;
    const Lead = (await import('../../../models/Lead')).default as unknown as ModelStatic<Model>;
    const Activity = (await import('../../../models/Activity')).default as unknown as ModelStatic<Model>;
    const { FieldLeadSource, ConnectSession } = await import('../../../models/synapseConnectModels');
    const models = await import('../../../models');
    const sequenceService = await import('../../sequenceService');
    const EnterpriseIntake = (await import('../../../models/EnterpriseIntake')).default as unknown as { create: (...a: unknown[]) => unknown };
    const { ensureEmailSendLedgerSchema } = await import('../../../db/ensureEmailSendLedgerSchema');

    await explain('pgcrypto', () => sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto'));
    for (const m of [Lead, Activity, FieldLeadSource, ConnectSession]) await createFromModel(m as unknown as ModelStatic<Model>);
    await explain('unique blueprint token', () => sequelize.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_sessions_blueprint_token ON connect_sessions (blueprint_token) WHERE blueprint_token IS NOT NULL'));
    await explain('email_send_ledger', () => ensureEmailSendLedgerSchema());
    await explain('creating lead_sources', () => sequelize.query(
      'CREATE TABLE IF NOT EXISTS lead_sources (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), slug VARCHAR(100) UNIQUE NOT NULL)'));
    await explain('creating entry_points', () => sequelize.query(
      'CREATE TABLE IF NOT EXISTS entry_points (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), source_id UUID NOT NULL, slug VARCHAR(100) NOT NULL, UNIQUE (source_id, slug))'));
    const [reg] = await sequelize.query(`INSERT INTO lead_sources (slug) VALUES ('synapse-connect') RETURNING id`) as [Array<{ id: string }>, unknown];
    registryId = reg[0].id;
    const [ep] = await sequelize.query(`INSERT INTO entry_points (source_id, slug) VALUES (:s, 'card_blueprint') RETURNING id`, { replacements: { s: registryId } }) as [Array<{ id: string }>, unknown];
    blueprintEntryId = ep[0].id;
    await sequelize.query(
      `INSERT INTO field_lead_sources (id, slug, code, name, kind, lead_source_id, is_default, is_active, created_at, updated_at)
       VALUES (:id, :slug, 'b8m3', 'AI Summit Dallas', 'event', :reg, false, true, NOW(), NOW())`,
      { replacements: { id: SOURCE_ID, slug: SLUG, reg: registryId } });

    jest.spyOn((models as unknown as { Campaign: { findOne: (...a: unknown[]) => unknown } }).Campaign, 'findOne')
      .mockResolvedValue({ id: 'camp-1', name: 'Inbound Warm Lead Nurture', status: 'active', sequence_id: 'seq-1' } as never);
    enrollSpy = jest.spyOn(sequenceService, 'enrollLeadInSequence').mockResolvedValue(undefined as never);
    intakeSpy = jest.spyOn(EnterpriseIntake, 'create');
  });

  afterAll(async () => { jest.restoreAllMocks(); await sequelize.close(); });

  beforeEach(async () => {
    await sequelize.query('TRUNCATE activities, leads, connect_sessions, email_send_ledger RESTART IDENTITY');
    enrollSpy.mockClear(); intakeSpy.mockClear();
    wire = []; failNext = 0;
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  const save = (app: Express, sid: string, extra: Record<string, unknown> = {}) =>
    request(app).post(`/api/ali/session/${sid}/blueprint`).send({ key: KEY, inputs: CHECK, ...extra });
  const tokenOf = (path: string) => path.split('/').pop()!;
  const leads = async () => (await sequelize.query('SELECT * FROM leads ORDER BY id'))[0] as Array<Record<string, unknown>>;
  const ledger = async () => (await sequelize.query('SELECT status, attempts FROM email_send_ledger'))[0] as Array<{ status: string; attempts: number }>;

  it('link only: the token is stored on the session, the link reads back, and no lead, email, enrollment or intake', async () => {
    const app = await freshApp();
    const sid = await answeredSession(app);
    const res = await save(app, sid).expect(200);
    expect(res.body.email).toBe('none');
    const [row] = (await sequelize.query('SELECT blueprint_token, selected_key, inputs, lead_id FROM connect_sessions WHERE id = :id', { replacements: { id: sid } }))[0] as Array<Record<string, unknown>>;
    expect(row).toMatchObject({ blueprint_token: tokenOf(res.body.path), selected_key: KEY, inputs: CHECK, lead_id: null });
    const read = await request(app).get(`/api/ali/b/${tokenOf(res.body.path)}`).expect(200);
    expect(read.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(read.body.blueprint.selected.figures).toMatchObject({ recovered: 42_120, hours: 1_404 });
    expect(await leads()).toHaveLength(0);
    expect(wire).toHaveLength(0);
    expect(enrollSpy).not.toHaveBeenCalled();
    expect(intakeSpy).not.toHaveBeenCalled();
  });

  it('link plus email: one card_blueprint lead under the event, linked to the session, one email through the ledger', async () => {
    const app = await freshApp();
    const sid = await answeredSession(app);
    const res = await save(app, sid, { name: 'Dana Reyes', email: 'Dana@Example.com' }).expect(200);
    expect(res.body.email).toBe('sent');
    const rows = await leads();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: 'dana@example.com', source: 'synapse_connect', form_type: 'card_blueprint', utm_campaign: SLUG, consent_contact: false, source_id: registryId, entry_point_id: blueprintEntryId });
    const [s] = (await sequelize.query('SELECT lead_id FROM connect_sessions WHERE id = :id', { replacements: { id: sid } }))[0] as Array<{ lead_id: number }>;
    expect(s.lead_id).toBe(rows[0].id);
    expect(wire).toEqual([{ recipient: 'dana@example.com', subject: 'Your AI Blueprint', businessEventId: `synapse-connect-blueprint-${tokenOf(res.body.path)}` }]);
    expect(await ledger()).toEqual([{ status: 'sent', attempts: 1 }]);
    expect(enrollSpy).not.toHaveBeenCalled();
    expect(intakeSpy).not.toHaveBeenCalled();
  });

  it('replay: twice with the same email is one lead, one link and one email', async () => {
    const app = await freshApp();
    const sid = await answeredSession(app);
    const a = await save(app, sid, { name: 'Dana Reyes', email: 'dana@example.com' }).expect(200);
    const b = await save(app, sid, { name: 'Dana Reyes', email: 'DANA@example.com' }).expect(200);
    expect(b.body).toMatchObject({ path: a.body.path, email: 'sent' });
    expect(await leads()).toHaveLength(1);
    expect(wire).toHaveLength(1);
  });

  it('two taps at once leave one token', async () => {
    const app = await freshApp();
    const sid = await answeredSession(app);
    const [a, b] = await Promise.all([save(app, sid), save(app, sid)]);
    expect(a.body.path).toBe(b.body.path);
  });

  it('an expired token answers 404 (the page shows the standard card); a new save mints a new link', async () => {
    const app = await freshApp();
    const sid = await answeredSession(app);
    const first = await save(app, sid).expect(200);
    await sequelize.query(`UPDATE connect_sessions SET blueprint_expires_at = NOW() - INTERVAL '1 minute' WHERE id = :id`, { replacements: { id: sid } });
    expect((await request(app).get(`/api/ali/b/${tokenOf(first.body.path)}`)).status).toBe(404);
    const again = await save(app, sid).expect(200);
    expect(again.body.path).not.toBe(first.body.path);
    expect((await request(app).get(`/api/ali/b/${tokenOf(again.body.path)}`)).status).toBe(200);
  });

  it('send failure then retry: the link works, the ledger row is failed then sent, and exactly one email went', async () => {
    const app = await freshApp();
    const sid = await answeredSession(app);
    failNext = 1;
    const first = await save(app, sid, { name: 'Dana Reyes', email: 'dana@example.com' }).expect(200);
    expect(first.body.email).toBe('not_sent');
    expect(await ledger()).toEqual([{ status: 'failed', attempts: 1 }]);
    expect((await request(app).get(`/api/ali/b/${tokenOf(first.body.path)}`)).status).toBe(200);
    expect((await save(app, sid, { name: 'Dana Reyes', email: 'dana@example.com' }).expect(200)).body.email).toBe('sent');
    expect((await save(app, sid, { name: 'Dana Reyes', email: 'dana@example.com' }).expect(200)).body.email).toBe('sent');
    expect(await ledger()).toEqual([{ status: 'sent', attempts: 2 }]);
    expect(wire).toHaveLength(1);
    expect(await leads()).toHaveLength(1);
  });
});
