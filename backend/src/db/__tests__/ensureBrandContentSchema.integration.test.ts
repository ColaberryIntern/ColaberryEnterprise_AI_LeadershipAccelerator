/**
 * OPT-IN INTEGRATION TEST: the Brand Content Engine schema and seed against a real Postgres.
 *
 * Why it exists (BE2.6 pre-deploy audit): the unit suites prove the DDL text and the seed's logic
 * with fakes, but nothing had run the CREATE statements, the seed's SQL or --undo against Postgres.
 * Without this suite the first real run of all three would be production.
 *
 * It proves, in the order the ship step runs them:
 *  1. ensureBrandContentSchema creates every table and index, and running it again changes nothing.
 *  2. --dry writes nothing.
 *  3. The seed applied twice leaves one brand, one program, one rule-set version.
 *  4. --undo removes exactly that brand's rows, leaves other brands alone, and a second --undo is a no-op.
 *  5. --undo is refused while the brand has any content item, and nothing is removed.
 *
 * Runs under scripts/ci/runIntegrationSuites.js (one disposable database per suite). With no
 * DATABASE_URL it SKIPS loudly, never passes vacuously. Never point it at production: it creates
 * and deletes brands.
 */

// A module, not a global script: without this, HAS_DB would collide with the same name in
// ensurePublishingSchema.integration.test.ts (TS2451) because neither file imports anything at the top.
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[ensureBrandContentSchema.integration] SKIPPED: no DATABASE_URL. The schema and seed need a real Postgres to be evidence.');
}

