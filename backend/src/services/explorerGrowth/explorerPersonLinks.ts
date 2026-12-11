import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';

/**
 * The two links every learner row in Explorer Growth carries (Ali, 2026-10-26: "make sure all student links take you to 360" and "a
 * link to see the GHL record with one click"): the lead id (the 360 page resolves enrollment, lead or email itself, so the frontend's
 * personPath only needs the row) and the GHL contact URL in the RIGHT sub-account.
 *
 * The GHL URL comes from leads/ghlContactLinkBatch.ts, the same resolver the 360 page and the admin lead list use: the location comes
 * from the sub-account the contact was RECORDED in, falling back to the routed account. A learner with no lead, no ghl_contact_id, or
 * an account whose location cannot be established gets NO link (never a guessed one).
 *
 * BEST EFFORT, like the 360's acquisition panel: the resolver is imported lazily (a top-level import constructs Sequelize settings
 * at module load) and any failure leaves the links null and is logged with a class, so a CRM hiccup can never empty an admin table.
 *
 * ──────────────────────────────────────────────────────────────────────────────────────────
 * CHANGED 2026-12-10, for two reasons that both showed up in production.
 *
 * 1. ONE RESOLUTION PER PAGE, NOT PER ROW. Both functions used to await `ghlContactUrl` inside a loop, so a 107-row ranking feed paid
 *    a settings read per row. The batch resolver reads the route maps once and the candidate accounts' locations once, whatever the
 *    row count.
 *
 * 2. THE RECORDED SUB-ACCOUNT, NOT THE CURRENT ROUTE. Every learner here is a Colaberry Training alum, which is exactly the population
 *    whose route moved on 2026-12-08 while their contacts did not: the `alumni` group was repointed to School of Data Analytics and the
 *    5,481 contacts already written stayed in Agent Cory AI. A route-derived link would open School, and GoHighLevel answers a contact
 *    id that is not in the requested location with an EMPTY record rather than an error - so the link would look like the learner was
 *    never synced, which is the one question it exists to answer.
 */
export interface PersonLinks { lead_id: number | null; ghl_url: string | null }

interface LinkRow { enrollment_id: string; lead_id: number | null; ghl_contact_id: string | null; source: string | null; ghl_account_key: string | null }

export async function personLinksFor(enrollmentIds: string[]): Promise<Map<string, PersonLinks>> {
  const out = new Map<string, PersonLinks>();
  const ids = Array.from(new Set(enrollmentIds.filter(Boolean)));
  if (!ids.length) return out;
  const rows = await sequelize.query<LinkRow>(
    `SELECT p.enrollment_id, l.id AS lead_id, l.ghl_contact_id, l.source, l.ghl_account_key
       FROM explorer_journey_profiles p LEFT JOIN leads l ON l.id = p.lead_id
      WHERE p.enrollment_id IN (:ids)`,
    { replacements: { ids }, type: QueryTypes.SELECT },
  );
  for (const r of rows) out.set(r.enrollment_id, { lead_id: r.lead_id === null ? null : Number(r.lead_id), ghl_url: null });
  try {
    const { ghlContactUrlsForLeads } = await import('../leads/ghlContactLinkBatch');
    // Only rows with a real lead id go in. A learner with no lead cannot have a contact anyway, and a
    // synthetic id would risk matching another lead's brand context.
    const linkable = rows.filter((r) => r.lead_id !== null && r.ghl_contact_id);
    const urls = await ghlContactUrlsForLeads(linkable.map((r) => ({
      id: Number(r.lead_id), source: r.source, ghl_contact_id: r.ghl_contact_id, ghl_account_key: r.ghl_account_key,
    })));
    for (const r of linkable) out.get(r.enrollment_id)!.ghl_url = urls.get(Number(r.lead_id)) ?? null;
  } catch (error) {
    console.error(JSON.stringify({
      level: 'error', service: 'explorer-growth-command-center', event: 'ghl_contact_links_unavailable', outcome: 'partial',
      error_class: error instanceof Error ? error.constructor.name : 'Unknown',
    }));
  }
  return out;
}

/**
 * For queries that already joined the lead (`ghl_contact_id`, `lead_source`, and ideally `ghl_account_key` and `lead_id`): build
 * `ghl_url` without another query, and drop the raw lead columns from the row so they never reach an API response.
 *
 * `lead_id` is OPTIONAL because two of the three callers do not select it. Where it is absent the row is resolved with a negative
 * synthetic id, which `brandsForLeads` discards, so the answer comes from the recorded account and the source group - never from
 * another lead's brand. Passing the real id is strictly better and is what `explorerDecisionsService` does.
 *
 * Same best-effort rule as `personLinksFor`: any failure leaves `ghl_url` null and is logged.
 */
export async function withGhlUrls<T extends {
  ghl_contact_id?: string | null; lead_source?: string | null; ghl_account_key?: string | null; lead_id?: number | string | null;
}>(rows: T[]): Promise<(Omit<T, 'ghl_contact_id' | 'lead_source' | 'ghl_account_key'> & { ghl_url: string | null })[]> {
  const urls: (string | null)[] = rows.map(() => null);
  try {
    if (rows.some((r) => r.ghl_contact_id)) {
      const { ghlContactUrlsForLeads } = await import('../leads/ghlContactLinkBatch');
      // A negative id for any row without a real lead id: unique per row, so answers cannot cross rows, and non-positive, so the
      // brand lookup skips it.
      const idFor = (r: T, i: number) => (r.lead_id === null || r.lead_id === undefined ? -(i + 1) : Number(r.lead_id));
      const indexById = new Map<number, number>();
      const batch: { id: number; source?: string | null; ghl_contact_id?: string | null; ghl_account_key?: string | null }[] = [];
      rows.forEach((r, i) => {
        if (!r.ghl_contact_id) return;
        const id = idFor(r, i);
        indexById.set(id, i);
        batch.push({ id, source: r.lead_source, ghl_contact_id: r.ghl_contact_id, ghl_account_key: r.ghl_account_key });
      });
      const resolved = await ghlContactUrlsForLeads(batch);
      for (const [id, i] of indexById) urls[i] = resolved.get(id) ?? null;
    }
  } catch (error) {
    console.error(JSON.stringify({
      level: 'error', service: 'explorer-growth-command-center', event: 'ghl_contact_links_unavailable', outcome: 'partial',
      error_class: error instanceof Error ? error.constructor.name : 'Unknown',
    }));
  }
  return rows.map((r, i) => {
    const { ghl_contact_id: _c, lead_source: _s, ghl_account_key: _a, ...rest } = r;
    return { ...rest, ghl_url: urls[i] };
  });
}

/** Attach `lead_id` and `ghl_url` to rows that carry an `enrollment_id` (rows without a profile keep nulls). */
export async function withPersonLinks<T extends { enrollment_id: string }>(rows: T[]): Promise<(T & PersonLinks)[]> {
  const links = await personLinksFor(rows.map((r) => r.enrollment_id));
  return rows.map((r) => ({ ...r, ...(links.get(r.enrollment_id) ?? { lead_id: null, ghl_url: null }) }));
}
