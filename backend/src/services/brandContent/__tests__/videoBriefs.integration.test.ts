/**
 * OPT-IN INTEGRATION TEST (BE6.1): the video brief store against a real Postgres.
 *
 * The unit suite runs on an in-memory store that copies these guards. What only Postgres can prove:
 *  1. uq_video_briefs_brand_date_slot: the same brief twice, or five at once, is written once.
 *  2. approve matches only the script hash the approver read, only while waiting on Ali, only with no blocked topic.
 *  3. ck_video_briefs_avatar_release: the table itself refuses a released avatar brief whose approved hash is not the
 *     hash of the script it holds, even for a write that skips the store.
 *  4. edit after approval puts the avatar brief back to waiting on Ali and clears the approval in one statement.
 *
 * Runs under scripts/ci/runIntegrationSuites.js (one disposable database per suite). With no DATABASE_URL it SKIPS
 * loudly. Never point it at production: it creates a brand and rows.
 */
import type { BriefDraft } from '../videoBriefBuild';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[videoBriefs.integration] SKIPPED: no DATABASE_URL. The unique key, the release CHECK and the guarded updates need a real Postgres.');
}

describeIfDb('Video brief store (requires DATABASE_URL)', () => {
  let sequelize: import('sequelize').Sequelize;
  let store: import('../videoBriefStore').BriefStore;
  let scriptHash: (s: string) => string;
  let tenantId: string;
  let brandId: string;

  const draft = (date: string, over: Partial<BriefDraft> = {}): BriefDraft => {
    const script = over.script ?? 'This Week in AI. Agents booked the meeting.\nNext step: Join the Monday build.';
    return {
      slot_id: null, local_date: date, slot_key: 'pm', series_key: 'this_week_in_ai', series_name: 'This Week in AI', host: 'avatar',
      format: 'short', script_kind: 'script', script, script_hash: scriptHash(script), hook: 'Agents booked the meeting',
      on_screen_text: ['Agents booked the meeting', 'Presented by my AI avatar.'], length_s_min: 60, length_s_max: 90, aspect_ratio: '9:16',
      next_step: 'Join the Monday build.', source_links: ['https://example.test/v1'], due_date: date, disclosure_line: 'Presented by my AI avatar.',
      blocked_topics: [], status: 'waiting_on_ali', ...over,
    };
  };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ensureMultiTenantSchema } = await import('../../../db/ensureMultiTenantSchema');
    const { ensureContentOsSchema } = await import('../../../db/ensureContentOsSchema');
    const { ensureMediaLibrarySchema } = await import('../../../db/ensureMediaLibrarySchema');
    const { ensureBrandGovernanceSchema } = await import('../../../db/ensureBrandGovernanceSchema');
    const { ensureBrandContentSchema } = await import('../../../db/ensureBrandContentSchema');
    store = (await import('../videoBriefStore')).sqlBriefStore;
    ({ scriptHash } = await import('../videoBriefBuild'));

    await ensureMultiTenantSchema();
    await ensureContentOsSchema();
    await ensureMediaLibrarySchema();
    await ensureBrandGovernanceSchema();
    expect(await ensureBrandContentSchema()).toMatchObject({ ok: true, missingIndexes: [] });

    await sequelize.query(`INSERT INTO tenants (slug, name) VALUES ('briefs-it', 'Briefs IT') ON CONFLICT (slug) DO NOTHING`);
    const [t] = await sequelize.query(`SELECT id FROM tenants WHERE slug = 'briefs-it'`);
    tenantId = (t as Array<{ id: string }>)[0].id;
    const [b] = await sequelize.query(
      `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
       VALUES (gen_random_uuid(), :tenantId, 'briefs-it', 'Briefs IT', 'active', 'America/Chicago', NOW(), NOW())
       ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`, { replacements: { tenantId } });
    brandId = (b as Array<{ id: string }>)[0].id;
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  it('the same brief twice, or five at once: one row', async () => {
    const ids = await Promise.all(Array.from({ length: 5 }, () => store.insert(tenantId, brandId, draft('2026-12-17'))));
    expect(ids.filter(Boolean)).toHaveLength(1);
    expect(await store.insert(tenantId, brandId, draft('2026-12-17', { script: 'different words' }))).toBeNull();
    const rows = await store.list(brandId, '2026-12-14', '2026-12-20');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'waiting_on_ali', script_approved: false, on_screen_text: ['Agents booked the meeting', 'Presented by my AI avatar.'] });
  });

  it('approve matches only the hash Ali read; the right hash releases it once', async () => {
    const id = (await store.insert(tenantId, brandId, draft('2026-12-24'))) as string;
    expect(await store.approve(brandId, id, scriptHash('other words'), null)).toBe(false);
    const hash = (await store.get(brandId, id))!.script_hash;
    const both = await Promise.all([store.approve(brandId, id, hash, null), store.approve(brandId, id, hash, null)]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(await store.get(brandId, id)).toMatchObject({ status: 'ready', script_approved: true });
  });

  it('a blocked topic cannot be approved', async () => {
    const id = (await store.insert(tenantId, brandId, draft('2026-12-31', { blocked_topics: ['health'] }))) as string;
    expect(await store.approve(brandId, id, (await store.get(brandId, id))!.script_hash, null)).toBe(false);
  });

  it('the CHECK refuses a release whose approved script is not the one the brief holds, even written directly', async () => {
    const id = (await store.insert(tenantId, brandId, draft('2027-01-07'))) as string;
    await expect(sequelize.query(`UPDATE video_briefs SET status = 'ready' WHERE id = :id`, { replacements: { id } })).rejects.toThrow(/ck_video_briefs_avatar_release/);
    await expect(sequelize.query(`UPDATE video_briefs SET status = 'ready', script_approved_hash = :h WHERE id = :id`, { replacements: { id, h: scriptHash('x') } }))
      .rejects.toThrow(/ck_video_briefs_avatar_release/);
    const hash = (await store.get(brandId, id))!.script_hash;
    await store.approve(brandId, id, hash, null);
    await expect(sequelize.query(`UPDATE video_briefs SET script = 'new', script_hash = :h WHERE id = :id`, { replacements: { id, h: scriptHash('new') } }))
      .rejects.toThrow(/ck_video_briefs_avatar_release/);
  });

  it('edit after approval: back to waiting on Ali with the approval cleared; a stale edit changes nothing', async () => {
    const id = (await store.insert(tenantId, brandId, draft('2027-01-14'))) as string;
    const hash = (await store.get(brandId, id))!.script_hash;
    await store.approve(brandId, id, hash, null);
    const next = { script: 'A new script.', script_hash: scriptHash('A new script.'), blocked_topics: [] };
    expect(await store.edit(brandId, id, hash, next)).toBe(true);
    expect(await store.get(brandId, id)).toMatchObject({ status: 'waiting_on_ali', script_approved: false, script_approved_at: null, script: 'A new script.' });
    expect(await store.edit(brandId, id, hash, { ...next, script: 'stale' })).toBe(false);
    expect((await store.waitingScripts(brandId, '2027-01-01')).map((b) => b.id)).toContain(id);
  });
});
