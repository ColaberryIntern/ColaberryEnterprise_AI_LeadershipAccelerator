/**
 * OPT-IN INTEGRATION TEST (BE7.2): lead attribution against a real Postgres.
 *
 * What only Postgres can prove:
 *  1. the link codes come out of real page view addresses, and only for this lead;
 *  2. the form and the visitor match running at once leave one row, with both facts on it;
 *  3. running it again leaves the row as it was, and no consent is written;
 *  4. the lead view names the first and last post.
 *
 * Runs under scripts/ci/runIntegrationSuites.js. With no DATABASE_URL it SKIPS loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) console.warn('[brandAttribution.integration] SKIPPED: no DATABASE_URL. The page view query and the row lock need a real Postgres.');

describeIfDb('Lead attribution (requires DATABASE_URL)', () => {
  let sequelize: import('sequelize').Sequelize;
  let attribution: typeof import('../contentAttribution');
  let links: typeof import('../trackedLinks');
  let tenantId: string;
  let brandId: string;
  const ITEMS = ['8f3a2c11-0000-4000-8000-0000000000b1', '8f3a2c11-0000-4000-8000-0000000000b2'];
  const SLOT = { local_date: '2027-01-19', slot_key: 'pm', pillar: 'proof_offer', format: 'text' };
  const rows = async <T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> => (await sequelize.query(sql, { replacements }))[0] as T[];
  const codes: string[] = [];

  async function person(name: string): Promise<{ leadId: number; visitorId: string }> {
    const [lead] = await rows<{ id: number }>(`INSERT INTO leads (name, email) VALUES (:name, :email) RETURNING id`, { name, email: `${name}@example.com` });
    const [visitor] = await rows<{ id: string }>(`INSERT INTO visitors (fingerprint, lead_id) VALUES (:fp, :leadId) RETURNING id`, { fp: `fp-${name}`, leadId: lead.id });
    return { leadId: lead.id, visitorId: visitor.id };
  }
  async function view(p: { visitorId: string }, url: string, at: string, leadId: number | null = null): Promise<void> {
    await rows(`INSERT INTO page_events (visitor_id, lead_id, page_url, timestamp) VALUES (:v, :leadId, :url, :at)`, { v: p.visitorId, leadId, url, at });
  }
  const contexts = (leadId: number) => rows<{ metadata: Record<string, any>; consent_contact: boolean | null }>(`SELECT metadata, consent_contact FROM lead_tenant_contexts WHERE lead_id = :leadId`, { leadId });

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { BrandDomain } = await import('../../../models');
    // Only the columns this feature reads: the full tables reference much of the rest of the schema.
    await rows(`CREATE TABLE IF NOT EXISTS leads (id SERIAL PRIMARY KEY, name VARCHAR(255), email VARCHAR(255))`);
    await rows(`CREATE TABLE IF NOT EXISTS visitors (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), fingerprint VARCHAR(64) UNIQUE, lead_id INTEGER)`);
    await rows(`CREATE TABLE IF NOT EXISTS page_events (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), visitor_id UUID, lead_id INTEGER, page_url VARCHAR(2000), timestamp TIMESTAMPTZ NOT NULL)`);
    await (await import('../../../db/ensureMultiTenantSchema')).ensureMultiTenantSchema();
    await (await import('../../../db/ensureMarketingTrackingSchema')).ensureMarketingTrackingSchema();
    await (await import('../../../db/ensureContentOsSchema')).ensureContentOsSchema();
    await (await import('../../../db/ensurePublishingSchema')).ensurePublishingSchema();
    await (await import('../../../db/ensureBrandGovernanceSchema')).ensureBrandGovernanceSchema();
    await (await import('../../../db/ensureBrandContentSchema')).ensureBrandContentSchema();
    attribution = await import('../contentAttribution');
    links = await import('../trackedLinks');
    await rows(`INSERT INTO tenants (slug, name) VALUES ('colaberry', 'Colaberry') ON CONFLICT (slug) DO NOTHING`);
    tenantId = (await rows<{ id: string }>(`SELECT id FROM tenants WHERE slug = 'colaberry'`))[0].id;
    brandId = (await rows<{ id: string }>(
      `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
       VALUES (gen_random_uuid(), :tenantId, 'split-the-work', 'Split the Work', 'active', 'America/Chicago', NOW(), NOW())
       ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`, { tenantId },
    ))[0].id;
    await BrandDomain.findOrCreate({ where: { hostname: new URL(links.brandLandingUrl()).hostname }, defaults: { tenant_id: tenantId, brand_id: brandId, hostname: new URL(links.brandLandingUrl()).hostname, purpose: 'web' } as never });
    (await import('../../journeyLinkRewriter')).__resetLinkableHostnameCache();
    for (const itemId of ITEMS) {
      const made = await links.mintOfferLink({ tenantId, brandId, itemId, slot: SLOT, destination: links.brandLandingUrl() });
      codes.push(made.url.split('/').pop() as string);
    }
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  const SIGNED_UP = new Date('2027-01-21T10:00:00Z');

  it('two posts, then a form: first and last are right, one row, and a rerun changes nothing', async () => {
    const p = await person('two-posts');
    await view(p, `https://x.co/split-the-work?utm_source=linkedin&tl=${codes[1]}#doors`, '2027-01-20T10:00:00Z');
    await view(p, `https://x.co/split-the-work?tl=${codes[0]}`, '2027-01-18T10:00:00Z', p.leadId);
    await view(p, 'https://x.co/split-the-work?html=ABCD&tl=abcd', '2027-01-17T10:00:00Z');
    const note = () => attribution.noteLeadContent({ leadId: p.leadId });
    // The sign-up is dated after the views, not by the real clock: views dated after the real clock fell after a real-clock
    // sign-up and were cut whenever the form won the row lock (BE7.4 grade: red once, green once on the same code).
    const form = () => attribution.noteLeadContent({ leadId: p.leadId, pageUrl: '/demo-pilot?from=split-the-work', heardFrom: 'referral', form: 'demo_pilot' }, undefined, () => SIGNED_UP);
    await Promise.all([note(), form(), note()]);
    const [row, ...more] = await contexts(p.leadId);
    expect(more).toEqual([]);
    expect(row.metadata.content_attribution).toMatchObject({ first: { content_item_id: ITEMS[0], at: '2027-01-18T10:00:00.000Z' }, last: { content_item_id: ITEMS[1], at: '2027-01-20T10:00:00.000Z' } });
    expect(row.metadata.self_reported.answer).toBe('referral');
    expect(row.consent_contact ?? false).toBe(false);
    await view(p, `https://x.co/split-the-work?tl=${codes[0]}`, '2027-01-22T10:00:00Z');
    await note();
    expect((await contexts(p.leadId))[0].metadata).toEqual(row.metadata);
  });

  it('a view filed under another person is theirs, even on a shared computer', async () => {
    const a = await person('shared-first');
    const b = await person('shared-second');
    await view(b, `https://x.co/split-the-work?tl=${codes[0]}`, '2027-01-18T10:00:00Z', a.leadId);
    await attribution.noteLeadContent({ leadId: b.leadId, pageUrl: '/monday-build?from=split-the-work' });
    const mine = (await attribution.listBrandLeads(brandId)).find((l) => l.lead_id === b.leadId);
    expect(mine?.tracked).toEqual({ source: 'direct_or_unknown', label: 'direct or unknown', first: null, last: null });
  });

  it('the watch link is the newest video still live: not a picture post, not one taken down', async () => {
    const { latestVideoUrl } = await import('../landingPage');
    expect(await latestVideoUrl(brandId)).toBeNull();
    const publish = async (name: string, mime: string, at: string, removed: string | null = null): Promise<void> => {
      const [item] = await rows<{ id: string }>(`INSERT INTO content_items (tenant_id, brand_id, title) VALUES (:tenantId, :brandId, :name) RETURNING id`, { tenantId, brandId, name });
      const [media] = await rows<{ id: string }>(`INSERT INTO media_assets (tenant_id, brand_id, storage_key, mime_type) VALUES (:tenantId, :brandId, :name, :mime) RETURNING id`, { tenantId, brandId, name, mime });
      await rows(`INSERT INTO content_item_media (content_item_id, media_asset_id) VALUES (:i, :m)`, { i: item.id, m: media.id });
      await rows(`INSERT INTO external_publications (tenant_id, brand_id, content_item_id, provider, external_id, permalink, published_at, removed_at)
        VALUES (:tenantId, :brandId, :i, 'linkedin', :name, :url, :at, :removed)`, { tenantId, brandId, i: item.id, name, url: `https://www.linkedin.com/feed/update/${name}/`, at, removed });
    };
    await publish('old-video', 'video/mp4', '2027-01-10T12:00:00Z');
    await publish('new-video', 'video/mp4', '2027-01-12T12:00:00Z');
    await publish('picture', 'image/png', '2027-01-14T12:00:00Z');
    await publish('gone-video', 'video/mp4', '2027-01-15T12:00:00Z', '2027-01-16T12:00:00Z');
    expect(await latestVideoUrl(brandId)).toBe('https://www.linkedin.com/feed/update/new-video/');
  });
});
