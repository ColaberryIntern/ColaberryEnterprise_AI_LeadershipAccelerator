import { QueryTypes, type Transaction } from 'sequelize';
import { connectDatabase, sequelize } from '../config/database';
import '../models';
import { publishRuleSetIfChanged } from '../services/content/brandGovernanceSeed';
import { parseMode, runBrandContentSeed, type SeedRepo } from '../services/brandContent/brandContentSeed';
import { BRAND_PAGE_SLUG } from '../services/brandContent/landingPage';

/**
 * Seed the Brand Content Engine brand, its governance rules and its content program (BE1.2).
 *
 *   npx ts-node src/seeds/seedBrandContentEngine.ts --dry    # print what it would write, write nothing
 *   npx ts-node src/seeds/seedBrandContentEngine.ts          # apply (safe to rerun)
 *   npx ts-node src/seeds/seedBrandContentEngine.ts --undo   # remove the brand and its engine rows,
 *                                                            # refused while the brand has any content
 * In production (compiled): docker exec accelerator-backend node dist/seeds/seedBrandContentEngine.js [--dry|--undo]
 *
 * The brand name and slug come from ENGINE_BRAND in services/brandContent/brandContentSeedPlan.ts (M0 Q1).
 * The run prints one JSON report, including the other-brands fingerprint before and after.
 */

const one = async <T extends object>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<T | null> => {
  const rows = await sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });
  return rows[0] ?? null;
};

const PUBLISHED_BY = 'seed:brand-content-engine';

