/**
 * SC2.2 integration tier: connectLeadBridge against real Postgres, through the REAL createLead, Lead model, activity
 * logger and registry lookups. The two side effects the plan forbids are watched at their boundaries:
 *   - warm-campaign enrollment: Campaign.findOne is stubbed to return an ACTIVE "Inbound Warm Lead Nurture" campaign
 *     with a sequence, and enrollLeadInSequence is spied, so any path that reached enrollment would be recorded;
 *   - enterprise intake: EnterpriseIntake.create is spied.
 *
 * Tables are built from the models' own attribute lists (references stripped), because createLead's INSERT ... RETURNING
 * names every Lead column and a hand-written stand-in would drift. lead_sources / entry_points are read only by id,
 * slug and source_id, so they are hand-written.
 *
 * Running it: CI's integration tier (scripts/ci/runIntegrationSuites.js) gives this suite its own database. Locally:
 *   docker run --rm -d --name pg-sc-bridge -p 55451:5432 -e POSTGRES_PASSWORD=pw postgres:16-alpine
 *   DATABASE_URL=postgres://postgres:pw@localhost:55451/postgres npx jest synapseConnectBridge.integration
 *   docker rm -f pg-sc-bridge
 * With no DATABASE_URL the suite SKIPS and says so. Never point it at production: it creates and truncates tables.
 */
import type { ModelStatic, Model } from 'sequelize';

jest.setTimeout(120_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[synapseConnectBridge.integration] SKIPPED: no DATABASE_URL. It is NOT evidence the bridge writes correctly unless it ran.');
}

