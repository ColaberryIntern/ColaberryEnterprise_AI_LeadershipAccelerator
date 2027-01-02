// Brand dimension of the admin campaign list: the filter and the summary on every card.
// Kept out of campaignService (already past the size ceiling) so it can be unit tested alone.

import { Op } from 'sequelize';
import { Brand } from '../models';

/** The brand summary attached to every campaign in the list. Null for an unbranded row. */
export interface CampaignBrandSummary {
  id: string;
  slug: string;
  name: string;
  /** The brand's theme key (`brands.default_theme_key`), which picks its tag colors. */
  default_theme_key: string | null;
}

/**
 * Translate the list's `brand` filter into a where clause. Pure, so the "none" spelling and
 * the absent case are pinned by unit tests rather than by a database.
 */
export function brandWhere(brand: string | undefined): Record<string, unknown> {
  if (!brand) return {};
  if (brand === 'none') return { brand_id: { [Op.is]: null } };
  return { brand_id: brand };
}

/** Look up the brands for a page of campaigns in one query, keyed by id. */
export async function loadBrandSummaries(
  brandIds: Array<string | null | undefined>,
): Promise<Map<string, CampaignBrandSummary>> {
  const ids = [...new Set(brandIds.filter((id): id is string => typeof id === 'string' && id.length > 0))];
  if (ids.length === 0) return new Map();
  const rows = (await Brand.findAll({
    attributes: ['id', 'slug', 'name', 'default_theme_key'],
    where: { id: { [Op.in]: ids } },
    raw: true,
  })) as unknown as CampaignBrandSummary[];
  return new Map(rows.map((b) => [b.id, { id: b.id, slug: b.slug, name: b.name, default_theme_key: b.default_theme_key ?? null }]));
}
