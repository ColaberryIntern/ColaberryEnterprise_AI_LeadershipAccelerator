import { QueryTypes } from 'sequelize';
import type { BrandLinkKind } from './brandUtm';
import { ENGINE_BRAND } from './engineBrand';
import type { BrandLink } from './contentTouches';

/**
 * The database side of contentAttribution.ts (BE7.2).
 *
 * The connection is loaded on first use: the forms and the visitor tracker import this, and none of them should open a
 * database just by being loaded.
 */
const db = async () => (await import('../../config/database')).sequelize;

export interface Visit { code: string; first: Date; last: Date }
export interface BrandLead { leadId: number; name: string; email: string; createdAt: string; metadata: Record<string, unknown> | null }
export interface ContextKey { leadId: number; tenantId: string; brandId: string }
export type Metadata = Record<string, unknown>;

export interface AttributionStore {
  /** Every link code in this lead's page views, with its first and last time. */
  visits(leadId: number): Promise<Visit[]>;
  /** The codes that are brand content links, with the content item behind each. Other codes are left out. */
  links(codes: string[]): Promise<BrandLink[]>;
  engineBrand(): Promise<{ tenantId: string; brandId: string } | null>;
  /** Creates the lead's row for the brand if needed, then changes its metadata while holding the row. */
  merge(key: ContextKey, change: (meta: Metadata) => Metadata): Promise<void>;
  leads(brandId: string, limit: number): Promise<BrandLead[]>;
  titles(ids: string[]): Promise<Map<string, string>>;
}

/** What this lead is to the brand. Reading a post is not consent, so no consent is written. */
export const RELATIONSHIP = 'content_audience';

interface LinkRow { id: string; short_code: string; brand_id: string; tenant_id: string; kind: BrandLinkKind; ref: string; content_item_id: string | null }

export const sequelizeAttributionStore: AttributionStore = {
  // A page view belongs to the lead it was filed under. One not filed yet belongs to the lead its visitor is matched to now:
  // on a shared computer, the earlier person's views stay theirs.
  async visits(leadId) {
    const rows = await (await db()).query<{ code: string; first: string | Date; last: string | Date }>(
      // Two halves, not one OR: each uses its own index, and the OR read every page view there is (about a million).
      `SELECT substring(x.page_url from '[?&]tl=([2-9A-HJKMNP-TV-Z]{4,32})(?:[&#]|$)') AS code, MIN(x.timestamp) AS first, MAX(x.timestamp) AS last
         FROM (SELECT pe.page_url, pe.timestamp FROM page_events pe WHERE pe.lead_id = :leadId AND pe.page_url LIKE '%tl=%'
               UNION ALL
               SELECT pe.page_url, pe.timestamp FROM visitors v JOIN page_events pe ON pe.visitor_id = v.id
                WHERE v.lead_id = :leadId AND pe.lead_id IS NULL AND pe.page_url LIKE '%tl=%') x
        GROUP BY 1`,
      { replacements: { leadId }, type: QueryTypes.SELECT },
    );
    return rows.filter((r) => r.code).map((r) => ({ code: r.code, first: new Date(r.first), last: new Date(r.last) }));
  },

  // A post link's reference is the content item. A video link's is the brief, whose slot holds the video's post once there is one.
  async links(codes) {
    const rows = await (await db()).query<LinkRow>(
      `SELECT l.id, l.short_code, l.brand_id, l.tenant_id, l.metadata->>'kind' AS kind, l.metadata->>'ref' AS ref,
              CASE WHEN l.metadata->>'kind' = 'offer_post' THEN l.metadata->>'ref' ELSE s.content_item_id::text END AS content_item_id
         FROM tracked_links l
         LEFT JOIN video_briefs b ON l.metadata->>'kind' IN ('youtube_description', 'youtube_pinned') AND b.id::text = l.metadata->>'ref'
         LEFT JOIN content_plan_slots s ON s.id = b.slot_id
        WHERE l.short_code IN (:codes) AND l.metadata->>'source' = 'brand_content'`,
      { replacements: { codes }, type: QueryTypes.SELECT },
    );
    return rows.map((r) => ({ id: r.id, code: r.short_code, brandId: r.brand_id, tenantId: r.tenant_id, kind: r.kind, ref: r.ref, contentItemId: r.content_item_id }));
  },

  async engineBrand() {
    const [b] = await (await db()).query<{ id: string; tenant_id: string }>(
      `SELECT id, tenant_id FROM brands WHERE slug = :slug LIMIT 1`, { replacements: { slug: ENGINE_BRAND.slug }, type: QueryTypes.SELECT },
    );
    return b ? { tenantId: b.tenant_id, brandId: b.id } : null;
  },

  async merge(key, change) {
    const { ensureLeadTenantContext } = await import('../../modules/tenancy/leadContextService');
    const ensure = () => ensureLeadTenantContext({ leadId: key.leadId, tenantId: key.tenantId, brandId: key.brandId, relationshipType: RELATIONSHIP });
    let id: string;
    try {
      id = (await ensure()).context.id;
    } catch (err) {
      // The form and the visitor match can both create the row at once. The unique index keeps one; the other finds it.
      if ((err as Error)?.name !== 'SequelizeUniqueConstraintError') throw err;
      id = (await ensure()).context.id;
    }
    await (await db()).transaction(async (transaction) => {
      const [row] = await (await db()).query<{ metadata: Metadata | null }>(
        `SELECT metadata FROM lead_tenant_contexts WHERE id = :id FOR UPDATE`, { replacements: { id }, type: QueryTypes.SELECT, transaction },
      );
      if (!row) return;
      await (await db()).query(
        `UPDATE lead_tenant_contexts SET metadata = CAST(:metadata AS JSONB), updated_at = NOW() WHERE id = :id`,
        { replacements: { id, metadata: JSON.stringify(change(row.metadata ?? {})) }, type: QueryTypes.UPDATE, transaction },
      );
    });
  },

  async leads(brandId, limit) {
    const rows = await (await db()).query<{ lead_id: number; name: string | null; email: string | null; created_at: string | Date; metadata: Metadata | null }>(
      `SELECT c.lead_id, l.name, l.email, c.created_at, c.metadata
         FROM lead_tenant_contexts c JOIN leads l ON l.id = c.lead_id
        WHERE c.brand_id = :brandId
        ORDER BY c.created_at DESC, c.lead_id DESC
        LIMIT :limit`,
      { replacements: { brandId, limit }, type: QueryTypes.SELECT },
    );
    return rows.map((r) => ({ leadId: r.lead_id, name: r.name ?? '', email: r.email ?? '', createdAt: new Date(r.created_at).toISOString(), metadata: r.metadata }));
  },

  async titles(ids) {
    const rows = await (await db()).query<{ id: string; title: string }>(
      `SELECT id::text AS id, title FROM content_items WHERE id::text IN (:ids)`, { replacements: { ids }, type: QueryTypes.SELECT },
    );
    return new Map(rows.map((r) => [r.id, r.title]));
  },
};
