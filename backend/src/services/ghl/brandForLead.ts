/**
 * Which BRAND a lead belongs to, for deciding which CRM sub-account it may be written into.
 *
 * WHY BRAND AND NOT `source`. Routing used to key off the lead's source GROUP, which is a
 * presentation grouping (`leads/leadSourceGroups.ts` says so in its own header: "NOT an access
 * boundary"). It has 10 buckets; there are 8 active brands; the two lists merely overlap.
 * Measured against production on 2026-12-07, source cannot stand in for brand:
 *   `website`                 -> ai-flotation AND colaberry-training
 *   `open_house`              -> colaberry-training (729) AND ai-flotation (1)
 *   `trustbeforeintelligence` -> the colaberry-training brand, not a TBI brand
 *   `ccpp_winback`/`_alumni`  -> colaberry-training (142 context rows)
 * That last one is the requirement in miniature: 21,528 training-audience leads currently route
 * to the default account, which is Agent Cory AI, the B2B dialer. B2C leads in the B2B CRM is
 * the exact inversion of what the brands are separated for.
 *
 * WHY NOT A `leads.brand_id` COLUMN. `modules/tenancy/leadContextService.ts` already IS the
 * brand model: `lead_tenant_contexts` is unique on `(lead_id, tenant_id, brand_id)`, holds
 * consent per brand, and its rule 3 is explicit that "a person appearing on a second brand gets
 * a second context row, not a second lead". A scalar column on `leads` cannot express that, so
 * adding one would be a second, contradicting mechanism. This module READS that table and adds
 * no column and no migration.
 *
 * COVERAGE, AND WHY THE FALLBACK STILL MATTERS. 1,518 of 25,980 leads (5.8%) have a brand
 * context today, up from 342 on 2026-11-21, so it is filling in but is nowhere near complete.
 * Brand context is therefore AUTHORITATIVE WHERE PRESENT, and the caller falls back to the
 * pre-existing source-group map for everyone else. A lead with no brand context routes today
 * exactly as it did before this module existed.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';

/**
 * Read with a parameterized raw SELECT rather than the Sequelize include.
 *
 * `LeadTenantContext.belongsTo(Brand, { as: 'brand' })` is registered in `models/index.ts`, so
 * using the association means importing the full model graph into the GHL sync path to read one
 * string. This is read-only, parameterized, typed at the call site below, and touches no
 * writable surface. Logged as an implementation assumption rather than left implicit.
 */
interface BrandContextRow {
  slug: string;
  brand_id: string;
  first_touch_at: Date | null;
}

export type BrandForLead =
  /** The lead's first-touch brand. Authoritative. */
  | { status: 'brand'; slug: string; brandId: string; multiBrand: boolean }
  /** No brand relationship on file. The caller must fall back to the source-group map. */
  | { status: 'no_context' }
  /** The lookup itself failed. We do not know, so the caller must withhold rather than guess. */
  | { status: 'unreadable'; error: string };

/**
 * The brand a lead first arrived through, plus whether it has more than one.
 *
 * ORDERING IS EXPLICIT AND DETERMINISTIC. `first_touch_at` is nullable, so a row that never
 * recorded one must not be allowed to beat a row that did; `NULLS LAST` enforces that, and
 * `created_at` then `brand_id` break the remaining ties so two runs cannot disagree. The
 * tenancy module's own `getLeadContexts` orders on `first_touch_at` alone, which is fine for
 * display and not good enough to pick a destination CRM.
 *
 * Two rows are fetched, not one, so a multi-brand lead can be REPORTED rather than silently
 * reduced to its first brand. One lead in production has two brands today.
 */
