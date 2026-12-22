import { QueryTypes } from 'sequelize';
import { connectDatabase, sequelize } from '../config/database';
import '../models';
import { ENGINE_BRAND } from '../services/brandContent/engineBrand';
import { BRAND_PAGE_SLUG } from '../services/brandContent/landingPage';
import { parsePageMode, seedLandingPage, type PageRow, type PageSeedRepo } from '../services/brandContent/landingPageSeed';
import { siteSlugForBrand } from '../services/marketing/landingPageSiteTag';

/**
 * Put the Split the Work landing page into the builder (BE7.2).
 *
 *   npx ts-node src/seeds/seedSplitTheWorkPage.ts --dry         # print what it would do
 *   npx ts-node src/seeds/seedSplitTheWorkPage.ts               # make the draft (safe to rerun; never rewrites the copy)
 *   npx ts-node src/seeds/seedSplitTheWorkPage.ts --publish     # put it in public at /split-the-work
 *   npx ts-node src/seeds/seedSplitTheWorkPage.ts --unpublish   # take it back to a draft
 * In production (compiled): docker exec accelerator-backend node dist/seeds/seedSplitTheWorkPage.js [--dry|--publish|--unpublish]
 */
const PATH = `/lp/${ENGINE_BRAND.slug}/${BRAND_PAGE_SLUG}`;

export const sequelizePageRepo: PageSeedRepo = {
  async brand() {
    const [b] = await sequelize.query<{ id: string; tenant_id: string; default_theme_key: string | null }>(
      'SELECT id, tenant_id, default_theme_key FROM brands WHERE slug = :slug', { replacements: { slug: ENGINE_BRAND.slug }, type: QueryTypes.SELECT },
    );
    return b ? { id: b.id, tenantId: b.tenant_id, themeKey: b.default_theme_key } : null;
  },
  async page(brandId) {
    const [p] = await sequelize.query<PageRow>(
      `SELECT id, status, content FROM landing_pages WHERE brand_id = :brandId AND slug = :slug AND kind = 'hosted'`,
      { replacements: { brandId, slug: BRAND_PAGE_SLUG }, type: QueryTypes.SELECT },
    );
    return p ?? null;
  },
  async create({ tenantId, brandId, content }) {
    // The recent sign-up notices are off here: this page speaks to companies as much as to learners.
    const { LandingPage } = await import('../models');
    const row = await LandingPage.create({
      name: 'Split the Work', path: PATH, kind: 'hosted', status: 'draft', slug: BRAND_PAGE_SLUG, tenant_id: tenantId, brand_id: brandId,
      site_slug: siteSlugForBrand(ENGINE_BRAND.slug), snackbar_enabled: false, content: content as never,
    });
    return row.id;
  },
  async setStatus(id, status) {
    await sequelize.query(
      `UPDATE landing_pages SET status = :status, published_at = CASE WHEN :status = 'published' THEN NOW() ELSE published_at END, updated_at = NOW() WHERE id = :id`,
      { replacements: { id, status }, type: QueryTypes.UPDATE },
    );
  },
  async setTheme(brandId, key) {
    await sequelize.query(`UPDATE brands SET default_theme_key = :key, updated_at = NOW() WHERE id = :brandId AND default_theme_key IS NULL`, { replacements: { brandId, key }, type: QueryTypes.UPDATE });
  },
};

async function main(): Promise<void> {
  const mode = parsePageMode(process.argv.slice(2));
  await connectDatabase();
  console.log(JSON.stringify(await seedLandingPage(sequelizePageRepo, mode), null, 2));
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch((err: Error) => {
    console.error(JSON.stringify({ level: 'error', service: 'brand_content', event: 'landing_page_seed_failed', outcome: 'failure', error_class: err.name, message: err.message }));
    process.exit(1);
  });
}
