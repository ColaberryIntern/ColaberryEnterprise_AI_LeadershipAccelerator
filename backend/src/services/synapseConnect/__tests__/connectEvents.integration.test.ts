/**
 * SC8.2 integration tier: card taps against real Postgres, through the REAL routers (events and exchange), the real
 * tap store (INSERT ... ON CONFLICT DO NOTHING RETURNING, the lead join) and the real Activity summary.
 *
 * - taps then an exchange: the lead's card visit lists them in order, and one Activity summary is written;
 * - an existing lead who exchanges: the taps join that lead;
 * - a replayed batch adds nothing; the seeded answer text never appears in connect_events.
 *
 * connect_events is created from the schema statements themselves (SYNAPSE_CONNECT_SCHEMA_STATEMENTS), so the DDL the
 * boot runs is the DDL under test. Other tables come from their models (the synapseConnectExchange.integration pattern).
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
  console.warn('[connectEvents.integration] SKIPPED: no DATABASE_URL. It is NOT evidence card taps are stored unless it ran.');
}

describeIfDb('Synapse Connect card taps against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let request: typeof import('supertest');
  let cardVisitsForLead: typeof import('../connectEvents').cardVisitsForLead;
  const SOURCE_ID = '0f1e0000-0000-4000-8000-0000000000b1';
  const ANSWER = 'We run a 40-person construction company in Dallas and lose hours chasing change orders.';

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
    const app = express();
    app.use(express.json());
    mountSynapseConnect(app, { publicRouter: createAliPublicRouter() }, true);
    return app;
  }

  let n = 0;
  async function newSession(answer: string | null = null): Promise<string> {
    n += 1;
    const id = `5e550000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    await sequelize.query(
      'INSERT INTO connect_sessions (id, field_lead_source_id, correlation_id, answer_text, model_calls, created_at, updated_at) VALUES (:id, :s, :c, :a, 0, NOW(), NOW())',
      { replacements: { id, s: SOURCE_ID, c: '7c0e0000-0000-4000-8000-000000000001', a: answer } });
    return id;
  }

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    request = (await import('supertest')).default;
    ({ cardVisitsForLead } = await import('../connectEvents'));
    const Lead = (await import('../../../models/Lead')).default as unknown as ModelStatic<Model>;
    const Activity = (await import('../../../models/Activity')).default as unknown as ModelStatic<Model>;
    const { FieldLeadSource, ConnectSession } = await import('../../../models/synapseConnectModels');
    const { SYNAPSE_CONNECT_SCHEMA_STATEMENTS } = await import('../../../db/ensureSynapseConnectSchema');
    const models = await import('../../../models');
    const sequenceService = await import('../../sequenceService');

    await explain('pgcrypto', () => sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto'));
    for (const m of [Lead, Activity, FieldLeadSource, ConnectSession]) await createFromModel(m as unknown as ModelStatic<Model>);
    for (const sql of SYNAPSE_CONNECT_SCHEMA_STATEMENTS.filter((s) => /connect_events/.test(s))) await explain('connect_events DDL', () => sequelize.query(sql));
    await explain('creating lead_sources', () => sequelize.query(
      'CREATE TABLE IF NOT EXISTS lead_sources (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), slug VARCHAR(100) UNIQUE NOT NULL)'));
    await explain('creating entry_points', () => sequelize.query(
      'CREATE TABLE IF NOT EXISTS entry_points (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), source_id UUID NOT NULL, slug VARCHAR(100) NOT NULL, UNIQUE (source_id, slug))'));
    const [reg] = await sequelize.query(`INSERT INTO lead_sources (slug) VALUES ('synapse-connect') RETURNING id`) as [Array<{ id: string }>, unknown];
    await sequelize.query(`INSERT INTO entry_points (source_id, slug) VALUES (:s, 'card_exchange')`, { replacements: { s: reg[0].id } });
    await sequelize.query(
      `INSERT INTO field_lead_sources (id, slug, code, name, kind, lead_source_id, is_default, is_active, created_at, updated_at)
       VALUES (:id, 'chamber-lunch-2027-01', 'c4t2', 'Chamber lunch', 'event', :reg, false, true, NOW(), NOW())`,
      { replacements: { id: SOURCE_ID, reg: reg[0].id } });
    // Watched boundary, as in the exchange suite: nothing on this path may enroll the lead in a warm sequence.
    jest.spyOn((models as unknown as { Campaign: { findOne: (...a: unknown[]) => unknown } }).Campaign, 'findOne').mockResolvedValue(null as never);
    jest.spyOn(sequenceService, 'enrollLeadInSequence').mockResolvedValue(undefined as never);
  });

  afterAll(async () => { jest.restoreAllMocks(); await sequelize.close(); });

  beforeEach(async () => {
    await sequelize.query('TRUNCATE activities, leads, connect_events, connect_sessions RESTART IDENTITY CASCADE');
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  const tapsUrl = (id: string) => `/api/ali/session/${id}/events`;
  const exchangeUrl = (id: string) => `/api/ali/session/${id}/exchange`;
  const exchange = (email: string) => ({ name: 'Dana Reyes', email, interests: ['ai_for_business'], updates: false });
  const TAPS = { taps: [
    { seq: 1, name: 'tile_open', target: 'ai_training' },
    { seq: 2, name: 'answer_sent' },
    { seq: 3, name: 'opportunity_open', target: 'construction.change_order_capture' },
  ] };
  const leadIdFor = async (email: string): Promise<number> =>
    ((await sequelize.query('SELECT id FROM leads WHERE lower(email) = :e', { replacements: { e: email } }))[0] as Array<{ id: number }>)[0].id;

  it('taps then an exchange: the lead lists them in order, with one Activity summary', async () => {
    const app = await freshApp();
    const sid = await newSession();
    expect((await request(app).post(tapsUrl(sid)).send(TAPS)).body).toEqual({ accepted: 3, dropped: 0 });
    await request(app).post(exchangeUrl(sid)).send(exchange('dana@example.com')).expect(200);
    const leadId = await leadIdFor('dana@example.com');
    const visits = await cardVisitsForLead(leadId);
    expect(visits).toHaveLength(1);
    expect(visits[0]).toMatchObject({ session_id: sid, confirmed: false });
    expect(visits[0].taps.map((t) => [t.name, t.target])).toEqual([['tile_open', 'ai_training'], ['answer_sent', null], ['opportunity_open', 'construction.change_order_capture']]);
    const summaries = (await sequelize.query(`SELECT subject, metadata FROM activities WHERE metadata->>'subtype' = 'synapse_connect_taps'`))[0] as Array<{ subject: string; metadata: Record<string, unknown> }>;
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({ subject: 'Synapse Connect: explored the card (3 taps)', metadata: { session_id: sid, taps: 3 } });
    // A second exchange on the same visit attaches; the summary is not written twice.
    await request(app).post(exchangeUrl(sid)).send(exchange('dana@example.com')).expect(200);
    expect(((await sequelize.query(`SELECT COUNT(*)::int AS c FROM activities WHERE metadata->>'subtype' = 'synapse_connect_taps'`))[0] as Array<{ c: number }>)[0].c).toBe(1);
  });

  it('an existing lead who exchanges: the taps join that lead', async () => {
    const app = await freshApp();
    // The lead exists before this visit: an earlier visit (no taps) made it.
    await request(app).post(exchangeUrl(await newSession())).send(exchange('lee@example.com')).expect(200);
    const existing = await leadIdFor('lee@example.com');
    const sid = await newSession();
    await request(app).post(tapsUrl(sid)).send(TAPS).expect(200);
    await request(app).post(exchangeUrl(sid)).send(exchange('Lee@Example.com')).expect(200);
    expect(((await sequelize.query('SELECT COUNT(*)::int AS c FROM leads'))[0] as Array<{ c: number }>)[0].c).toBe(1);
    expect((await cardVisitsForLead(existing)).map((v) => v.taps.length)).toEqual([3]);
  });

  it('a replayed batch adds nothing, and the visit\'s answer text never lands in connect_events', async () => {
    const app = await freshApp();
    const sid = await newSession(ANSWER);
    await request(app).post(tapsUrl(sid)).send(TAPS).expect(200);
    expect((await request(app).post(tapsUrl(sid)).send(TAPS)).body).toEqual({ accepted: 0, dropped: 0 });
    const rows = (await sequelize.query('SELECT * FROM connect_events WHERE session_id = :s ORDER BY seq', { replacements: { s: sid } }))[0] as Array<Record<string, unknown>>;
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3]);
    expect(JSON.stringify(rows)).not.toContain('construction company');
  });

  it('deleting a visit removes its taps (ON DELETE CASCADE)', async () => {
    const app = await freshApp();
    const sid = await newSession();
    await request(app).post(tapsUrl(sid)).send(TAPS).expect(200);
    await sequelize.query('DELETE FROM connect_sessions WHERE id = :s', { replacements: { s: sid } });
    expect(((await sequelize.query('SELECT COUNT(*)::int AS c FROM connect_events'))[0] as Array<{ c: number }>)[0].c).toBe(0);
  });
});