export async function brandForLead(leadId: number): Promise<BrandForLead> {
  if (!Number.isInteger(leadId) || leadId <= 0) return { status: 'no_context' };

  let rows: BrandContextRow[];
  try {
    rows = await sequelize.query<BrandContextRow>(
      `SELECT b.slug AS slug, c.brand_id AS brand_id, c.first_touch_at AS first_touch_at
         FROM lead_tenant_contexts c
         JOIN brands b ON b.id = c.brand_id
        WHERE c.lead_id = :leadId
        ORDER BY c.first_touch_at ASC NULLS LAST, c.created_at ASC, c.brand_id ASC
        LIMIT 2`,
      { replacements: { leadId }, type: QueryTypes.SELECT }
    );
  } catch (error: any) {
    // A failed read is NOT "no brand". Reporting it as no_context would send the lead down the
    // source-group fallback on no evidence, which for a training lead means the dialer account.
    const message = String(error?.message || 'brand context lookup failed');
    console.error(JSON.stringify({
      level: 'error', service: 'backend', event: 'brand_for_lead_failed',
      outcome: 'failure', error_class: error?.constructor?.name ?? 'Error',
      context: { lead_id: leadId, message: message.slice(0, 200) },
    }));
    return { status: 'unreadable', error: message };
  }

  if (!rows.length) return { status: 'no_context' };

  const first = rows[0];
  if (!first?.slug) return { status: 'no_context' };

  const multiBrand = rows.length > 1;
  if (multiBrand) {
    /**
     * A person on two brands gets ONE destination here: their first-touch brand.
     *
     * Writing them into both CRMs would be an outbound create in several external systems off
     * one lead, which is a different decision with its own consent questions, so it is out of
     * scope for the migration. Logged every time so the case is countable rather than assumed
     * rare: it was one lead in 25,980 on 2026-12-07, and that number is expected to grow.
     */
    console.log(JSON.stringify({
      level: 'info', service: 'backend', event: 'lead_has_multiple_brands',
      outcome: 'partial',
      context: { lead_id: leadId, routed_to: first.slug, brand_count: `>=${rows.length}` },
    }));
  }

  return { status: 'brand', slug: first.slug, brandId: first.brand_id, multiBrand };
}

/**
 * The first-touch brand for MANY leads in one query.
 *
 * WHY. `brandForLead` is one query per lead. The contact-link resolver answers a whole page of
 * leads at once, so per-lead brand reads would make a 500-row admin list 500 queries the moment
 * `ghl_brand_routes` stops being empty - a performance cliff that would arrive with a settings
 * change rather than a deploy, which is the worst kind to debug.
 *
 * THE ORDERING IS THE SAME ORDERING, deliberately duplicated rather than approximated:
 * `first_touch_at ASC NULLS LAST, created_at ASC, brand_id ASC`, taking row 1 per lead. If these
 * two functions ever disagreed about which brand a lead belongs to, a link and a write would
 * target different sub-accounts.
 *
 * FAILS THE SAME WAY TOO. A failed read returns `unreadable` for every id asked about, never an
 * empty result, because "we could not read" must not be allowed to look like "has no brand".
 *
 * A lead with no context row is simply absent from the returned map, which the caller reads as
 * `no_context`.
 */
export async function brandsForLeads(
  leadIds: readonly number[],
): Promise<{ status: 'ok'; brands: Map<number, string> } | { status: 'unreadable'; error: string }> {
  const ids = [...new Set(leadIds.filter((n) => Number.isInteger(n) && n > 0))];
  if (ids.length === 0) return { status: 'ok', brands: new Map() };

  try {
    const rows = await sequelize.query<{ lead_id: number; slug: string }>(
      `SELECT lead_id, slug FROM (
         SELECT c.lead_id AS lead_id, b.slug AS slug,
                ROW_NUMBER() OVER (
                  PARTITION BY c.lead_id
                  ORDER BY c.first_touch_at ASC NULLS LAST, c.created_at ASC, c.brand_id ASC
                ) AS rn
           FROM lead_tenant_contexts c
           JOIN brands b ON b.id = c.brand_id
          WHERE c.lead_id IN (:ids)
       ) ranked
       WHERE rn = 1`,
      { replacements: { ids }, type: QueryTypes.SELECT }
    );
    const brands = new Map<number, string>();
    for (const r of rows) if (r.slug) brands.set(Number(r.lead_id), r.slug);
    return { status: 'ok', brands };
  } catch (error: any) {
    const message = String(error?.message || 'brand context batch lookup failed');
    console.error(JSON.stringify({
      level: 'error', service: 'backend', event: 'brands_for_leads_failed',
      outcome: 'failure', error_class: error?.constructor?.name ?? 'Error',
      context: { lead_count: ids.length, message: message.slice(0, 200) },
    }));
    return { status: 'unreadable', error: message };
  }
}
