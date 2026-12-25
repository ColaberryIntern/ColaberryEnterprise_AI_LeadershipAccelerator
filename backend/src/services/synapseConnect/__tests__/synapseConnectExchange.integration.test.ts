/**
 * SC2.2a integration tier: POST /api/ali/session/:id/exchange against real Postgres, through the REAL router, limiters,
 * cardExchange default deps (connect_sessions, field_lead_sources, the session link), connectLeadBridge default deps and
 * createLead. Nothing is injected except the two boundaries the plan forbids, which are watched:
 *   - warm-campaign enrollment: Campaign.findOne returns an ACTIVE warm campaign with a sequence and
 *     enrollLeadInSequence is spied, so any path that reached enrollment would be recorded;
 *   - enterprise intake: EnterpriseIntake.create is spied.
 *
 * Tables come from the models' own attribute lists (references stripped); lead_sources / entry_points are read only by
 * id, slug and source_id, so they are hand-written (the same approach as synapseConnectBridge.integration.test.ts).
 *
 * Running it: CI's integration tier (scripts/ci/runIntegrationSuites.js) gives this suite its own database. Locally:
 *   docker run --rm -d --name pg-sc-exchange -p 55452:5432 -e POSTGRES_PASSWORD=pw postgres:16-alpine
 *   DATABASE_URL=postgres://postgres:pw@localhost:55452/postgres npx jest synapseConnectExchange.integration
 *   docker rm -f pg-sc-exchange
 * With no DATABASE_URL the suite SKIPS and says so. Never point it at production: it creates and truncates tables.
 */
import type { Express } from 'express';
import type { ModelStatic, Model } from 'sequelize';

jest.setTimeout(180_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[synapseConnectExchange.integration] SKIPPED: no DATABASE_URL. It is NOT evidence Exchange writes correctly unless it ran.');
}