describeIfDb('connectLeadBridge against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let bridge: typeof import('../connectLeadBridge');
  let Lead: ModelStatic<Model>;
  let enrollSpy: jest.SpyInstance;
  let campaignSpy: jest.SpyInstance;
  let intakeSpy: jest.SpyInstance;
  let registryId = '';
  const entryIds: Record<string, string> = {};

  const SOURCE = { id: '0f1e0000-0000-4000-8000-000000000001', slug: 'ai-summit-dallas-2027-01-12', lead_source_id: null as string | null };
  const input = (o: Record<string, unknown> = {}) => ({
    method: 'card_exchange' as const, name: 'Dana Reyes', email: 'dana@example.com', phone: '(214) 555-0100', company: 'Reyes Build',
    interest_area: 'enterprise', message: 'Estimates take a week.', consent_contact: true, fieldSource: SOURCE,
    correlationId: '7c0e0000-0000-4000-8000-000000000001', ...o,
  });

  const explain = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
    try { return await run(); } catch (err) { throw new Error(`${what} failed: ${(err as Error).message}`); }
  };

  /** CREATE TABLE from a model's attributes, minus foreign keys (the referenced tables are out of scope). */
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

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    Lead = (await import('../../../models/Lead')).default as unknown as ModelStatic<Model>;
    const Activity = (await import('../../../models/Activity')).default as unknown as ModelStatic<Model>;
    const models = await import('../../../models');
    const sequenceService = await import('../../sequenceService');
    const EnterpriseIntake = (await import('../../../models/EnterpriseIntake')).default as unknown as { create: (...a: unknown[]) => unknown };
    bridge = await import('../connectLeadBridge');

    await explain('pgcrypto', () => sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto'));
    await createFromModel(Lead);
    await createFromModel(Activity);
    await explain('creating lead_sources', () => sequelize.query(
      'CREATE TABLE IF NOT EXISTS lead_sources (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), slug VARCHAR(100) UNIQUE NOT NULL)'));
    await explain('creating entry_points', () => sequelize.query(
      'CREATE TABLE IF NOT EXISTS entry_points (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), source_id UUID NOT NULL, slug VARCHAR(100) NOT NULL, UNIQUE (source_id, slug))'));
    const [reg] = await sequelize.query(`INSERT INTO lead_sources (slug) VALUES ('synapse-connect') RETURNING id`) as [Array<{ id: string }>, unknown];
    registryId = reg[0].id;
    for (const slug of bridge.ARRIVAL_METHODS) {
      const [ep] = await sequelize.query('INSERT INTO entry_points (source_id, slug) VALUES (:s, :slug) RETURNING id', { replacements: { s: registryId, slug } }) as [Array<{ id: string }>, unknown];
      entryIds[slug] = ep[0].id;
    }

    // A live warm campaign WITH a sequence: if any path reached enrollment, enrollSpy would record it.
    campaignSpy = jest.spyOn((models as unknown as { Campaign: { findOne: (...a: unknown[]) => unknown } }).Campaign, 'findOne')
      .mockResolvedValue({ id: 'camp-1', name: 'Inbound Warm Lead Nurture', status: 'active', sequence_id: 'seq-1' } as never);
    enrollSpy = jest.spyOn(sequenceService, 'enrollLeadInSequence').mockResolvedValue(undefined as never);
    intakeSpy = jest.spyOn(EnterpriseIntake, 'create');
  });

  afterAll(async () => { jest.restoreAllMocks(); await sequelize.close(); });

  beforeEach(async () => {
    await sequelize.query('TRUNCATE activities, leads RESTART IDENTITY');
    campaignSpy.mockClear(); enrollSpy.mockClear(); intakeSpy.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  const leads = async () => (await sequelize.query('SELECT * FROM leads ORDER BY id')) [0] as Array<Record<string, unknown>>;
  const activities = async () => (await sequelize.query('SELECT * FROM activities ORDER BY created_at, id'))[0] as Array<Record<string, unknown>>;

  it('creates one lead with every source field, stamped with the registry entry point', async () => {
    const r = await bridge.bridgeToLead(input({ visitorId: null, industry: 'construction' }));
    expect(r.outcome).toBe('created');
    const rows = await leads();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      email: 'dana@example.com', source: 'synapse_connect', form_type: 'card_exchange', utm_source: 'business_card',
      utm_medium: 'in_person', utm_campaign: SOURCE.slug, interest_area: 'enterprise', consent_contact: true, page_url: '/ali',
      status: 'new', source_id: registryId, entry_point_id: entryIds.card_exchange, industry: 'construction',
    });
    expect(rows[0].recommended_offer ?? null).toBeNull();
    const acts = await activities();
    expect(acts).toHaveLength(1);
    expect(acts[0].metadata).toMatchObject({ subtype: 'synapse_connect', field_lead_source_id: SOURCE.id, outcome: 'created' });
  });

  it('the same email twice (any case) attaches to the same lead', async () => {
    await bridge.bridgeToLead(input());
    const again = await bridge.bridgeToLead(input({ email: 'DANA@Example.com', phone: '', correlationId: '7c0e0000-0000-4000-8000-000000000002' }));
    expect(again).toMatchObject({ outcome: 'attached', matchedBy: 'email' });
    expect(await leads()).toHaveLength(1);
    // One of each, in either order: activities.id is a random UUID and both rows can share a timestamp.
    expect((await activities()).map((a) => (a.metadata as { outcome: string }).outcome).sort()).toEqual(['attached', 'created']);
  });

  it('a retried call (same correlation id) adds no second activity: real JSONB lookup', async () => {
    await bridge.bridgeToLead(input());
    await bridge.bridgeToLead(input());
    expect(await leads()).toHaveLength(1);
    expect(await activities()).toHaveLength(1);
  });

  it('the same phone under a new email attaches to the same lead', async () => {
    await bridge.bridgeToLead(input());
    const again = await bridge.bridgeToLead(input({ email: 'dana.r@another.example', phone: '+1 214-555-0100' }));
    expect(again).toMatchObject({ outcome: 'attached', matchedBy: 'phone' });
    expect(await leads()).toHaveLength(1);
  });

  it('an existing lead from another source is not enrolled, not re-sourced, and gains one activity', async () => {
    await sequelize.query(`INSERT INTO leads (name, email, phone, source, form_type, status, created_at)
      VALUES ('Dana Reyes', 'dana@example.com', '2145550100', 'website', 'contact', 'contacted', NOW())`);
    const r = await bridge.bridgeToLead(input());
    expect(r).toMatchObject({ outcome: 'attached', matchedBy: 'email' });
    expect(enrollSpy).not.toHaveBeenCalled();
    expect(campaignSpy).not.toHaveBeenCalled();
    const rows = await leads();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'website', status: 'contacted' });
    expect(rows[0].entry_point_id ?? null).toBeNull();
  });

  it('a new Connect lead with a phone goes through createLead yet is never enrolled (EXTERNAL_SOURCES)', async () => {
    const r = await bridge.bridgeToLead(input());
    expect(r.outcome).toBe('created');
    expect(campaignSpy).not.toHaveBeenCalled();
    expect(enrollSpy).not.toHaveBeenCalled();
  });

  it('no enterprise intake is created on any path', async () => {
    await bridge.bridgeToLead(input());
    await bridge.bridgeToLead(input());
    await bridge.bridgeToLead(input({ email: 'x@y.example', phone: '(214) 555-0100' }));
    expect(intakeSpy).not.toHaveBeenCalled();
  });

  it('invalid input writes nothing', async () => {
    expect(await bridge.bridgeToLead(input({ email: 'nope' }))).toEqual({ outcome: 'refused', reason: 'invalid: email' });
    expect(await leads()).toHaveLength(0);
    expect(await activities()).toHaveLength(0);
  });
});
