/**
 * SC5.5a integration tier: the visitor photographs their own card on /ali, then (maybe) taps Exchange. Real Postgres,
 * the REAL public router (both limiters, the real session check against connect_sessions), the real upload config and
 * storage into a temp uploads directory, and the real Exchange path to createLead. The only fake is the card reader
 * (no model call), which returns either a read card or the daily-cap answer. Warm-campaign enrollment and the
 * enterprise intake are spied, as in synapseConnectExchange.integration.test.ts. Invented people only (public repo).
 *
 * Running it: CI's integration tier gives this suite its own database. Locally:
 *   initdb -U postgres -A trust, pg_ctl start -o "-p 55454", then
 *   DATABASE_URL=postgres://postgres@127.0.0.1:55454/<db> npx jest exchangeCardPhoto.integration
 * With no DATABASE_URL the suite SKIPS and says so. Never point it at production: it creates and truncates tables.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Express } from 'express';
import type { ModelStatic, Model } from 'sequelize';

jest.setTimeout(180_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[exchangeCardPhoto.integration] SKIPPED: no DATABASE_URL. It is NOT evidence the card photo stores nothing unless it ran.');
}

describeIfDb('photograph my card, then Exchange, against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let request: typeof import('supertest');
  let enrollSpy: jest.SpyInstance;
  let intakeSpy: jest.SpyInstance;
  let jpeg: Buffer;
  let dir = '';
  let perSession = 0;
  let perIpHour = 0;
  let capReached = false;
  const SOURCE_ID = '0f1e0000-0000-4000-8000-0000000000e5';
  const SLUG = 'cfo-roundtable-2027-02-18';

  const explain = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
    try { return await run(); } catch (err) { throw new Error(`${what} failed: ${(err as Error).message}`); }
  };
  async function createFromModel(model: ModelStatic<Model>): Promise<void> {
    const attrs: Record<string, Record<string, unknown>> = {};
    for (const [key, a] of Object.entries(model.getAttributes())) {
      const def = a as unknown as Record<string, unknown>;
      attrs[String(def.field ?? key)] = { type: def.type, allowNull: def.allowNull, primaryKey: def.primaryKey, autoIncrement: def.autoIncrement,
        ...(def.defaultValue !== undefined ? { defaultValue: def.defaultValue } : {}) };
    }
    await explain(`creating ${model.getTableName()}`, () => sequelize.getQueryInterface().createTable(model.getTableName() as string, attrs as never));
  }

  /** A fresh app per test: the limiters' memory stores start empty. */
  async function freshApp(): Promise<Express> {
    const express = (await import('express')).default;
    const { mountSynapseConnect } = await import('../mount');
    const { createAliPublicRouter } = await import('../../../routes/aliPublicRoutes');
    const { defaultCardPhotoDeps } = await import('../../../routes/aliCardPhotoRoutes');
    const { storeCapture } = await import('../../../config/connectUpload');
    const { emptyExtraction } = await import('../cardExtractor');
    const f = (value: string | null, confidence = 0.95) => ({ value, confidence, low: value !== null && confidence < 0.6 });
    const app = express();
    app.use(express.json());
    mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ cardPhoto: {
      ...defaultCardPhotoDeps,
      store: (p) => storeCapture(p, dir),
      extract: async () => (capReached ? emptyExtraction('daily_cap') : {
        fields: { name: f('Rosa Lindqvist'), title: f('CFO'), company: f('Contoso Logistics', 0.4), email: f('rosa@contoso.example'),
          phone: f('469-555-0142'), website: f(null, 0), address: f(null, 0) },
        industry: { value: null, inferred: true }, city: { value: null, inferred: true }, source: 'model', reason: null,
      }),
    } }) }, true);
    return app;
  }

  let seq = 0;
  async function newSession(): Promise<string> {
    seq += 1;
    const id = `5e5a0000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
    await sequelize.query(
      'INSERT INTO connect_sessions (id, field_lead_source_id, correlation_id, model_calls, created_at, updated_at) VALUES (:id, :s, :c, 0, NOW(), NOW())',
      { replacements: { id, s: SOURCE_ID, c: '7c0e0000-0000-4000-8000-0000000000e5' } });
    return id;
  }

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    request = (await import('supertest')).default;
    const sharp = (await import('sharp')).default;
    jpeg = await sharp({ create: { width: 600, height: 340, channels: 3, background: '#eee' } }).jpeg().toBuffer();
    const Lead = (await import('../../../models/Lead')).default as unknown as ModelStatic<Model>;
    const Activity = (await import('../../../models/Activity')).default as unknown as ModelStatic<Model>;
    const { FieldLeadSource, ConnectSession, ConnectContact } = await import('../../../models/synapseConnectModels');
    const models = await import('../../../models');
    const sequenceService = await import('../../sequenceService');
    const EnterpriseIntake = (await import('../../../models/EnterpriseIntake')).default as unknown as { create: (...a: unknown[]) => unknown };
    ({ CARD_PHOTO_PER_SESSION: perSession, CARD_PHOTO_PER_IP_HOUR: perIpHour } = await import('../../../routes/aliCardPhotoRoutes'));

    await explain('pgcrypto', () => sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto'));
    for (const m of [Lead, Activity, FieldLeadSource, ConnectSession, ConnectContact]) await createFromModel(m as unknown as ModelStatic<Model>);
    await sequelize.query('CREATE TABLE IF NOT EXISTS lead_sources (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), slug VARCHAR(100) UNIQUE NOT NULL)');
    await sequelize.query('CREATE TABLE IF NOT EXISTS entry_points (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), source_id UUID NOT NULL, slug VARCHAR(100) NOT NULL, UNIQUE (source_id, slug))');
    const [reg] = await sequelize.query(`INSERT INTO lead_sources (slug) VALUES ('synapse-connect') RETURNING id`) as [Array<{ id: string }>, unknown];
    await sequelize.query(`INSERT INTO entry_points (source_id, slug) VALUES (:s, 'card_exchange')`, { replacements: { s: reg[0].id } });
    await sequelize.query(
      `INSERT INTO field_lead_sources (id, slug, code, name, kind, lead_source_id, is_default, is_active, created_at, updated_at)
       VALUES (:id, :slug, 'r8m3', 'CFO Roundtable', 'event', :reg, false, true, NOW(), NOW())`,
      { replacements: { id: SOURCE_ID, slug: SLUG, reg: reg[0].id } });

    jest.spyOn((models as unknown as { Campaign: { findOne: (...a: unknown[]) => unknown } }).Campaign, 'findOne')
      .mockResolvedValue({ id: 'camp-1', name: 'Inbound Warm Lead Nurture', status: 'active', sequence_id: 'seq-1' } as never);
    enrollSpy = jest.spyOn(sequenceService, 'enrollLeadInSequence').mockResolvedValue(undefined as never);
    intakeSpy = jest.spyOn(EnterpriseIntake, 'create');
  });

  afterAll(async () => { jest.restoreAllMocks(); await sequelize.close(); });

  beforeEach(async () => {
    await sequelize.query('TRUNCATE activities, leads, connect_sessions, connect_contacts RESTART IDENTITY');
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc55a-int-'));
    capReached = false;
    enrollSpy.mockClear(); intakeSpy.mockClear();
    for (const k of ['log', 'warn', 'error'] as const) jest.spyOn(console, k).mockImplementation(() => undefined);
  });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  const photo = (id: string) => `/api/ali/session/${id}/card-photo`;
  const exchange = (id: string) => `/api/ali/session/${id}/exchange`;
  const count = async (table: string) => Number(((await sequelize.query(`SELECT COUNT(*)::int AS n FROM ${table}`))[0] as Array<{ n: number }>)[0].n);
  const kept = (): string[] => fs.readdirSync(dir, { recursive: true }).map(String).filter((p) => fs.statSync(path.join(dir, p)).isFile());

  it('photo then Exchange (with their edit): one lead with form_type card_exchange under the event; the photo is not kept', async () => {
    const app = await freshApp();
    const sid = await newSession();
    const read = await request(app).post(photo(sid)).attach('file', jpeg, 'me.jpg');
    expect(read.status).toBe(200);
    expect(read.body.fields.company).toEqual({ value: 'Contoso Logistics', check: true });
    const { name, email } = read.body.fields;
    const res = await request(app).post(exchange(sid)).send({ name: name.value, email: email.value, company: 'Contoso Logistics Inc', interests: ['ai_for_business'], updates: false });
    expect(res.status).toBe(200);
    const rows = (await sequelize.query('SELECT * FROM leads'))[0] as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: 'rosa@contoso.example', company: 'Contoso Logistics Inc', form_type: 'card_exchange', source: 'synapse_connect', utm_campaign: SLUG });
    expect(String(rows[0].phone ?? '')).toBe(''); // the card's phone never reaches the lead
    expect(kept()).toEqual([]);
    expect(await count('connect_contacts')).toBe(0);
    expect(enrollSpy).not.toHaveBeenCalled();
    expect(intakeSpy).not.toHaveBeenCalled();
  });

  it('photo then leave: no lead, no contact, no activity, no file', async () => {
    const app = await freshApp();
    const sid = await newSession();
    await request(app).post(photo(sid)).attach('file', jpeg, 'me.jpg').expect(200);
    expect([await count('leads'), await count('connect_contacts'), await count('activities')]).toEqual([0, 0, 0]);
    expect(kept()).toEqual([]);
  });

  it('cap reached: empty fields with read false, and still nothing stored', async () => {
    capReached = true;
    const app = await freshApp();
    const sid = await newSession();
    const r = await request(app).post(photo(sid)).attach('file', jpeg, 'me.jpg');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ read: false, fields: { name: { value: null, check: false }, company: { value: null, check: false }, email: { value: null, check: false } } });
    expect(await count('leads')).toBe(0);
    expect(kept()).toEqual([]);
  });

  it('an unknown session (not in connect_sessions) is 404 and stores nothing', async () => {
    const app = await freshApp();
    const r = await request(app).post(photo('5e5a0000-0000-4000-8000-0000000009ff')).attach('file', jpeg, 'me.jpg');
    expect(r.status).toBe(404);
    expect(kept()).toEqual([]);
  });

  it('429 per IP plus session; a second session on the same IP still works', async () => {
    const app = await freshApp();
    const sid = await newSession();
    for (let i = 0; i < perSession; i += 1) await request(app).post(photo(sid)).attach('file', jpeg, 'me.jpg').expect(200);
    expect((await request(app).post(photo(sid)).attach('file', jpeg, 'me.jpg')).status).toBe(429);
    const other = await newSession();
    expect((await request(app).post(photo(other)).attach('file', jpeg, 'me.jpg')).status).toBe(200);
  });

  it(`429 at the IP-wide ceiling (${'20'} photos an hour) across many sessions`, async () => {
    expect(perIpHour).toBe(20);
    const app = await freshApp();
    for (let i = 0; i < perIpHour; i += 1) {
      const sid = await newSession();
      await request(app).post(photo(sid)).attach('file', jpeg, 'me.jpg').expect(200);
    }
    const last = await newSession();
    expect((await request(app).post(photo(last)).attach('file', jpeg, 'me.jpg')).status).toBe(429);
    expect(kept()).toEqual([]);
  });
});
