/**
 * OPT-IN INTEGRATION TEST (BE5.1): the brand video store against a real Postgres.
 *
 * The unit suites run the library on an in-memory store. What only Postgres can prove:
 *  1. The list filter (an MP4 file, or a link whose tags contain "video") selects what it says, per brand,
 *     newest first, and skips archived rows.
 *  2. media_assets_link_unique makes a second add of one URL "already", including five adds at once.
 *  3. A bulk add of the same 10 links twice creates 10 rows, then 0.
 *  4. The Monday recordings query reads only Weekly Live classes with a recording link, not cancelled ones.
 *
 * Runs under scripts/ci/runIntegrationSuites.js (one disposable database per suite). With no
 * DATABASE_URL it SKIPS loudly. Never point it at production: it creates brands and rows.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[brandVideoLibrary.integration] SKIPPED: no DATABASE_URL. The tag filter, the link unique index and the recordings query need a real Postgres.');
}

describeIfDb('Brand video library store (requires DATABASE_URL)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any -- modules are imported after the DATABASE_URL check */
  let sequelize: any;
  let store: any;
  let lib: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  let tenantId: string;
  let brandId: string;
  let otherBrandId: string;
  const COHORT = '0c1f6a2e-9e44-4a7a-9c0b-5d7f0b0d4e51';

  const file = async (brand: string, mime: string, n: number, archived = false) => {
    const sha = String(n).padStart(64, '0');
    await sequelize.query(
      `INSERT INTO media_assets (tenant_id, brand_id, storage_key, kind, mime_type, byte_size, checksum_sha256, duration_ms, alt_text, tags, metadata, archived_at, created_at, updated_at)
       VALUES (:tenantId, :brand, :key, 'file', :mime, 1000, :sha, 61000, 'An upload', '{}', '{}', ${archived ? 'NOW()' : 'NULL'}, NOW() - (:n || ' minutes')::interval, NOW())`,
      { replacements: { tenantId, brand, key: `media/${brand}/${sha}.bin`, mime, sha, n: String(n) } },
    );
  };
  const session = async (n: number, date: string, opts: { weekly: boolean; url: string | null; status?: string }) => {
    const [rows] = await sequelize.query(
      `INSERT INTO live_sessions (id, cohort_id, session_number, title, session_date, start_time, end_time, session_type, status, recording_url)
       VALUES (gen_random_uuid(), :cohort, :n, :title, :date, '18:30', '19:30', 'core', :status, :url) RETURNING id`,
      { replacements: { cohort: COHORT, n, title: `Class ${n}`, date, status: opts.status ?? 'completed', url: opts.url } },
    );
    const id = (rows as Array<{ id: string }>)[0].id;
    if (opts.weekly) await sequelize.query(`INSERT INTO weekly_live_session_weeks (session_id, week, source) VALUES (:id, 2, 'studio')`, { replacements: { id } });
    return id;
  };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ensureMultiTenantSchema } = await import('../../../db/ensureMultiTenantSchema');
    const { ensureContentOsSchema } = await import('../../../db/ensureContentOsSchema');
    const { ensureMediaLibrarySchema } = await import('../../../db/ensureMediaLibrarySchema');
    const { ensureBrandGovernanceSchema } = await import('../../../db/ensureBrandGovernanceSchema');
    const { ensureWeeklyLiveSchema } = await import('../../../db/ensureWeeklyLiveSchema');
    const { default: LiveSession } = await import('../../../models/LiveSession');
    lib = await import('../videoLibrary');
    store = lib.sequelizeVideoStore;

    await ensureMultiTenantSchema();
    await ensureContentOsSchema();
    await ensureMediaLibrarySchema();
    await ensureBrandGovernanceSchema();
    await sequelize.query('CREATE TABLE IF NOT EXISTS cohorts (id UUID PRIMARY KEY, name VARCHAR(200))');
    await sequelize.query(`INSERT INTO cohorts (id, name) VALUES ('${COHORT}', 'Cohort - Videos IT') ON CONFLICT DO NOTHING`);
    // live_sessions references curriculum_modules too (models/LiveSession.ts); handoffStore.integration does the same.
    await sequelize.query('CREATE TABLE IF NOT EXISTS curriculum_modules (id UUID PRIMARY KEY)');
    await LiveSession.sync();
    await ensureWeeklyLiveSchema();

    await sequelize.query(`INSERT INTO tenants (slug, name) VALUES ('videos-it', 'Videos IT') ON CONFLICT (slug) DO NOTHING`);
    const [t] = await sequelize.query(`SELECT id FROM tenants WHERE slug = 'videos-it'`);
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
    brandId = await brand('videos-it-brand');
    otherBrandId = await brand('videos-it-other');
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  it('a bulk add of 10 links creates 10 rows; the same 10 again create 0', async () => {
    const links = Array.from({ length: 10 }, (_, i) => `https://youtu.be/it-bulk-${i}`);
    const first = await lib.bulkAddVideoLinks(store, { tenantId, brandId, links, facets: { audience: 'CFO' } });
    expect(first).toMatchObject({ created: 10, already: 0, invalid: [] });
    const second = await lib.bulkAddVideoLinks(store, { tenantId, brandId, links });
    expect(second).toMatchObject({ created: 0, already: 10 });
    const [[{ n }]] = await sequelize.query(`SELECT count(*)::int AS n FROM media_assets WHERE brand_id = :brandId AND source_url LIKE 'https://youtu.be/it-bulk-%'`, { replacements: { brandId } });
    expect(n).toBe(10);
    const [[row]] = await sequelize.query(`SELECT kind, mime_type, storage_key, tags FROM media_assets WHERE brand_id = :brandId AND source_url = :u`, { replacements: { brandId, u: links[0] } });
    expect(row).toMatchObject({ kind: 'link', mime_type: 'text/uri-list', storage_key: null });
    expect(row.tags.sort()).toEqual(['audience:cfo', 'video']);
  });

  it('five adds of one URL at once: one row, every answer a success', async () => {
    const url = 'https://youtu.be/it-race';
    const outs = await Promise.all(Array.from({ length: 5 }, () => lib.addVideoLink(store, { tenantId, brandId, url })));
    expect(outs.filter((o: { already: boolean }) => !o.already)).toHaveLength(1);
    expect(new Set(outs.map((o: { video: { id: string } }) => o.video.id)).size).toBe(1);
    const [[{ n }]] = await sequelize.query(`SELECT count(*)::int AS n FROM media_assets WHERE brand_id = :brandId AND source_url = :url`, { replacements: { brandId, url } });
    expect(n).toBe(1);
  });

  it('list: MP4 files and video-tagged links of this brand only, newest first, archived and other types skipped', async () => {
    await file(otherBrandId, 'video/mp4', 1);
    await file(brandId, 'video/mp4', 2);
    await file(brandId, 'image/png', 3);
    await file(brandId, 'video/mp4', 4, true);
    await sequelize.query(
      `INSERT INTO media_assets (tenant_id, brand_id, kind, source_url, storage_key, mime_type, alt_text, tags, metadata, created_at, updated_at)
       VALUES (:tenantId, :brandId, 'link', 'https://x.test/article', NULL, 'text/uri-list', 'An article', '{q4}', '{}', NOW(), NOW())`,
      { replacements: { tenantId, brandId } },
    );
    const views = await lib.listVideos(store, brandId);
    const files = views.filter((v: { kind: string }) => v.kind === 'file');
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ source: 'upload', duration_ms: 61000 });
    expect(views.some((v: { url: string | null }) => v.url === 'https://x.test/article')).toBe(false);
    const stamps = views.map((v: { created_at: string }) => v.created_at);
    expect([...stamps].sort().reverse()).toEqual(stamps);
    expect(await lib.listVideos(store, otherBrandId)).toHaveLength(1);
  });

  it('tagVideo writes the tags column; an archived row cannot be tagged', async () => {
    const { video } = await lib.addVideoLink(store, { tenantId, brandId, url: 'https://youtu.be/it-tag', facets: { problem: 'close' } });
    const out = await lib.tagVideo(store, brandId, video.id, { problem: 'forecasting', audience: 'coo' });
    expect(out).toMatchObject({ problem: ['forecasting'], audience: ['coo'] });
    await sequelize.query(`UPDATE media_assets SET archived_at = NOW() WHERE id = :id`, { replacements: { id: video.id } });
    await expect(lib.tagVideo(store, brandId, video.id, { audience: 'x' })).rejects.toMatchObject({ status: 404 });
  });

  it('Monday recordings: only Weekly Live classes with a link, not cancelled, since the date; a re-run adds nothing', async () => {
    const keep = await session(1, '2099-11-30', { weekly: true, url: 'https://zoom.test/it/rec/1' });
    await session(2, '2099-11-30', { weekly: false, url: 'https://zoom.test/it/rec/2' });
    await session(3, '2099-12-07', { weekly: true, url: null });
    await session(4, '2099-12-07', { weekly: true, url: 'https://zoom.test/it/rec/4', status: 'cancelled' });
    await session(5, '2099-08-03', { weekly: true, url: 'https://zoom.test/it/rec/5' });
    const recs = await store.recordings('2099-09-01');
    expect(recs.map((r: { session_id: string }) => r.session_id)).toEqual([keep]);
    const first = await lib.linkSessionRecordings(store, { tenantId, brandId, since: '2099-09-01' });
    expect(first).toEqual({ created: 1, already: 0, skipped: 0 });
    const second = await lib.linkSessionRecordings(store, { tenantId, brandId, since: '2099-09-01' });
    expect(second).toEqual({ created: 0, already: 1, skipped: 0 });
    const [[row]] = await sequelize.query(`SELECT tags, metadata FROM media_assets WHERE brand_id = :brandId AND source_url = 'https://zoom.test/it/rec/1'`, { replacements: { brandId } });
    expect(row.tags.sort()).toEqual(['session:2099-11-30', 'video']);
    expect(row.metadata.live_session_id).toBe(keep);
  });
});
