/**
 * OPT-IN INTEGRATION TEST (BE7.1): the brand's tracked links against a real Postgres.
 *
 * What only Postgres can prove:
 *  1. two mints at once leave one row (the derived primary key) and both callers get it;
 *  2. the /r/:code redirect sends the visitor on with the stored UTM values and click_count goes up by one;
 *  3. a clicked link is frozen, an unclicked one can be pointed elsewhere;
 *  4. the drafter's save uses the id it was given, and finish ties the link to the LinkedIn variant without link_url.
 *
 * Runs under scripts/ci/runIntegrationSuites.js. With no DATABASE_URL it SKIPS loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[brandTrackedLinks.integration] SKIPPED: no DATABASE_URL. The link key, the click count and the variant tie need a real Postgres.');
}

describeIfDb('Brand tracked links (requires DATABASE_URL)', () => {
  let sequelize: import('sequelize').Sequelize;
  let links: typeof import('../trackedLinks');
  let drafts: import('../drafterStore').DrafterStore;
  let tenantId: string;
  let brandId: string;
  const ITEM = '8f3a2c11-0000-4000-8000-0000000000a1';
  const SLOT = { local_date: '2027-01-19', slot_key: 'pm', pillar: 'proof_offer', format: 'text' };
  const one = async <T>(sql: string, replacements: Record<string, unknown>): Promise<T> => ((await sequelize.query(sql, { replacements }))[0] as T[])[0];
  const mint = (destination = links.brandLandingUrl(), itemId = ITEM) => links.mintOfferLink({ tenantId, brandId, itemId, slot: SLOT, destination });

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ensureMultiTenantSchema } = await import('../../../db/ensureMultiTenantSchema');
    const { ensureMarketingTrackingSchema } = await import('../../../db/ensureMarketingTrackingSchema');
    const { ensureContentOsSchema } = await import('../../../db/ensureContentOsSchema');
    const { ensureBrandGovernanceSchema } = await import('../../../db/ensureBrandGovernanceSchema');
    const { ensureBrandContentSchema } = await import('../../../db/ensureBrandContentSchema');
    links = await import('../trackedLinks');
    drafts = (await import('../drafterStore')).sequelizeDrafterStore;
    await ensureMultiTenantSchema();
    await ensureMarketingTrackingSchema();
    await ensureContentOsSchema();
    await ensureBrandGovernanceSchema();
    await ensureBrandContentSchema();
    await sequelize.query(`INSERT INTO tenants (slug, name) VALUES ('links-it', 'Links IT') ON CONFLICT (slug) DO NOTHING`);
    tenantId = (await one<{ id: string }>(`SELECT id FROM tenants WHERE slug = 'links-it'`, {})).id;
    brandId = (await one<{ id: string }>(
      `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
       VALUES (gen_random_uuid(), :tenantId, 'links-it', 'links-it', 'active', 'America/Chicago', NOW(), NOW())
       ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`, { tenantId },
    )).id;
    const { BrandDomain } = await import('../../../models');
    await BrandDomain.create({ tenant_id: tenantId, brand_id: brandId, hostname: new URL(links.brandLandingUrl()).hostname, purpose: 'web' } as never);
    (await import('../../journeyLinkRewriter')).__resetLinkableHostnameCache();
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  it('two mints at once leave one row; the redirect adds the UTM values and counts the click; then it is frozen', async () => {
    const [a, b] = await Promise.all([mint(), mint()]);
    expect(a.url).toBe(b.url);
    expect((await one<{ n: number }>(`SELECT count(*)::int AS n FROM tracked_links WHERE brand_id = :brandId`, { brandId })).n).toBe(1);

    const elsewhere = `${links.brandLandingUrl()}?door=learner`;
    expect((await mint(elsewhere)).destination).toBe(elsewhere);
    expect((await mint()).destination).toBe(links.brandLandingUrl());

    const express = (await import('express')).default;
    const request = (await import('supertest')).default;
    const app = express();
    app.use((await import('../../../routes/trackedLinkRedirectRoutes')).default);
    const res = await request(app).get(new URL(a.url).pathname).set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
    expect(res.status).toBe(302);
    expect(Object.fromEntries(new URL(res.headers.location).searchParams)).toEqual({
      utm_source: 'linkedin', utm_medium: 'organic_personal', utm_campaign: 'split-the-work-2027w03', utm_content: 'tue-pm_proof_offer_text', utm_term: 'ci_8f3a2c', tl: a.url.split('/').pop(),
    });

    // The count is written after the answer goes out: wait for it rather than guess a delay.
    let count = 0;
    for (let i = 0; i < 50 && count === 0; i += 1) {
      count = (await one<{ click_count: number }>(`SELECT click_count FROM tracked_links WHERE id = :id`, { id: a.id })).click_count;
      if (count === 0) await new Promise((r) => setTimeout(r, 100));
    }
    expect(count).toBe(1);
    expect(await mint(elsewhere)).toMatchObject({ destination: links.brandLandingUrl(), clicks: 1, reused: true });
  });

  it('the draft is saved under its chosen id and the variant carries the link id, never link_url', async () => {
    const { sequelizeIdeaStore } = await import('../ideaStore');
    const { sequelizePlanStore } = await import('../plannerStore');
    const meta = { source: 'typed', source_ref: null, pillar: 'proof_offer', state: 'new', capture_id: null, audio_key: null, transcription: null, note: false };
    const ideaId = (await sequelizeIdeaStore.create({ tenant_id: tenantId, brand_id: brandId, title: 'Idea', body: 'One workflow.', actor_admin_id: null, meta } as never)).id;
    const slotId = (await sequelizePlanStore.create({
      tenant_id: tenantId, brand_id: brandId, local_date: '2027-01-19', slot_key: 'pm', scheduled_for: new Date('2027-01-19T18:15:00Z'),
      pillar: 'proof_offer', format: 'text', fallback_format: null, cta_audience: 'business', reason: null,
    } as never)) as string;
    expect(await sequelizePlanStore.fill(brandId, slotId, ideaId, { state: 'planned', format: 'text', reason: null } as never)).toBe(true);

    const itemId = '8f3a2c11-0000-4000-8000-0000000000a2';
    const link = await mint(undefined, itemId);
    const saved = await drafts.save({
      id: itemId, tenant_id: tenantId, brand_id: brandId, slot_id: slotId, idea_id: ideaId, title: 'Offer', body: `One workflow, mapped.\n\n${link.url}`,
      content_type: 'text', destination_url: link.destination, metadata: { hasOffer: true, draft: { link: { tracked_link_id: link.id, url: link.url } } },
    });
    expect(saved).toEqual({ saved: true, item_id: itemId });
    await drafts.finish(itemId, link.id);
    expect(await one(`SELECT tracked_link_id, link_url FROM content_variants WHERE content_item_id = :itemId`, { itemId })).toEqual({ tracked_link_id: link.id, link_url: null });
  });

  it('retire archives an unused link and leaves a clicked one alone', async () => {
    const unused = await mint(undefined, '8f3a2c11-0000-4000-8000-0000000000a3');
    await links.sequelizeLinkStore.retire(unused.id);
    await links.sequelizeLinkStore.retire((await mint()).id);
    const status = async (id: string) => (await one<{ status: string }>(`SELECT status FROM tracked_links WHERE id = :id`, { id })).status;
    expect(await status(unused.id)).toBe('archived');
    expect(await status((await mint()).id)).toBe('active');
  });
});
