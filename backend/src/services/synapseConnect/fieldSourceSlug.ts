/**
 * The field source slug rule and the "met through a card visit" lookup, with no imports, so the shared leads filter
 * (services/leads/leadWhere.ts) can use it without pulling in the Connect services (which import leadService).
 */
export const FIELD_SOURCE_SLUG = /^[a-z0-9][a-z0-9-]{0,159}$/;

/**
 * SQL for the ids of leads linked to a card visit under one field source: connect_sessions.lead_id is set when a visit
 * exchanges, for a new lead AND for a person who was already a lead (connectLeadBridge attaches, cardExchange links).
 * Without this, a person met at an event who was already in Leads would never show under that event.
 *
 * The slug is interpolated, so it is re-checked here against FIELD_SOURCE_SLUG (lowercase letters, digits, hyphens:
 * nothing that can break out of the quotes). A slug that fails the check returns null and the caller matches nothing.
 */
export function leadIdsMetThroughVisitsSql(slug: string): string | null {
  if (!FIELD_SOURCE_SLUG.test(slug)) return null;
  return `(SELECT cs.lead_id FROM connect_sessions cs JOIN field_lead_sources f ON f.id = cs.field_lead_source_id WHERE f.slug = '${slug}' AND cs.lead_id IS NOT NULL)`;
}
