/**
 * ensureCommercialOfferSchema — what Colaberry SELLS, kept apart from what Colaberry CAN DO. Additive.
 *
 * `service_offerings` is a CAPABILITY catalog. One `status` field on each of its rows drives four separate
 * surfaces at once: the government-bid fit prompt, the public /government page, marketplace scoring, and the
 * proposal drafter's allowed-price set. `active` reaches all four; `growth` reaches none of them, quoting
 * included. There is therefore NO value of `status` that makes a row quotable while keeping it out of
 * government bid matching, which is what a commercial price list needs. One field cannot do both jobs, so the
 * commercial offers get their own table and the capability catalog is left exactly as it is.
 *
 * Three further things made a new row in `service_offerings` the wrong answer rather than merely the untidy one:
 *
 *   - TWO OFFERS CAN SHARE ONE CAPABILITY. A system build and an application build are different prices,
 *     different terms and different deposits, and both deliver "Enterprise AI Build & System Modernization".
 *     A single row has one price, so storing them there means one of the two silently overwrites the other.
 *   - SOME OFFERS MAP TO NO CAPABILITY AT ALL. Project management, weekly classes and a data-protection pack
 *     are things we charge for; none of them is a capability a contracting officer would match against.
 *   - A CAPABILITY ROW IS NOT A COMMERCIAL SHAPE. An offer needs a term length, a one-off deposit alongside a
 *     recurring price, and a delivery hour budget. Bolting those onto the capability catalog would push them
 *     into the gov-fit prompt and the public page, which read whole rows.
 *
 * MANY TO MANY between the two, for the same reason the case-study link is: both directions are real questions.
 * An offer asks which capabilities it delivers; a capability asks which offers sell it.
 *
 * NOTHING HERE IS A CONFIRMED MAPPING UNTIL A PERSON MAKES IT ONE. A link is born `suggested` with the reasoning
 * that produced it, and only a human moves it to `confirmed`. The first draft of this mapping was one engineer's
 * reading of 23 capability names; a mapping that reads as approved when nobody approved it would put an offer's
 * hour budget against the wrong work and quote a margin that was never checked.
 *
 * NO REAL PRICE APPEARS IN THIS REPOSITORY. This repo is public. Every price column is nullable with no default;
 * the figures are entered by a person through the admin page and live only in the database. An empty price means
 * "not priced yet", which is what every row means the moment this table is created.
 *
 * ON DELETE CASCADE on both link parents, matching ensureCaseStudyServiceLinkSchema and for its reason: a case
 * study deleted on 2026-10-02 rolled back on an undeclared foreign key, and cascade means a future deletion can
 * neither orphan a link nor be blocked by one.
 *
 * READ BY NOTHING YET, deliberately. This phase creates the store and its models and stops there, so it can be
 * reviewed and reverted without touching a single code path that is live today. Admin entry, quoting from these
 * rows, and tying a published price to one are separate changes.
 *
 *   commercial_offers              — one row per thing we sell: a plan rung or an add-on.
 *   commercial_offer_service_links — one row per (offer, capability) pair, with a human decision on it.
 */
import { sequelize } from '../config/database';

export const REQUIRED_TABLES: ReadonlyArray<string> = [
  'commercial_offers',
  'commercial_offer_service_links',
];

/** A plan rung on the ladder, or an extra sold alongside one. Nothing else is a valid kind. */
export const COMMERCIAL_OFFER_KINDS = ['plan', 'add_on'] as const;

/** Offers are RETIRED by a status flip, never hard-deleted, so a past quote still resolves. */
export const COMMERCIAL_OFFER_STATUSES = ['draft', 'active', 'retired'] as const;

/** A proposal, a human decision, or a human refusal. Nothing else is a valid link state. */
export const COMMERCIAL_OFFER_LINK_STATES = ['suggested', 'confirmed', 'rejected'] as const;

