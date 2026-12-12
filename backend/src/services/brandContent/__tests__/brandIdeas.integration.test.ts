/**
 * OPT-IN INTEGRATION TEST (BE3.1): the ideas store and the AI usage store against a real Postgres.
 *
 * The unit suites run the inbox on in-memory fakes. What only Postgres can prove:
 *  1. The nested JSONB filters (metadata.idea.state, metadata.idea.capture_id) select what they say.
 *  2. An idea is a plain content_items row: status 'idea', brand and tenant set, nothing else touched.
 *  3. brand_ai_usage's ON CONFLICT increment is atomic: 10 concurrent adds count 10 calls.
 *
 * Runs under scripts/ci/runIntegrationSuites.js (one disposable database per suite). With no
 * DATABASE_URL it SKIPS loudly. Never point it at production: it creates brands and rows.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[brandIdeas.integration] SKIPPED: no DATABASE_URL. The JSONB filters and the atomic usage write need a real Postgres.');
}

describeIfDb('Brand ideas and AI usage stores (requires DATABASE_URL)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any -- modules are imported after the DATABASE_URL check */
  let sequelize: any;
  let ideas: any;
  let usage: any;
  let capStatus: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  let tenantId: string;
  let brandId: string;
  let otherBrandId: string;

  const meta = (over: Record<string, unknown> = {}) => ({
    source: 'typed', source_ref: null, pillar: null, state: 'new', capture_id: null, audio_key: null, transcription: null, ...over,
  });

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ensureMultiTenantSchema } = await import('../../../db/ensureMultiTenantSchema');
    const { ensureContentOsSchema } = await import('../../../db/ensureContentOsSchema');
    const { ensureBrandGovernanceSchema } = await import('../../../db/ensureBrandGovernanceSchema');
    const { ensureBrandContentSchema } = await import('../../../db/ensureBrandContentSchema');
    ({ sequelizeIdeaStore: ideas } = await import('../ideaStore'));
    ({ sequelizeUsageStore: usage, capStatus } = await import('../aiUsage'));

    await ensureMultiTenantSchema();
    await ensureContentOsSchema();
    await ensureBrandGovernanceSchema();
    await ensureBrandContentSchema();

    await sequelize.query(`INSERT INTO tenants (slug, name) VALUES ('ideas-it', 'Ideas IT') ON CONFLICT (slug) DO NOTHING`);
    const [t] = await sequelize.query(`SELECT id FROM tenants WHERE slug = 'ideas-it'`);
    tenantId = (t as Array<{ id: string }>)[0].id;
    const brand = async (slug: string): Promise<string> => {
      const [rows] = await sequelize.query(
        `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
         VALUES (gen_random_uuid(), :tenantId, :slug, :slug, 'active', 'America/Chicago', NOW(), NOW())
         ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
        { replacements: { tenantId, slug } },
      );
      return (rows as Array<{ id: string }>)[0].id;
    };
    brandId = await brand('ideas-it-brand');
    otherBrandId = await brand('ideas-it-other');
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  it('an idea is a content_items row with status idea, under its brand and tenant', async () => {
    const row = await ideas.create({ tenant_id: tenantId, brand_id: brandId, title: 'T', body: 'B', actor_admin_id: null, meta: meta() });
    const [r] = (await sequelize.query('SELECT status, brand_id, tenant_id, canonical_body, metadata FROM content_items WHERE id = :id', { replacements: { id: row.id } }))[0];
    expect(r).toMatchObject({ status: 'idea', brand_id: brandId, tenant_id: tenantId, canonical_body: 'B' });
    expect(r.metadata.idea.state).toBe('new');
  });

  it('list filters by the JSONB state, newest first, and never crosses brands', async () => {
    const a = await ideas.create({ tenant_id: tenantId, brand_id: brandId, title: 'keep', body: 'keep', actor_admin_id: null, meta: meta() });
    const b = await ideas.create({ tenant_id: tenantId, brand_id: brandId, title: 'gone', body: 'gone', actor_admin_id: null, meta: meta() });
    await ideas.update(brandId, b.id, { meta: meta({ state: 'dismissed' }) });
    await ideas.create({ tenant_id: tenantId, brand_id: otherBrandId, title: 'other', body: 'other', actor_admin_id: null, meta: meta() });
    const listed = await ideas.list(brandId, ['new', 'planned'], 100);
    expect(listed.map((i: { id: string }) => i.id)).toContain(a.id);
    expect(listed.map((i: { id: string }) => i.id)).not.toContain(b.id);
    expect(listed.every((i: { brand_id: string }) => i.brand_id === brandId)).toBe(true);
    expect((await ideas.list(brandId, ['dismissed'], 100)).map((i: { id: string }) => i.id)).toEqual([b.id]);
  });

  it('finds by capture_id and by same text within a window', async () => {
    const id = '7b1d2c3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e';
    const row = await ideas.create({ tenant_id: tenantId, brand_id: brandId, title: 'cap', body: 'unique words 1', actor_admin_id: null, meta: meta({ capture_id: id }) });
    expect((await ideas.findByCapture(brandId, id)).id).toBe(row.id);
    expect(await ideas.findByCapture(otherBrandId, id)).toBeNull();
    expect((await ideas.findSameText(brandId, 'unique words 1', new Date(Date.now() - 60_000))).id).toBe(row.id);
    expect(await ideas.findSameText(brandId, 'unique words 1', new Date(Date.now() + 60_000))).toBeNull();
  });

  it('findBySourceRef finds a sourced idea in any state, dismissed included, and only in its brand (BE3.2)', async () => {
    const ref = 'session-1:topic';
    const row = await ideas.create({ tenant_id: tenantId, brand_id: brandId, title: 'src', body: 'src', actor_admin_id: null, meta: meta({ source: 'monday_session', source_ref: ref }) });
    await ideas.update(brandId, row.id, { meta: meta({ source: 'monday_session', source_ref: ref, state: 'dismissed' }) });
    expect((await ideas.findBySourceRef(brandId, ref)).id).toBe(row.id);
    expect(await ideas.findBySourceRef(otherBrandId, ref)).toBeNull();
    expect(await ideas.findBySourceRef(brandId, 'session-1:nothing')).toBeNull();
  });

  it('update keeps the rest of metadata and changes only what it is given', async () => {
    const row = await ideas.create({ tenant_id: tenantId, brand_id: brandId, title: 'old', body: 'old', actor_admin_id: null, meta: meta() });
    await sequelize.query(`UPDATE content_items SET metadata = metadata || '{"other":1}'::jsonb WHERE id = :id`, { replacements: { id: row.id } });
    const out = await ideas.update(brandId, row.id, { title: 'new', meta: meta({ pillar: 'teardown' }) });
    expect(out).toMatchObject({ title: 'new', body: 'old', meta: { pillar: 'teardown' } });
    const [r] = (await sequelize.query('SELECT metadata FROM content_items WHERE id = :id', { replacements: { id: row.id } }))[0];
    expect(r.metadata.other).toBe(1);
  });

  it('usage: 10 concurrent adds are 10 calls and the summed cost; the cap reads it back', async () => {
    const day = '2026-12-11';
    await Promise.all(Array.from({ length: 10 }, () => usage.add(brandId, day, 'transcribe', 0.25)));
    const [r] = (await sequelize.query(`SELECT calls, cost_usd FROM brand_ai_usage WHERE brand_id = :brandId AND usage_date = :day AND kind = 'transcribe'`, { replacements: { brandId, day } }))[0];
    expect(Number(r.calls)).toBe(10);
    expect(Number(r.cost_usd)).toBeCloseTo(2.5, 4);
    await usage.add(brandId, day, 'draft', 2.5);
    expect(await usage.spentOn(brandId, day)).toBeCloseTo(5, 4);
    expect((await capStatus(usage, brandId, 5, new Date('2026-12-11T18:00:00Z'))).reached).toBe(true);
    expect((await capStatus(usage, brandId, 5, new Date('2026-12-12T18:00:00Z'))).reached).toBe(false);
  });
});