describeIfDb('Brand Content Engine schema and seed (requires DATABASE_URL)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any -- modules are imported after the DATABASE_URL check, so their types load lazily */
  let sequelize: any;
  let ensureBrandContentSchema: any;
  let runBrandContentSeed: any;
  let SeedRefusedError: any;
  let repo: any;
  let ENGINE_BRAND: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  let tenantId: string;

  const count = async (sql: string, replacements: Record<string, unknown> = {}): Promise<number> => {
    const [rows] = await sequelize.query(sql, { replacements });
    return Number((rows as Array<{ n: number | string }>)[0].n);
  };

  beforeAll(async () => {
    ({ sequelize } = await import('../../config/database'));
    const { ensureMultiTenantSchema } = await import('../ensureMultiTenantSchema');
    const { ensureMarketingTrackingSchema } = await import('../ensureMarketingTrackingSchema');
    const { ensureContentOsSchema } = await import('../ensureContentOsSchema');
    const { ensureBrandGovernanceSchema } = await import('../ensureBrandGovernanceSchema');
    ({ ensureBrandContentSchema } = await import('../ensureBrandContentSchema'));
    ({ runBrandContentSeed, SeedRefusedError } = await import('../../services/brandContent/brandContentSeed'));
    ({ ENGINE_BRAND } = await import('../../services/brandContent/brandContentSeedPlan'));
    ({ sequelizeSeedRepo: repo } = await import('../../seeds/seedBrandContentEngine'));

    // The boot order in server.ts: tenants and brands, tracked links, content, governance, then this engine.
    await ensureMultiTenantSchema();
    await ensureMarketingTrackingSchema();
    await ensureContentOsSchema();
    await ensureBrandGovernanceSchema();
    // BE7.5: the brand's /split-the-work page lives in landing_pages. Production makes the table by model sync, then
    // ensureLandingPageSchema adds the brand columns (server.ts boot order); this database is built table by table.
    await (await import('../../models')).LandingPage.sync();
    await (await import('../ensureLandingPageSchema')).ensureLandingPageSchema();
    // Production has landing_pages_brand_id_fkey (read 2026-12-21: FOREIGN KEY (brand_id) REFERENCES brands(id)) because the
    // table predates the column; model sync makes the column first here, so the ALTER above skips it. Add it the same way.
    await sequelize.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'landing_pages_brand_id_fkey') THEN
        ALTER TABLE landing_pages ADD CONSTRAINT landing_pages_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES brands(id);
      END IF;
    END $$`);

    await sequelize.query(
      `INSERT INTO tenants (slug, name) VALUES (:slug, 'Colaberry') ON CONFLICT (slug) DO NOTHING`,
      { replacements: { slug: ENGINE_BRAND.tenantSlug } },
    );
    const [rows] = await sequelize.query('SELECT id FROM tenants WHERE slug = :slug', { replacements: { slug: ENGINE_BRAND.tenantSlug } });
    tenantId = (rows as Array<{ id: string }>)[0].id;
    // Another brand that the seed must never touch.
    await sequelize.query(
      `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
       VALUES (gen_random_uuid(), :tenantId, 'bystander-brand', 'Bystander', 'active', 'America/Chicago', NOW(), NOW())
       ON CONFLICT (tenant_id, slug) DO NOTHING`,
      { replacements: { tenantId } },
    );
  }, 180_000);

  afterAll(async () => {
    await sequelize?.close();
  });

  it('creates every table and index, and a second run is a no-op', async () => {
    const first = await ensureBrandContentSchema();
    expect(first).toEqual({ ok: true, missing: [], missingIndexes: [] });
    const second = await ensureBrandContentSchema();
    expect(second).toEqual({ ok: true, missing: [], missingIndexes: [] });
    for (const t of ['brand_content_programs', 'brand_content_program_edits', 'content_plan_slots', 'brand_ai_usage', 'brand_content_action_tokens', 'content_approval_digests']) {
      expect(await count(`SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = :t`, { t })).toBe(1);
    }
  });

  it('BE7.6: an old table with the two-kind CHECK accepts talent_review after the schema runs, and a re-run changes nothing', async () => {
    // Production's table was made before 'talent_review' existed (constraint read 2026-12-18): recreate that state.
    await sequelize.query('ALTER TABLE brand_ai_usage DROP CONSTRAINT IF EXISTS brand_ai_usage_kind_check');
    await sequelize.query("ALTER TABLE brand_ai_usage ADD CONSTRAINT brand_ai_usage_kind_check CHECK (kind IN ('draft', 'transcribe'))");
    const [[brand]] = (await sequelize.query("SELECT id FROM brands WHERE slug = 'bystander-brand'")) as [Array<{ id: string }>, unknown];
    const insert = (kind: string) => sequelize.query(
      "INSERT INTO brand_ai_usage (brand_id, usage_date, kind, cost_usd, calls) VALUES (:brandId, '2026-12-18', :kind, 0.0001, 1) ON CONFLICT (brand_id, usage_date, kind) DO UPDATE SET calls = brand_ai_usage.calls + 1",
      { replacements: { brandId: brand.id, kind } },
    );
    await expect(insert('talent_review')).rejects.toThrow(/brand_ai_usage_kind_check/);
    const constraintOid = async (): Promise<string> => String(((await sequelize.query(
      "SELECT oid FROM pg_constraint WHERE conname = 'brand_ai_usage_kind_check'",
    )) as [Array<{ oid: string }>, unknown])[0][0].oid);
    expect(await ensureBrandContentSchema()).toEqual({ ok: true, missing: [], missingIndexes: [] });
    const replaced = await constraintOid();
    // BE7.4: a boot with an up-to-date CHECK leaves it alone (same oid): no lock, no re-check of the table.
    expect(await ensureBrandContentSchema()).toEqual({ ok: true, missing: [], missingIndexes: [] });
    expect(await constraintOid()).toBe(replaced);
    await insert('talent_review');
    await insert('draft');
    await expect(insert('something_else')).rejects.toThrow(/brand_ai_usage_kind_check/);
    expect(await count("SELECT count(*) AS n FROM pg_constraint WHERE conname = 'brand_ai_usage_kind_check'", {})).toBe(1);
    await sequelize.query('DELETE FROM brand_ai_usage WHERE brand_id = :brandId', { replacements: { brandId: brand.id } });
  });

  it('--dry writes nothing', async () => {
    const report = await runBrandContentSeed(repo, 'dry');
    expect(report.brand.action).toBe('would_create');
    expect(await count('SELECT count(*) AS n FROM brands WHERE slug = :slug', { slug: ENGINE_BRAND.slug })).toBe(0);
  });

  it('applied twice: one brand, one program, one rule-set version, and the other brand untouched', async () => {
    const first = await runBrandContentSeed(repo, 'apply');
    expect(first.brand.action).toBe('created');
    expect(first.program.action).toBe('created');
    expect(first.otherBrands.unchanged).toBe(true);

    const second = await runBrandContentSeed(repo, 'apply');
    expect(second.brand).toEqual({ slug: ENGINE_BRAND.slug, id: first.brand.id, action: 'exists' });
    expect(second.program.action).toBe('exists');
    expect(second.rules.action).toBe('unchanged');
    expect(second.rules.version).toBe(first.rules.version);

    const [brand] = (await sequelize.query('SELECT name FROM brands WHERE slug = :slug', { replacements: { slug: ENGINE_BRAND.slug } }))[0];
    expect(brand.name).toBe(ENGINE_BRAND.name);
    expect(await count('SELECT count(*) AS n FROM brand_content_programs WHERE brand_id = :id', { id: first.brand.id })).toBe(1);
    expect(await count('SELECT count(*) AS n FROM brands WHERE slug = :slug', { slug: 'bystander-brand' })).toBe(1);
  });

  it('--undo is refused while the brand has a content item, and removes nothing', async () => {
    const brandId = (await runBrandContentSeed(repo, 'dry')).brand.id;
    await sequelize.query(`INSERT INTO content_items (tenant_id, brand_id, title) VALUES (:tenantId, :brandId, 'integration item')`, { replacements: { tenantId, brandId } });
    await expect(runBrandContentSeed(repo, 'undo')).rejects.toBeInstanceOf(SeedRefusedError);
    expect(await count('SELECT count(*) AS n FROM brand_content_programs WHERE brand_id = :brandId', { brandId })).toBe(1);
    await sequelize.query('DELETE FROM content_items WHERE brand_id = :brandId', { replacements: { brandId } });
  });

  it('--undo removes only this brand\'s rows; a second --undo finds nothing to do', async () => {
    const brandId = (await runBrandContentSeed(repo, 'dry')).brand.id;
    // BE4.2: a sent evening email points at the brand; undo must clear it, not fail on the foreign key.
    await sequelize.query("INSERT INTO content_approval_digests (brand_id, digest_date, sent_at) VALUES (:brandId, '2026-12-14', NOW())", { replacements: { brandId } });
    // BE7.1: a minted link nobody clicked goes with the brand.
    const { mintProfileLink } = await import('../../services/brandContent/trackedLinks');
    const { BrandDomain } = await import('../../models');
    const { brandLandingUrl } = await import('../../services/brandContent/trackedLinks');
    const [other] = (await sequelize.query("SELECT id FROM brands WHERE slug = 'bystander-brand'"))[0];
    await BrandDomain.create({ tenant_id: tenantId, brand_id: other.id, hostname: new URL(brandLandingUrl()).hostname, purpose: 'web' } as never);
    (await import('../../services/journeyLinkRewriter')).__resetLinkableHostnameCache();
    await mintProfileLink({ tenantId, brandId });
    // BE7.5: the engine's own page goes with the brand; before, its foreign key made the whole undo fail.
    const { seedLandingPage } = await import('../../services/brandContent/landingPageSeed');
    const { sequelizePageRepo } = await import('../../seeds/seedSplitTheWorkPage');
    await seedLandingPage(sequelizePageRepo, 'draft');
    const { BRAND_PAGE_SLUG } = await import('../../services/brandContent/landingPage');
    const { LandingPage } = await import('../../models');
    const pagesOf = (b: string, slug: string) => count('SELECT count(*) AS n FROM landing_pages WHERE brand_id = :b AND slug = :slug', { b, slug });
    expect(await pagesOf(brandId, BRAND_PAGE_SLUG)).toBe(1);
    const engine = await LandingPage.findOne({ where: { brand_id: brandId, slug: BRAND_PAGE_SLUG } });
    const copyOf = (brand: string, slug: string, kind: 'hosted' | 'external_path' = 'hosted') => LandingPage.create({
      name: `${slug} page`, path: `/lp/test/${brand.slice(0, 8)}/${kind}/${slug}`, kind, status: 'draft', slug, tenant_id: tenantId, brand_id: brand,
      site_slug: `test-${brand.slice(0, 8)}`, snackbar_enabled: false, content: engine!.content,
    } as never);
    // A bystander brand's own 'home' page is not the engine's: it must survive the undo.
    await copyOf(other.id, BRAND_PAGE_SLUG);
    // Any other page on the engine brand still blocks the undo (production's foreign key), and nothing is removed.
    const extra = await copyOf(brandId, 'other-page');
    await expect(runBrandContentSeed(repo, 'undo')).rejects.toThrow(/landing_pages_brand_id_fkey/);
    expect(await count('SELECT count(*) AS n FROM brands WHERE id = :brandId', { brandId })).toBe(1);
    expect(await pagesOf(brandId, BRAND_PAGE_SLUG)).toBe(1);
    await extra.destroy();
    // Only the engine's hosted page goes: an external_path page with the same slug still blocks.
    const external = await copyOf(brandId, BRAND_PAGE_SLUG, 'external_path');
    await expect(runBrandContentSeed(repo, 'undo')).rejects.toThrow(/landing_pages_brand_id_fkey/);
    expect(await pagesOf(brandId, BRAND_PAGE_SLUG)).toBe(2);
    await external.destroy();
    const report = await runBrandContentSeed(repo, 'undo');
    expect(report.removed).toMatchObject({ tracked_links: 1, landing_pages: 1 });
    expect(await pagesOf(brandId, BRAND_PAGE_SLUG)).toBe(0);
    expect(await pagesOf(other.id, BRAND_PAGE_SLUG)).toBe(1);
    expect(report.brand.action).toBe('removed');
    expect(report.removed).toMatchObject({ content_approval_digests: 1 });
    expect(report.otherBrands.unchanged).toBe(true);
    expect(report.removed).toMatchObject({ brands: 1, brand_content_programs: 1 });
    expect(await count('SELECT count(*) AS n FROM brands WHERE id = :brandId', { brandId })).toBe(0);
    expect(await count('SELECT count(*) AS n FROM brand_governance_rules WHERE brand_id = :brandId', { brandId })).toBe(0);
    expect(await count('SELECT count(*) AS n FROM brands WHERE slug = :slug', { slug: 'bystander-brand' })).toBe(1);

    const again = await runBrandContentSeed(repo, 'undo');
    expect(again.brand.action).toBe('absent');
  });
});
