/**
 * Attach a resolved GoHighLevel contact URL to lead-shaped rows on their way out of an endpoint.
 *
 * WHY A DECORATOR AND NOT A TEMPLATE IN THE UI. The location segment of a GHL contact URL names
 * a sub-account, and which one holds a given person is a server-side fact: it depends on the
 * account recorded when the contact was written, and failing that on the lead's brand and source
 * routing. Seven frontend files used to hardcode one location, so every link pointed at Agent
 * Cory AI whether the person was there or not. Four of those six screens do not even have the
 * lead's `source` in scope, so a client-side lookup was never possible in principle.
 *
 * WHY HERE RATHER THAN IN THE SERVICES. `listLeads` and `getLeadDetail` return raw Sequelize
 * instances with no serialization step, which is precisely why there was nowhere to put this.
 * This module is that missing step. It is deliberately tiny and lives outside the four endpoint
 * files it serves, all of which are already over this repo's 500-line ceiling; each of them gains
 * one call rather than a block of logic.
 *
 * COST. One batch resolution per response, not per row. See `ghlContactLinkBatch.ts`.
 *
 * NAMING. The field is `ghl_contact_url`, snake_case to sit beside the `ghl_contact_id` it is
 * derived from on the same payloads. The repo already has `ghlContactUrl` (camelCase, adminOs)
 * and `ghl_url` (Explorer Growth); this follows whichever case its own neighbours use rather than
 * introducing a third convention across all of them.
 */
import { ghlContactUrlsForLeads, type LinkableLead } from './ghlContactLinkBatch';

/** The field every decorated row gains. Null means "we cannot say where this person is". */
export interface WithGhlContactUrl {
  ghl_contact_url: string | null;
}

/** Sequelize instances and plain objects both arrive here; flatten without caring which. */
function plainOf(row: unknown): Record<string, unknown> {
  const maybe = row as { toJSON?: () => Record<string, unknown> };
  return typeof maybe?.toJSON === 'function' ? maybe.toJSON() : { ...(row as Record<string, unknown>) };
}

/**
 * Every row, plus `ghl_contact_url`.
 *
 * `pick` says where the linkable fields live on a row, for payloads that nest the lead (a campaign
 * lead carries its lead under `.lead`). It defaults to the row itself.
 *
 * Rows whose lead cannot be identified keep a null URL rather than being dropped: this is a
 * display affordance, and losing a lead from a list because its CRM link could not be resolved
 * would be a far worse failure than showing no link.
 */
export async function withGhlContactUrls<T>(
  rows: readonly T[],
  pick: (row: T) => LinkableLead | null | undefined = (row) => row as unknown as LinkableLead,
): Promise<Array<Record<string, unknown> & WithGhlContactUrl>> {
  const flattened = rows.map((row) => ({ row, plain: plainOf(row), lead: pick(row) }));
  const linkable = flattened
    .map((f) => f.lead)
    .filter((l): l is LinkableLead => !!l && Number.isFinite(Number(l.id)));

  const urls = await ghlContactUrlsForLeads(linkable);
  return flattened.map((f) => ({
    ...f.plain,
    ghl_contact_url: f.lead ? urls.get(Number(f.lead.id)) ?? null : null,
  }));
}

/** The same for a single row, so a detail endpoint reads as one line. */
export async function withGhlContactUrl<T>(
  row: T,
  pick: (row: T) => LinkableLead | null | undefined = (r) => r as unknown as LinkableLead,
): Promise<Record<string, unknown> & WithGhlContactUrl> {
  return (await withGhlContactUrls([row], pick))[0];
}
