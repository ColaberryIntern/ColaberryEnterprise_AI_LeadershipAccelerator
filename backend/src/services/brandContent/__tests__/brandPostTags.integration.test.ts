/**
 * OPT-IN INTEGRATION TEST (Release 5, W1): post tags against a real Postgres.
 *
 * What only Postgres can prove:
 *  1. the one-statement upsert: the same tags twice are one row, and tagging the kind then the format keeps both;
 *  2. "a live LinkedIn post of this brand" is read from external_publications, so another brand's post and a draft are refused;
 *  3. published() reads the tag over the slot's pillar and format, says 'composer' for a post with no slot, and the idea's
 *     source for a planned post.
 *
 * Runs under scripts/ci/runIntegrationSuites.js. With no DATABASE_URL it SKIPS loudly. Never point it at production.
 */
export {}; // a module, so HAS_DB does not clash with other import-free test files under tsconfig.test.json
const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) console.warn('[brandPostTags.integration] SKIPPED: no DATABASE_URL. The tag upsert and the published() joins need a real Postgres.');

describeIfDb('Post tags (requires DATABASE_URL)', () => {
  let sequelize: import('sequelize').Sequelize;
  let tags: typeof import('../postTagStore');
  let perf: typeof import('../performanceStore');
  let tenantId: string;
  let brandId: string;
  let otherBrandId: string;
  const rows = async <T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> => (await sequelize.query(sql, { replacements }))[0] as T[];

  const brandRow = async (slug: string): Promise<string> => (await rows<{ id: string }>(
    `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
     VALUES (gen_random_uuid(), :tenantId, :slug, :slug, 'active', 'America/Chicago', NOW(), NOW())
     ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`, { tenantId, slug },
  ))[0].id;
  const item = async (brand: string, title: string, status = 'published', metadata: Record<string, unknown> = {}): Promise<string> => (await rows<{ id: string }>(
    `INSERT INTO content_items (tenant_id, brand_id, title, status, human_approved, metadata) VALUES (:tenantId, :brand, :title, :status, true, CAST(:meta AS JSONB)) RETURNING id`,
    { tenantId, brand, title, status, meta: JSON.stringify(metadata) },
  ))[0].id;
  const publish = (brand: string, itemId: string, externalId: string) => rows(
    `INSERT INTO external_publications (tenant_id, brand_id, content_item_id, provider, external_id, permalink, published_at, current_status)
     VALUES (:tenantId, :brand, :itemId, 'linkedin', :externalId, 'https://www.linkedin.com/feed/update/x', '2027-01-19T22:30:00Z', 'live')`,
    { tenantId, brand, itemId, externalId },
  );
  const slot = (date: string, itemId: string, ideaId: string | null, pillar: string, format: string) => rows(
    `INSERT INTO content_plan_slots (tenant_id, brand_id, local_date, slot_key, scheduled_for, pillar, format, content_item_id, idea_item_id)
     VALUES (:tenantId, :brandId, :date, 'am', CAST(:date AS DATE) + INTERVAL '14 hours', :pillar, :format, :itemId, :ideaId)`,
    { tenantId, brandId, date, itemId, ideaId, pillar, format },
  );

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    await (await import('../../../db/ensureMultiTenantSchema')).ensureMultiTenantSchema();
    await (await import('../../../db/ensureMarketingTrackingSchema')).ensureMarketingTrackingSchema();
    await (await import('../../../db/ensureContentOsSchema')).ensureContentOsSchema();
    await (await import('../../../db/ensurePublishingSchema')).ensurePublishingSchema();
    await (await import('../../../db/ensureBrandGovernanceSchema')).ensureBrandGovernanceSchema();
    await (await import('../../../db/ensureBrandContentSchema')).ensureBrandContentSchema();
    tags = await import('../postTagStore');
    perf = await import('../performanceStore');
    await rows(`INSERT INTO tenants (slug, name) VALUES ('colaberry', 'Colaberry') ON CONFLICT (slug) DO NOTHING`);
    tenantId = (await rows<{ id: string }>(`SELECT id FROM tenants WHERE slug = 'colaberry'`))[0].id;
    brandId = await brandRow('split-the-work');
    otherBrandId = await brandRow('another-brand');
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  it('a live LinkedIn post of this brand only', async () => {
    const live = await item(brandId, 'Live');
    const draft = await item(brandId, 'Draft', 'draft');
    const theirs = await item(otherBrandId, 'Theirs');
    await publish(brandId, live, 'urn:li:ugcPost:10');
    await publish(otherBrandId, theirs, 'urn:li:ugcPost:11');
    const store = tags.sequelizePostTagStore;
    expect(await store.isLivePost(brandId, live)).toBe(true);
    expect(await store.isLivePost(brandId, draft)).toBe(false);
    expect(await store.isLivePost(brandId, theirs)).toBe(false);
    // A live row with no publish time never shows in Results, so it cannot be tagged either.
    const noTime = await item(brandId, 'Live without a time');
    await rows(`INSERT INTO external_publications (tenant_id, brand_id, content_item_id, provider, external_id, current_status) VALUES (:tenantId, :brandId, :noTime, 'linkedin', 'urn:li:ugcPost:12', 'live')`, { tenantId, brandId, noTime });
    expect(await store.isLivePost(brandId, noTime)).toBe(false);
  });

  it('the same tags twice are one row; the kind and then the format keep both; a null clears only its own key', async () => {
    const post = await item(brandId, 'Tag me');
    const store = tags.sequelizePostTagStore;
    expect(await store.upsert(brandId, post, { post_kind: 'role_shift' }, null)).toEqual({ post_kind: 'role_shift', pillar: null, format: null });
    expect(await store.upsert(brandId, post, { post_kind: 'role_shift' }, null)).toEqual({ post_kind: 'role_shift', pillar: null, format: null });
    expect(await store.upsert(brandId, post, { format: 'document' }, null)).toEqual({ post_kind: 'role_shift', pillar: null, format: 'document' });
    expect(await store.upsert(brandId, post, { post_kind: null }, null)).toEqual({ post_kind: null, pillar: null, format: 'document' });
    expect(await rows(`SELECT COUNT(*)::int AS n FROM brand_content_post_tags WHERE content_item_id = :post`, { post })).toEqual([{ n: 1 }]);
  });

  it('two saves at once of different keys keep both', async () => {
    const post = await item(brandId, 'At once');
    const store = tags.sequelizePostTagStore;
    await Promise.all([store.upsert(brandId, post, { post_kind: 'teardown' }, null), store.upsert(brandId, post, { pillar: 'build' }, null)]);
    expect(await rows(`SELECT post_kind, pillar, format FROM brand_content_post_tags WHERE content_item_id = :post`, { post })).toEqual([{ post_kind: 'teardown', pillar: 'build', format: null }]);
  });

  it('published: the tag wins over the slot, a post with no slot came from the composer, a planned post carries its idea\'s source', async () => {
    const idea = await item(brandId, 'Idea', 'idea', { idea: { source: 'class_recap', state: 'planned' } });
    const planned = await item(brandId, 'Planned');
    const tagged = await item(brandId, 'Planned and tagged');
    const composed = await item(brandId, 'Typed by hand');
    for (const [i, id] of [planned, tagged, composed].entries()) await publish(brandId, id, `urn:li:ugcPost:2${i}`);
    await slot('2027-02-01', planned, idea, 'proof_offer', 'text');
    await slot('2027-02-02', tagged, null, 'proof_offer', 'text');
    await tags.sequelizePostTagStore.upsert(brandId, tagged, { post_kind: 'road_notes', pillar: 'build' }, null);
    const got = new Map((await perf.sequelizePerformanceStore.published(brandId)).map((p) => [p.subject.id, p]));
    expect(got.get(planned)).toMatchObject({ pillar: 'proof_offer', format: 'text', post_kind: null, source: 'class_recap', slot: 'mon.am' }); // 2027-02-01 is a Monday
    expect(got.get(tagged)).toMatchObject({ pillar: 'build', format: 'text', post_kind: 'road_notes', source: null });
    expect(got.get(composed)).toMatchObject({ pillar: null, format: null, post_kind: null, source: 'composer', slot: null });
  });
});