/** Every DDL statement, hoisted so a test can assert the whole set is additive (CREATE ... IF NOT EXISTS only). */
export const COMMERCIAL_OFFER_STATEMENTS: ReadonlyArray<string> = [
  // `slug` is the stable key a later change can point a published price at; `name` is free to be reworded.
  // `price_monthly` is the recurring charge and `price_unit` says what it is per (a cohort seat is priced per
  // person, a retainer per month). `price_once` is a charge that is the WHOLE price and recurs never — an audit.
  // `deposit_usd` is different and the distinction matters: a down payment taken once ON TOP of a recurring
  // price. Keeping them apart is why a build quoted "a deposit, then a monthly retainer" can be stored without
  // either figure disappearing. `delivery_hours_monthly` is the internal hour budget the margin is computed
  // from; it is nullable because no delivery hour in this company has ever been time-tracked, and a guessed
  // number stored as fact is worse than an empty column. `claim_key` is where a published price will later be
  // tied back to its row, nullable and read by nothing, so that change needs no DDL of its own.
  `CREATE TABLE IF NOT EXISTS commercial_offers (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     tenant_id UUID NOT NULL,
     slug TEXT NOT NULL,
     name TEXT NOT NULL,
     summary TEXT,
     kind TEXT NOT NULL DEFAULT 'plan',
     ladder_rank INTEGER,
     price_monthly NUMERIC(12,2),
     price_once NUMERIC(12,2),
     deposit_usd NUMERIC(12,2),
     price_unit TEXT,
     term_months INTEGER,
     delivery_hours_monthly NUMERIC(8,2),
     status TEXT NOT NULL DEFAULT 'draft',
     claim_key TEXT,
     notes TEXT,
     created_by TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  // One row per slug per tenant. Without this a second entry of the same offer appears as a rival price rather
  // than an edit, and a quote has no way to tell which of the two is the one in force.
  `CREATE UNIQUE INDEX IF NOT EXISTS commercial_offers_tenant_slug_idx
     ON commercial_offers (tenant_id, slug)`,
  // "The sellable offers for this tenant" is the only hot read, exactly as (tenant_id, status) is on the
  // capability catalog, so index precisely that.
  `CREATE INDEX IF NOT EXISTS commercial_offers_tenant_status_idx
     ON commercial_offers (tenant_id, status)`,
  // FKs both parents. `commercial_offers` is created directly above; `service_offerings` is created by
  // ensureServiceOfferingSchema, which is why this module must be awaited after it — a foreign key naming a
  // table that does not exist yet is a boot error, not a no-op.
  `CREATE TABLE IF NOT EXISTS commercial_offer_service_links (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     offer_id UUID NOT NULL REFERENCES commercial_offers(id) ON DELETE CASCADE,
     service_offering_id UUID NOT NULL REFERENCES service_offerings(id) ON DELETE CASCADE,
     state TEXT NOT NULL DEFAULT 'suggested',
     rationale TEXT,
     decided_by TEXT,
     decided_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  // One row per pair, so re-proposing a mapping a person already rejected updates that row instead of arriving
  // as a fresh suggestion.
  `CREATE UNIQUE INDEX IF NOT EXISTS commercial_offer_service_links_pair_idx
     ON commercial_offer_service_links (offer_id, service_offering_id)`,
  // Both directions get asked, so both get an index: an offer's capabilities, and a capability's offers.
  `CREATE INDEX IF NOT EXISTS commercial_offer_service_links_by_offer_idx
     ON commercial_offer_service_links (offer_id, state)`,
  `CREATE INDEX IF NOT EXISTS commercial_offer_service_links_by_service_idx
     ON commercial_offer_service_links (service_offering_id, state)`,
];

/**
 * Creates the offer store. Statement errors are logged and skipped rather than thrown, matching
 * ensureServiceOfferingSchema: nothing reads these tables yet, so a failure here must not stop the backend
 * binding its port. The post-condition below names any table that failed to appear.
 */
export async function ensureCommercialOfferSchema(): Promise<void> {
  for (const statement of COMMERCIAL_OFFER_STATEMENTS) {
    try {
      await sequelize.query(statement);
    } catch (err: any) {
      console.warn('[DB] commercial offer schema stmt skipped:', err?.message);
    }
  }
  await assertCommercialOfferSchema();
}

/** Post-condition: name any table that failed to appear (bool_or introspection — see ensureServiceOfferingSchema). */
export async function assertCommercialOfferSchema(): Promise<boolean> {
  const problems: string[] = [];
  try {
    const selects = REQUIRED_TABLES.map((t, i) => `bool_or(table_name = '${t}') AS t${i}`).join(', ');
    const [rows] = await sequelize.query(
      `SELECT ${selects} FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const row = (((rows as any[]) || [])[0] || {}) as Record<string, boolean>;
    REQUIRED_TABLES.forEach((t, i) => { if (!row[`t${i}`]) problems.push(`table ${t} missing`); });
  } catch (err: any) {
    problems.push(`schema introspection failed: ${err?.message}`);
  }

  if (problems.length === 0) {
    console.log('[DB] commercial offer schema ensured');
    return true;
  }
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'error', service: 'backend',
    event: 'commercial_offer_schema_invariant_violated', outcome: 'failure',
    error_class: 'SchemaInvariantViolation',
    context: {
      problems,
      impact: 'The commercial offer catalog cannot be entered or read. Nothing live depends on it yet.',
      remedy: 'Run the CREATE statements in ensureCommercialOfferSchema; the link table needs service_offerings first.',
    },
  }));
  return false;
}

export default ensureCommercialOfferSchema;
