/**
 * How the partner ledger (partnerLedgerStore) marks a Solution Pack customer on the legacy referral tables: a
 * referral_activity_events row of this event type whose metadata.kind is CUSTOMER_KIND (metadata carries source_id,
 * source_slug, pack_slug and the monthly fee). Kept in a module with no imports so readers of the ledger (card
 * performance, SP2.3) share the exact literals without loading the Sequelize models.
 */
export const CUSTOMER_KIND = 'solution_pack_customer';
export const TERMS_EVENT = 'enrollment_completed';