describeIfDb('POST /api/ali/session/:id/exchange against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let request: typeof import('supertest');
  let enrollSpy: jest.SpyInstance;
  let intakeSpy: jest.SpyInstance;
  let registryId = '';
  let exchangeEntryId = '';
  const SOURCE_ID = '0f1e0000-0000-4000-8000-0000000000a1';
  const SLUG = 'ai-summit-dallas-2027-01-12';
  let perSession = 0;
  let perIpHour = 0;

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

  /** A fresh app per test: the limiters' memory stores start empty. */
  async function freshApp(): Promise<Express> {
    const express = (await import('express')).default;
    const { mountSynapseConnect } = await import('../mount');
    const { createAliPublicRouter } = await import('../../../routes/aliPublicRoutes');
    const app = express();
    app.use(express.json());
    mountSynapseConnect(app, { publicRouter: createAliPublicRouter() }, true);
    return app;
  }

  let seq = 0;
  async function newSession(): Promise<string> {
    seq += 1;
    const id = `5e550000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
    await sequelize.query(
      'INSERT INTO connect_sessions (id, field_lead_source_id, correlation_id, model_calls, created_at, updated_at) VALUES (:id, :s, :c, 0, NOW(), NOW())',
      { replacements: { id, s: SOURCE_ID, c: '7c0e0000-0000-4000-8000-000000000001' } });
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
    ({ EXCHANGE_PER_SESSION: perSession, EXCHANGE_PER_IP_HOUR: perIpHour } = await import('../../../routes/aliExchangeRoutes'));

    await explain('pgcrypto', () => sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto'));
    for (const m of [Lead, Activity, FieldLeadSource, ConnectSession]) await createFromModel(m as unknown as ModelStatic<Model>);
    await explain('creating lead_sources', () => sequelize.query(
      'CREATE TABLE IF NOT EXISTS lead_sources (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), slug VARCHAR(100) UNIQUE NOT NULL)'));
    await explain('creating entry_points', () => sequelize.query(
      'CREATE TABLE IF NOT EXISTS entry_points (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), source_id UUID NOT NULL, slug VARCHAR(100) NOT NULL, UNIQUE (source_id, slug))'));
    const [reg] = await sequelize.query(`INSERT INTO lead_sources (slug) VALUES ('synapse-connect') RETURNING id`) as [Array<{ id: string }>, unknown];
    registryId = reg[0].id;
    const [ep] = await sequelize.query(`INSERT INTO entry_points (source_id, slug) VALUES (:s, 'card_exchange') RETURNING id`, { replacements: { s: registryId } }) as [Array<{ id: string }>, unknown];
    exchangeEntryId = ep[0].id;
    await sequelize.query(
      `INSERT INTO field_lead_sources (id, slug, code, name, kind, lead_source_id, is_default, is_active, created_at, updated_at)
       VALUES (:id, :slug, 'k7q2', 'AI Summit Dallas', 'event', :reg, false, true, NOW(), NOW())`,
      { replacements: { id: SOURCE_ID, slug: SLUG, reg: registryId } });

    jest.spyOn((models as unknown as { Campaign: { findOne: (...a: unknown[]) => unknown } }).Campaign, 'findOne')
      .mockResolvedValue({ id: 'camp-1', name: 'Inbound Warm Lead Nurture', status: 'active', sequence_id: 'seq-1' } as never);
    enrollSpy = jest.spyOn(sequenceService, 'enrollLeadInSequence').mockResolvedValue(undefined as never);
    intakeSpy = jest.spyOn(EnterpriseIntake, 'create');
  });

  afterAll(async () => { jest.restoreAllMocks(); await sequelize.close(); });

  beforeEach(async () => {
    await sequelize.query('TRUNCATE activities, leads, connect_sessions RESTART IDENTITY');
    enrollSpy.mockClear(); intakeSpy.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  const url = (id: string) => `/api/ali/session/${id}/exchange`;
  const body = (o: Record<string, unknown> = {}) => ({ name: 'Dana Reyes', email: 'dana@example.com', interests: ['ai_for_business'], updates: false, ...o });
  const leads = async () => (await sequelize.query('SELECT * FROM leads ORDER BY id'))[0] as Array<Record<string, unknown>>;
  const activities = async () => (await sequelize.query('SELECT * FROM activities ORDER BY created_at, id'))[0] as Array<Record<string, unknown>>;

  it('exchange once: one lead attributed to the event, the session linked, no enrollment, no intake', async () => {
    const app = await freshApp();
    const sid = await newSession();
    const res = await request(app).post(url(sid)).send(body({ linkedin_url: 'https://www.linkedin.com/in/dana-reyes', updates: true }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ shared: true });
    const rows = await leads();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      email: 'dana@example.com', source: 'synapse_connect', form_type: 'card_exchange', utm_campaign: SLUG,
      interest_area: 'ai_for_business', consent_contact: true, source_id: registryId, entry_point_id: exchangeEntryId,
      linkedin_url: 'https://www.linkedin.com/in/dana-reyes',
    });
    const [s] = (await sequelize.query('SELECT lead_id FROM connect_sessions WHERE id = :id', { replacements: { id: sid } }))[0] as Array<{ lead_id: number }>;
    expect(s.lead_id).toBe(rows[0].id);
    expect(enrollSpy).not.toHaveBeenCalled();
    expect(intakeSpy).not.toHaveBeenCalled();
  });

  it('exchange twice creates one lead', async () => {
    const app = await freshApp();
    const sid = await newSession();
    await request(app).post(url(sid)).send(body()).expect(200);
    await request(app).post(url(sid)).send(body({ email: 'DANA@example.com' })).expect(200);
    expect(await leads()).toHaveLength(1);
    // One of each, in either order: activities.id is a random UUID and both rows can share a timestamp.
    expect((await activities()).map((a) => (a.metadata as { outcome: string }).outcome).sort()).toEqual(['attached', 'created']);
  });

  it('an offering inquiry carries its interest and every pick on the activity', async () => {
    const app = await freshApp();
    const sid = await newSession();
    await request(app).post(url(sid)).send(body({ interests: ['speaking', 'partnership'], message: 'Chamber lunch in March.' })).expect(200);
    const [lead] = await leads();
    expect(lead).toMatchObject({ interest_area: 'speaking', message: 'Chamber lunch in March.' });
    expect(lead.recommended_offer ?? null).toBeNull();
    expect((await activities())[0].metadata).toMatchObject({ interests: ['speaking', 'partnership'] });
  });

  it('the sixth call in 15 minutes from one IP and session answers 429; a second session on the same IP does not', async () => {
    const app = await freshApp();
    const sid = await newSession();
    for (let i = 0; i < perSession; i += 1) await request(app).post(url(sid)).send(body()).expect(200);
    expect((await request(app).post(url(sid)).send(body())).status).toBe(429);
    const other = await newSession();
    expect((await request(app).post(url(other)).send(body({ email: 'lee@example.com' }))).status).toBe(200);
  });

  it('the IP-wide ceiling holds across many sessions', async () => {
    const app = await freshApp();
    let n = 0;
    while (n < perIpHour) {
      const sid = await newSession();
      for (let i = 0; i < perSession && n < perIpHour; i += 1, n += 1) {
        await request(app).post(url(sid)).send(body({ email: `p${n}@example.com` })).expect(200);
      }
    }
    const fresh = await newSession();
    expect((await request(app).post(url(fresh)).send(body({ email: 'late@example.com' }))).status).toBe(429);
    expect(await leads()).toHaveLength(perIpHour);
  });

  it('someone already in Leads from another source: attached, and shown under the event in Admin leads and on their lead page', async () => {
    const Lead = (await import('../../../models/Lead')).default;
    const { buildLeadWhere } = await import('../../leads/leadWhere');
    const { fieldSourceForLead, sequelizeFieldSourceReader, MET_AGAIN_LABEL } = await import('../leadFieldSource');
    const existing = await Lead.create({ name: 'Pat Owens', email: 'pat@example.com', source: 'open_house', form_type: 'contact' } as never);
    const stranger = await Lead.create({ name: 'Sam Lee', email: 'sam@example.com', source: 'open_house', form_type: 'contact' } as never);
    const app = await freshApp();
    const sid = await newSession();
    await request(app).post(url(sid)).send(body({ name: 'Pat Owens', email: 'PAT@example.com' })).expect(200);
    const rows = await leads();
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === existing.id)).toMatchObject({ source: 'open_house', form_type: 'contact' });
    const underEvent = await Lead.findAll({ where: buildLeadWhere({ field_source: SLUG }), attributes: ['id'] });
    expect(underEvent.map((l) => l.id)).toEqual([existing.id]);
    expect(underEvent.map((l) => l.id)).not.toContain(stranger.id);
    expect(await Lead.findAll({ where: buildLeadWhere({ field_source: 'some-other-event' }), attributes: ['id'] })).toHaveLength(0);
    expect(await fieldSourceForLead({ id: existing.id, source: 'open_house', utm_campaign: null, form_type: 'contact' }, sequelizeFieldSourceReader))
      .toMatchObject({ slug: SLUG, name: 'AI Summit Dallas', arrival: MET_AGAIN_LABEL, known: true });
    expect(await fieldSourceForLead({ id: stranger.id, source: 'open_house', utm_campaign: null, form_type: 'contact' }, sequelizeFieldSourceReader)).toBeNull();
    expect(enrollSpy).not.toHaveBeenCalled();
  });

  it('a lead the card created is found by both arms once, never twice', async () => {
    const Lead = (await import('../../../models/Lead')).default;
    const { buildLeadWhere } = await import('../../leads/leadWhere');
    const app = await freshApp();
    await request(app).post(url(await newSession())).send(body()).expect(200);
    expect(await Lead.findAll({ where: buildLeadWhere({ field_source: SLUG }), attributes: ['id'] })).toHaveLength(1);
  });

  it('a bad email answers 400 and creates nothing', async () => {
    const app = await freshApp();
    const sid = await newSession();
    expect((await request(app).post(url(sid)).send(body({ email: 'not-an-email' }))).status).toBe(400);
    expect(await leads()).toHaveLength(0);
    expect(await activities()).toHaveLength(0);
  });
});