export const sequelizeSeedRepo: SeedRepo = {
  async findTenantId(slug) {
    return (await one<{ id: string }>('SELECT id FROM tenants WHERE slug = :slug', { slug }))?.id ?? null;
  },
  async findBrandId(tenantId, slug) {
    return (await one<{ id: string }>('SELECT id FROM brands WHERE tenant_id = :tenantId AND slug = :slug', { tenantId, slug }))?.id ?? null;
  },
  async createBrand(row) {
    // ON CONFLICT on the (tenant_id, slug) unique key: two concurrent runs create one brand.
    await sequelize.query(
      `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
       VALUES (gen_random_uuid(), :tenant_id, :slug, :name, 'active', :timezone, NOW(), NOW())
       ON CONFLICT (tenant_id, slug) DO NOTHING`,
      { replacements: row },
    );
    const id = await this.findBrandId(row.tenant_id, row.slug);
    if (!id) throw new Error(`brand ${row.slug} was not created`);
    return id;
  },
  publishRules(tenantId, brandId, draft) {
    return publishRuleSetIfChanged(tenantId, brandId, draft, PUBLISHED_BY, 'BE1.2 Brand Content Engine rules');
  },
  async findProgramId(brandId) {
    return (await one<{ id: string }>('SELECT id FROM brand_content_programs WHERE brand_id = :brandId', { brandId }))?.id ?? null;
  },
  async createProgram(tenantId, brandId, p) {
    await sequelize.query(
      `INSERT INTO brand_content_programs
         (tenant_id, brand_id, voice, pillars, slot_grid, series, ctas, link_placement, autonomy_level,
          digest_time_local, daily_ai_cap_usd, clip_cutter_enabled, enabled)
       VALUES (:tenantId, :brandId, :voice::jsonb, :pillars::jsonb, :slot_grid::jsonb, :series::jsonb, :ctas::jsonb,
          :link_placement, :autonomy_level, :digest_time_local, :daily_ai_cap_usd, false, false)
       ON CONFLICT (brand_id) DO NOTHING`,
      {
        replacements: {
          tenantId, brandId,
          voice: JSON.stringify(p.voice), pillars: JSON.stringify(p.pillars), slot_grid: JSON.stringify(p.slot_grid),
          series: JSON.stringify(p.series), ctas: JSON.stringify(p.ctas),
          link_placement: p.link_placement, autonomy_level: p.autonomy_level,
          digest_time_local: p.digest_time_local, daily_ai_cap_usd: p.daily_ai_cap_usd,
        },
      },
    );
    const id = await this.findProgramId(brandId);
    if (!id) throw new Error('program was not created');
    return id;
  },
  async otherBrandsFingerprint(excludeBrandId) {
    const row = await one<{ count: number; hash: string }>(
      `SELECT count(*)::int AS count, md5(coalesce(string_agg(t, '|' ORDER BY t), '')) AS hash FROM (
         SELECT 'b:' || b::text AS t FROM brands b WHERE (CAST(:x AS uuid) IS NULL OR b.id <> CAST(:x AS uuid))
         UNION ALL SELECT 'r:' || r::text FROM brand_governance_rules r WHERE (CAST(:x AS uuid) IS NULL OR r.brand_id <> CAST(:x AS uuid))
         UNION ALL SELECT 'p:' || p::text FROM brand_content_programs p WHERE (CAST(:x AS uuid) IS NULL OR p.brand_id <> CAST(:x AS uuid))
       ) s`,
      { x: excludeBrandId },
    );
    return { count: row?.count ?? 0, hash: row?.hash ?? '' };
  },
  async contentItemCount(brandId) {
    return (await one<{ n: number }>('SELECT count(*)::int AS n FROM content_items WHERE brand_id = :brandId', { brandId }))?.n ?? 0;
  },
  async removeBrand(brandId) {
    // One transaction. Tables with a real foreign key to brands (channel accounts, domains, landing
    // pages other than the engine's own /split-the-work) make the final DELETE fail, so nothing is removed. content_items has NO foreign key,
    // which is why runBrandContentSeed refuses undo while any content item exists.
    return sequelize.transaction(async (transaction) => {
      const removed: Record<string, number> = {};
      const del = async (key: string, sql: string) => {
        const [, meta] = await sequelize.query(sql, { replacements: { brandId }, transaction });
        removed[key] = (meta as { rowCount?: number })?.rowCount ?? 0;
      };
      await del('content_performance_snapshots', 'DELETE FROM content_performance_snapshots WHERE brand_id = :brandId'); // BE7.3, before the posts and videos it points at
      await del('brand_content_scorecards', 'DELETE FROM brand_content_scorecards WHERE brand_id = :brandId'); // BE7.3
      await del('brand_content_grid_proposals', 'DELETE FROM brand_content_grid_proposals WHERE brand_id = :brandId'); // Release 5, W4
      await del('brand_content_post_tags', 'DELETE FROM brand_content_post_tags WHERE brand_id = :brandId'); // Release 5, W1
      await del('video_briefs', 'DELETE FROM video_briefs WHERE brand_id = :brandId'); // BE6.1, before the slots it points at
      await del('content_plan_slots', 'DELETE FROM content_plan_slots WHERE brand_id = :brandId');
      await del('brand_content_program_edits', 'DELETE FROM brand_content_program_edits WHERE program_id IN (SELECT id FROM brand_content_programs WHERE brand_id = :brandId)');
      await del('brand_content_producers', 'DELETE FROM brand_content_producers WHERE brand_id = :brandId'); // BE6.2
      await del('brand_youtube_channels', 'DELETE FROM brand_youtube_channels WHERE brand_id = :brandId'); // BE6.4
      await del('brand_content_programs', 'DELETE FROM brand_content_programs WHERE brand_id = :brandId');
      await del('brand_ai_usage', 'DELETE FROM brand_ai_usage WHERE brand_id = :brandId');
      await del('content_approval_digests', 'DELETE FROM content_approval_digests WHERE brand_id = :brandId'); // BE4.2; action tokens go with their slots (ON DELETE CASCADE)
      await del('clip_suggestions', 'DELETE FROM clip_suggestions WHERE brand_id = :brandId'); // BE5.3
      await del('media_transcripts', 'DELETE FROM media_transcripts WHERE brand_id = :brandId'); // BE5.2
      await del('brand_governance_rules', 'DELETE FROM brand_governance_rules WHERE brand_id = :brandId');
      // BE7.1. The minted links only; link_clicks has a foreign key to them, so undo fails (and removes nothing) once one was clicked.
      await del('tracked_links', "DELETE FROM tracked_links WHERE brand_id = :brandId AND metadata->>'source' = 'brand_content'");
      // BE7.5: the engine's own page (served at /split-the-work, stored as slug BRAND_PAGE_SLUG, made by seedSplitTheWorkPage)
      // goes with the brand, like its minted links.
      // Any other page on the brand still blocks the final DELETE, as the note above intends. A content item pointing at the
      // page would block it too (ON DELETE RESTRICT), but undo is already refused while the brand has any content item.
      const [[pages]] = (await sequelize.query("SELECT to_regclass('public.landing_pages') IS NOT NULL AS present", { transaction })) as [Array<{ present: boolean }>, unknown];
      if (pages?.present) {
        const [, meta] = await sequelize.query("DELETE FROM landing_pages WHERE brand_id = :brandId AND slug = :slug AND kind = 'hosted'", { replacements: { brandId, slug: BRAND_PAGE_SLUG }, transaction });
        removed.landing_pages = (meta as { rowCount?: number })?.rowCount ?? 0;
      }
      await del('brands', 'DELETE FROM brands WHERE id = :brandId');
      return removed;
    });
  },
};

async function main(): Promise<void> {
  const mode = parseMode(process.argv.slice(2));
  await connectDatabase();
  const report = await runBrandContentSeed(sequelizeSeedRepo, mode);
  console.log(JSON.stringify({ event: 'brand_content_seed', outcome: 'success', report }, null, 2));
}

if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((err: Error) => {
      console.error(JSON.stringify({ event: 'brand_content_seed', outcome: 'failure', error_class: err?.name ?? 'Error', message: err?.message }));
      process.exit(1);
    });
}
