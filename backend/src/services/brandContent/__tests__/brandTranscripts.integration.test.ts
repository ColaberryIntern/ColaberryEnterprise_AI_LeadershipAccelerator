/**
 * OPT-IN INTEGRATION TEST (BE5.2): the transcript store against a real Postgres.
 *
 * The unit suites run the worker on an in-memory store. What only Postgres can prove:
 *  1. uq_media_transcripts_asset keeps one transcript per video, even for five requests at once.
 *  2. claimNext hands a queued row to exactly one of two workers (FOR UPDATE SKIP LOCKED), honors its skip list,
 *     and never takes a row touched after the run began.
 *  3. requeue moves a row only from a retryable state, once, under two clicks at once.
 *  4. Segments (JSONB) and duration (NUMERIC) round-trip as arrays and numbers; failStale fails dead runs.
 *  5. The Monday-session query picks only linked recordings of ENABLED brands that have no transcript yet.
 *
 * Runs under scripts/ci/runIntegrationSuites.js (one disposable database per suite). With no
 * DATABASE_URL it SKIPS loudly. Never point it at production: it creates brands and rows.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[brandTranscripts.integration] SKIPPED: no DATABASE_URL. The unique key, row locking and the JSONB round trip need a real Postgres.');
}

describeIfDb('Brand transcript store (requires DATABASE_URL)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any -- modules are imported after the DATABASE_URL check */
  let sequelize: any;
  let store: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  let tenantId: string;
  let brandId: string;
  let disabledBrandId: string;
  let sessionId: string;
  const COHORT = '0c1f6a2e-9e44-4a7a-9c0b-5d7f0b0d4e52';
  let n = 0;

  const asset = async (brand: string, opts: { kind: 'file' | 'link'; sessionId?: string; archived?: boolean; tags?: string[] }): Promise<string> => {
    n += 1;
    const sha = String(n).padStart(64, '0');
    const [rows] = await sequelize.query(
      opts.kind === 'file'
        ? `INSERT INTO media_assets (tenant_id, brand_id, storage_key, kind, mime_type, byte_size, checksum_sha256, alt_text, tags, metadata, archived_at, created_at, updated_at)
           VALUES (:tenantId, :brand, :key, 'file', 'video/mp4', 1000, :sha, 'An upload', CAST(:tags AS text[]), '{}', ${opts.archived ? 'NOW()' : 'NULL'}, NOW(), NOW()) RETURNING id`
        : `INSERT INTO media_assets (tenant_id, brand_id, storage_key, kind, source_url, mime_type, byte_size, checksum_sha256, alt_text, tags, metadata, archived_at, created_at, updated_at)
           VALUES (:tenantId, :brand, NULL, 'link', :url, 'text/uri-list', 0, :sha, 'A link', CAST(:tags AS text[]), CAST(:meta AS jsonb), ${opts.archived ? 'NOW()' : 'NULL'}, NOW(), NOW()) RETURNING id`,
      {
        replacements: {
          tenantId, brand, key: `media/${brand}/${sha}.mp4`, sha, url: `https://zoom.example/rec/${n}`,
          tags: `{${(opts.tags ?? ['video']).join(',')}}`, meta: JSON.stringify(opts.sessionId ? { live_session_id: opts.sessionId } : {}),
        },
      },
    );
    return (rows as Array<{ id: string }>)[0].id;
  };
  const queue = (assetId: string, brand = brandId) =>
    store.insert({ brand_id: brand, media_asset_id: assetId, provider: 'whisper', status: 'queued', error_class: null });
  const future = () => new Date(Date.now() + 60_000);

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ensureMultiTenantSchema } = await import('../../../db/ensureMultiTenantSchema');
    const { ensureContentOsSchema } = await import('../../../db/ensureContentOsSchema');
    const { ensureMediaLibrarySchema } = await import('../../../db/ensureMediaLibrarySchema');
    const { ensureBrandGovernanceSchema } = await import('../../../db/ensureBrandGovernanceSchema');
    const { ensureBrandContentSchema } = await import('../../../db/ensureBrandContentSchema');
    const { default: LiveSession } = await import('../../../models/LiveSession');
    store = (await import('../transcriptStore')).sequelizeTranscriptStore;

    await ensureMultiTenantSchema();
    await ensureContentOsSchema();
    await ensureMediaLibrarySchema();
    await ensureBrandGovernanceSchema();
    const schema = await ensureBrandContentSchema();
    expect(schema).toMatchObject({ ok: true, missingIndexes: [] });
    await sequelize.query('CREATE TABLE IF NOT EXISTS cohorts (id UUID PRIMARY KEY, name VARCHAR(200))');
    await sequelize.query(`INSERT INTO cohorts (id, name) VALUES ('${COHORT}', 'Cohort - Transcripts IT') ON CONFLICT DO NOTHING`);
    await sequelize.query('CREATE TABLE IF NOT EXISTS curriculum_modules (id UUID PRIMARY KEY)');
    await LiveSession.sync();

    await sequelize.query(`INSERT INTO tenants (slug, name) VALUES ('transcripts-it', 'Transcripts IT') ON CONFLICT (slug) DO NOTHING`);
    const [t] = await sequelize.query(`SELECT id FROM tenants WHERE slug = 'transcripts-it'`);
    tenantId = (t as Array<{ id: string }>)[0].id;
    const brand = async (slug: string, enabled: boolean): Promise<string> => {
      const [rows] = await sequelize.query(
        `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
         VALUES (gen_random_uuid(), :tenantId, :slug, :slug, 'active', 'America/Chicago', NOW(), NOW())
         ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
        { replacements: { tenantId, slug } },
      );
      const id = (rows as Array<{ id: string }>)[0].id;
      await sequelize.query(
        `INSERT INTO brand_content_programs (tenant_id, brand_id, enabled) VALUES (:tenantId, :id, :enabled) ON CONFLICT (brand_id) DO NOTHING`,
        { replacements: { tenantId, id, enabled } },
      );
      return id;
    };
    brandId = await brand('transcripts-it-on', true);
    disabledBrandId = await brand('transcripts-it-off', false);
    const [s] = await sequelize.query(
      `INSERT INTO live_sessions (id, cohort_id, session_number, title, session_date, start_time, end_time, session_type, status, recording_url)
       VALUES (gen_random_uuid(), :cohort, 1, 'Class 1', '2026-12-07', '19:00', '20:00', 'core', 'completed', 'https://zoom.example/rec/s1') RETURNING id`,
      { replacements: { cohort: COHORT } },
    );
    sessionId = (s as Array<{ id: string }>)[0].id;
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  it('five requests for one video at once: one row, one "created"', async () => {
    const id = await asset(brandId, { kind: 'file', tags: [] });
    const outs = await Promise.all(Array.from({ length: 5 }, () => queue(id)));
    expect(outs.filter((o: { created: boolean }) => o.created)).toHaveLength(1);
    expect(new Set(outs.map((o: { row: { id: string } }) => o.row.id)).size).toBe(1);
    const [[{ c }]] = await sequelize.query('SELECT count(*)::int AS c FROM media_transcripts WHERE media_asset_id = :id', { replacements: { id } });
    expect(c).toBe(1);
  });

  it('claimNext: two workers at once get one row between them; the skip list and the run start are honored', async () => {
    await sequelize.query(`UPDATE media_transcripts SET status = 'done'`);
    const id = await asset(brandId, { kind: 'file', tags: [] });
    const { row } = await queue(id);
    const runStart = future();
    const [a, b] = await Promise.all([store.claimNext(runStart, []), store.claimNext(runStart, [])]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect((a ?? b)).toMatchObject({ id: row.id, status: 'running' });
    await store.save(row.id, { status: 'queued', error_class: 'WaitingForRecording' });
    expect(await store.claimNext(future(), [row.id])).toBeNull();
    expect(await store.claimNext(new Date(Date.now() - 60_000), [])).toBeNull();
    expect(await store.claimNext(future(), [])).toMatchObject({ id: row.id });
  });

  it('segments and duration round-trip as an array and a number; byBrand lists status without the words', async () => {
    const id = await asset(brandId, { kind: 'file', tags: [] });
    const { row } = await queue(id);
    const segments = [{ start_s: 1, end_s: 4.5, speaker: 'Ali', text: 'Map the work.' }];
    await store.save(row.id, { status: 'done', segments, text: 'Ali: Map the work.', duration_s: 4.5, error_class: null, attempts: 1 });
    expect(await store.get(id)).toMatchObject({ status: 'done', segments, duration_s: 4.5, attempts: 1, text: 'Ali: Map the work.' });
    const listed = (await store.byBrand(brandId)).find((r: { media_asset_id: string }) => r.media_asset_id === id);
    expect(listed).toMatchObject({ status: 'done', segments: [], text: '' });
  });

  it('requeue: only from a retryable state, and once under two clicks at once', async () => {
    const id = await asset(brandId, { kind: 'file', tags: [] });
    const { row } = await queue(id);
    expect(await store.requeue(row.id, ['failed'], { error_class: null })).toBeNull();
    await store.save(row.id, { status: 'failed', error_class: 'UpstreamUnavailable', attempts: 1 });
    const [a, b] = await Promise.all([store.requeue(row.id, ['failed'], { error_class: null }), store.requeue(row.id, ['failed'], { error_class: null })]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(await store.get(id)).toMatchObject({ status: 'queued', error_class: null, attempts: 1 });
  });

  it('failStale fails only runs started before the cutoff', async () => {
    const id = await asset(brandId, { kind: 'file', tags: [] });
    const { row } = await queue(id);
    await sequelize.query(`UPDATE media_transcripts SET status = 'running', started_at = NOW() - INTERVAL '50 minutes' WHERE id = :id`, { replacements: { id: row.id } });
    expect(await store.failStale(new Date(Date.now() - 45 * 60_000))).toBeGreaterThanOrEqual(1);
    expect(await store.get(id)).toMatchObject({ status: 'failed', error_class: 'Stale', attempts: 1 });
  });

  it('Monday sessions: only linked, live, video-tagged recordings of enabled brands without a transcript', async () => {
    const wanted = await asset(brandId, { kind: 'link', sessionId });
    await asset(brandId, { kind: 'link', sessionId, archived: true });
    await asset(brandId, { kind: 'link', sessionId, tags: ['other'] });
    await asset(brandId, { kind: 'link' });
    await asset(disabledBrandId, { kind: 'link', sessionId });
    const found = await store.sessionVideosWithoutTranscript(50);
    expect(found).toEqual([{ brand_id: brandId, media_asset_id: wanted }]);
    await store.insert({ brand_id: brandId, media_asset_id: wanted, provider: 'zoom_vtt', status: 'queued', error_class: null });
    expect(await store.sessionVideosWithoutTranscript(50)).toEqual([]);
  });

  it('asset facts and the session window are read as the worker needs them', async () => {
    const link = await asset(brandId, { kind: 'link', sessionId });
    expect(await store.asset(link)).toMatchObject({ kind: 'link', storage_key: null, live_session_id: sessionId, archived: false, tags: ['video'] });
    const file = await asset(brandId, { kind: 'file', tags: [] });
    expect(await store.asset(file)).toMatchObject({ kind: 'file', mime_type: 'video/mp4', live_session_id: null });
    expect(await store.sessionWindow(sessionId)).toEqual({ session_date: '2026-12-07', start_time: '19:00', end_time: '20:00' });
    expect(await store.sessionWindow('99999999-0000-4000-8000-000000000000')).toBeNull();
  });
});
