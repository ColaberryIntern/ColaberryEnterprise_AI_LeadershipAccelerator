/**
 * OPT-IN INTEGRATION TEST (BE7.3): snapshots, results and the scorecard row against a real Postgres.
 *
 * What only Postgres can prove:
 *  1. the same post, source, day and length is one row however often it is written, and a blank keeps the old number;
 *  2. a batch that fails halfway leaves nothing behind;
 *  3. the Results queries read only this brand's live posts, human clicks and sign-ups, and only calls booked after it;
 *  4. a week has one scorecard row.
 *
 * Runs under scripts/ci/runIntegrationSuites.js. With no DATABASE_URL it SKIPS loudly. Never point it at production.
 */
import type { Numbers, SnapshotWrite } from '../performanceStore';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) console.warn('[brandPerformance.integration] SKIPPED: no DATABASE_URL. The upsert and the Results queries need a real Postgres.');

describeIfDb('Performance snapshots and results (requires DATABASE_URL)', () => {
  let sequelize: import('sequelize').Sequelize;
  let perf: typeof import('../performanceStore');
  let results: typeof import('../resultsStore');
  let links: typeof import('../trackedLinks');
  let tenantId: string;
  let brandId: string;
  let otherBrandId: string;
  let post: string;
  let otherPost: string;
  const SLOT = { local_date: '2027-01-19', slot_key: 'pm', pillar: 'proof_offer', format: 'text' };
  const rows = async <T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> => (await sequelize.query(sql, { replacements }))[0] as T[];

  const brandRow = async (slug: string): Promise<string> => (await rows<{ id: string }>(
    `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
     VALUES (gen_random_uuid(), :tenantId, :slug, :slug, 'active', 'America/Chicago', NOW(), NOW())
     ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`, { tenantId, slug },
  ))[0].id;
  const item = async (brand: string, title: string): Promise<string> => (await rows<{ id: string }>(
    `INSERT INTO content_items (tenant_id, brand_id, title, status, human_approved) VALUES (:tenantId, :brand, :title, 'published', true) RETURNING id`, { tenantId, brand, title },
  ))[0].id;
  const publish = (brand: string, itemId: string, externalId: string, status = 'live', provider = 'linkedin') => rows(
    `INSERT INTO external_publications (tenant_id, brand_id, content_item_id, provider, external_id, permalink, published_at, current_status)
     VALUES (:tenantId, :brand, :itemId, :provider, :externalId, 'https://www.linkedin.com/feed/update/x', '2027-01-19T22:30:00Z', :status)`,
    { tenantId, brand, itemId, externalId, status, provider },
  );
  const write = (numbers: Partial<Numbers>, over: Partial<SnapshotWrite> = {}): SnapshotWrite => ({
    brandId, subject: { kind: 'post', id: post }, source: 'import', capturedOn: '2027-01-25', periodDays: 7,
    numbers: { ...perf.NO_NUMBERS, ...numbers }, externalRef: 'share:1', enteredBy: null, ...over,
  });

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { BrandDomain } = await import('../../../models');
    // Only the columns this feature reads: the full tables reference much of the rest of the schema.
    await rows(`CREATE TABLE IF NOT EXISTS leads (id SERIAL PRIMARY KEY, name VARCHAR(255), email VARCHAR(255))`);
    await rows(`CREATE TABLE IF NOT EXISTS visitors (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), fingerprint VARCHAR(64) UNIQUE, lead_id INTEGER)`);
    await rows(`CREATE TABLE IF NOT EXISTS page_events (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), visitor_id UUID, lead_id INTEGER, page_url VARCHAR(2000), timestamp TIMESTAMPTZ NOT NULL)`);
    await rows(`CREATE TABLE IF NOT EXISTS enterprise_intakes (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lead_id INTEGER, meeting_start TIMESTAMPTZ)`);
    await rows(`CREATE TABLE IF NOT EXISTS strategy_calls (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lead_id INTEGER, status VARCHAR(20) NOT NULL, created_at TIMESTAMPTZ NOT NULL)`);
    await (await import('../../../db/ensureMultiTenantSchema')).ensureMultiTenantSchema();
    await (await import('../../../db/ensureMarketingTrackingSchema')).ensureMarketingTrackingSchema();
    await (await import('../../../db/ensureContentOsSchema')).ensureContentOsSchema();
    await (await import('../../../db/ensurePublishingSchema')).ensurePublishingSchema();
    await (await import('../../../db/ensureBrandGovernanceSchema')).ensureBrandGovernanceSchema();
    await (await import('../../../db/ensureBrandContentSchema')).ensureBrandContentSchema();
    perf = await import('../performanceStore');
    results = await import('../resultsStore');
    links = await import('../trackedLinks');
    await rows(`INSERT INTO tenants (slug, name) VALUES ('colaberry', 'Colaberry') ON CONFLICT (slug) DO NOTHING`);
    tenantId = (await rows<{ id: string }>(`SELECT id FROM tenants WHERE slug = 'colaberry'`))[0].id;
    brandId = await brandRow('split-the-work');
    otherBrandId = await brandRow('another-brand');
    const hostname = new URL(links.brandLandingUrl()).hostname;
    await BrandDomain.findOrCreate({ where: { hostname }, defaults: { tenant_id: tenantId, brand_id: brandId, hostname, purpose: 'web' } as never });
    (await import('../../journeyLinkRewriter')).__resetLinkableHostnameCache();
    post = await item(brandId, 'Month end close');
    otherPost = await item(otherBrandId, 'Not ours');
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  it('the same import twice is one row; a blank keeps the old number and a new number replaces it', async () => {
    const store = perf.sequelizePerformanceStore;
    expect(await store.save([write({ impressions: 900, engagements: 31 })])).toEqual({ created: 1, updated: 0 });
    expect(await store.save([write({ impressions: 900, engagements: 31 })])).toEqual({ created: 0, updated: 1 });
    expect(await store.save([write({ impressions: 950 })])).toEqual({ created: 0, updated: 1 });
    // Another source and another day are other facts, so other rows.
    expect(await store.save([write({ impressions: 10 }, { source: 'manual', periodDays: 0 }), write({ impressions: 20 }, { capturedOn: '2027-02-01' })])).toEqual({ created: 2, updated: 0 });
    const all = await store.snapshots(brandId);
    expect(all).toHaveLength(3);
    expect(all.find((s) => s.source === 'import' && s.captured_on === '2027-01-25')).toMatchObject({
      subject: { kind: 'post', id: post }, period_days: 7, numbers: { impressions: 950, engagements: 31, reactions: null },
    });
    expect(await store.knownRefs(brandId)).toEqual([{ ref: 'share:1', itemId: post }]);
    expect(await store.snapshots(otherBrandId)).toEqual([]);
  });

  it('two imports at once still leave one row', async () => {
    const store = perf.sequelizePerformanceStore;
    const same = () => store.save([write({ impressions: 5 }, { capturedOn: '2027-03-01' })]);
    const done = await Promise.all([same(), same(), same()]);
    expect(done.reduce((n, r) => n + r.created, 0)).toBe(1);
    expect((await store.snapshots(brandId)).filter((s) => s.captured_on === '2027-03-01')).toHaveLength(1);
  });

  it('a batch with one bad row writes nothing', async () => {
    const store = perf.sequelizePerformanceStore;
    const before = (await store.snapshots(brandId)).length;
    await expect(store.save([write({ impressions: 1 }, { capturedOn: '2027-04-01' }), write({ impressions: -1 }, { capturedOn: '2027-04-02' })])).rejects.toThrow();
    expect(await store.snapshots(brandId)).toHaveLength(before);
  });

  it('published: this brand, live, on LinkedIn, each post once', async () => {
    const gone = await item(brandId, 'Taken down');
    const draft = await item(brandId, 'Never published');
    await publish(brandId, post, 'urn:li:ugcPost:1');
    await publish(brandId, post, 'urn:li:ugcPost:2');
    await publish(brandId, gone, 'urn:li:ugcPost:3', 'removed');
    await publish(otherBrandId, otherPost, 'urn:li:ugcPost:4');
    const got = await perf.sequelizePerformanceStore.published(brandId);
    expect(got.map((p) => p.subject)).toEqual([{ kind: 'post', id: post }]);
    expect(got[0]).toMatchObject({ title: 'Month end close', published_at: '2027-01-19T22:30:00.000Z' });
    expect(got.some((p) => p.subject.id === draft)).toBe(false);
  });

  it('clicks: people only, with the post the link was made for', async () => {
    const link = await links.mintOfferLink({ tenantId, brandId, itemId: post, slot: SLOT, destination: links.brandLandingUrl() });
    const click = (bot: boolean) => rows(`INSERT INTO link_clicks (tracked_link_id, brand_id, is_bot, occurred_at) VALUES (:id, :brandId, :bot, '2027-01-20T15:00:00Z')`, { id: link.id, brandId, bot });
    await click(false);
    await click(true);
    await click(false);
    const got = await results.sequelizeResultsStore.clicks(brandId);
    expect(got).toHaveLength(2);
    expect(got[0]).toMatchObject({ ref: post, at: '2027-01-20T15:00:00.000Z' });
    expect(await results.sequelizeResultsStore.clicks(otherBrandId)).toEqual([]);
  });

  it('sign-ups: a call counts when it was made after the brand and not cancelled', async () => {
    const join = async (name: string, meta: Record<string, unknown> = { signed_up_at: '2027-01-20T16:00:00.000Z' }): Promise<number> => {
      const [lead] = await rows<{ id: number }>(`INSERT INTO leads (name, email) VALUES (:name, :email) RETURNING id`, { name, email: `${name}@example.com` });
      await rows(`INSERT INTO lead_tenant_contexts (lead_id, tenant_id, brand_id, relationship_type, metadata, created_at) VALUES (:id, :tenantId, :brandId, 'prospect', CAST(:meta AS JSONB), '2027-01-20T16:00:00Z')`,
        { id: lead.id, tenantId, brandId, meta: JSON.stringify(meta) });
      return lead.id;
    };
    const call = (leadId: number, status: string, at: string) => rows(`INSERT INTO strategy_calls (lead_id, status, created_at) VALUES (:leadId, :status, :at)`, { leadId, status, at });
    const [meeting, booked, cancelled, earlier] = [await join('meeting'), await join('booked'), await join('cancelled'), await join('earlier')];
    const visitorOnly = await join('visitor-only', {});
    await rows(`INSERT INTO enterprise_intakes (lead_id, meeting_start) VALUES (:meeting, '2027-01-25T16:00:00Z')`, { meeting });
    await call(booked, 'scheduled', '2027-01-21T16:00:00Z');
    await call(cancelled, 'cancelled', '2027-01-21T16:00:00Z');
    await call(earlier, 'completed', '2026-12-01T16:00:00Z');
    const got = new Map((await results.sequelizeResultsStore.signups(brandId)).map((s) => [s.lead_id, s.booked]));
    expect(got.get(meeting)).toMatch(/^meeting:/);
    expect(got.get(booked)).toMatch(/^call:/);
    expect(got.get(cancelled)).toBeNull();
    expect(got.get(earlier)).toBeNull();
    expect(got.has(visitorOnly)).toBe(false);
  });

  it('slots: both end days are in, the day after is not', async () => {
    const slot = (date: string, itemId: string | null) => rows(
      `INSERT INTO content_plan_slots (tenant_id, brand_id, local_date, slot_key, scheduled_for, pillar, format, content_item_id) VALUES (:tenantId, :brandId, :date, 'am', CAST(:date AS DATE) + INTERVAL '14 hours', 'proof_offer', 'text', :itemId)`,
      { tenantId, brandId, date, itemId });
    await slot('2027-01-18', post);
    await slot('2027-01-24', null);
    await slot('2027-01-25', null);
    const got = await results.sequelizeResultsStore.slots(brandId, '2027-01-18', '2027-01-24');
    expect(got.map((s) => [s.local_date, s.title, s.human_approved])).toEqual([['2027-01-18', 'Month end close', true], ['2027-01-24', null, false]]);
  });

  it('a week has one scorecard row, and the first one stays', async () => {
    const deps = (await import('../scorecardJob')).defaultScorecardDeps();
    const record = (ref: string) => deps.record({ brandId, weekStart: '2027-01-18', sentAt: new Date('2027-01-25T13:00:00Z'), messageRef: ref, numbers: { ref } as never });
    expect(await deps.alreadySent(brandId, '2027-01-18')).toBe(false);
    await record('first');
    await record('second');
    expect(await deps.alreadySent(brandId, '2027-01-18')).toBe(true);
    expect(await rows(`SELECT message_ref FROM brand_content_scorecards WHERE brand_id = :brandId`, { brandId })).toEqual([{ message_ref: 'first' }]);
    const read = await deps.read(brandId, '2027-01-18');
    expect(read.published.length).toBeGreaterThan(0);
    expect(read.slots.length).toBeGreaterThan(0);
    // Release 5, W5: the grid changes waiting for Ali are read with the rest; only pending ones count.
    const proposal = (state: string, to: string) => rows(
      `INSERT INTO brand_content_grid_proposals (brand_id, week_start, slot_key, field, from_value, to_value, reason, evidence, state)
       VALUES (:brandId, '2027-01-18', 'wed.am', 'format', 'text', :to, 'r', '{}'::jsonb, :state)`, { brandId, to, state });
    await proposal('pending', 'document');
    await proposal('dismissed', 'long_text');
    expect((await deps.read(brandId, '2027-01-18')).pending?.n).toBe(1);
  });
});
