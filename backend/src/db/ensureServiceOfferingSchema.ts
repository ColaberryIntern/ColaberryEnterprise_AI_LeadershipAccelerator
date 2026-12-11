/**
 * ensureServiceOfferingSchema — Colaberry's own service catalog, additive.
 *
 * The set of services/capabilities the company offers, so a government opportunity can later be matched against
 * them (the matcher is a separate, advisory feature; this table is just the store). Tenant-scoped and owned by
 * Enterprise. A service is RETIRED (status flip), never hard-deleted, so history and any past match references
 * stay intact. Every CREATE is `IF NOT EXISTS`; the table FKs to nothing and alters no existing table — as safe
 * as a new nullable column.
 *
 *   service_offerings — one row per offering: name/description/category, keywords + NAICS + PSC codes (JSONB string
 *                       arrays used by the deterministic matcher), free-text past_performance, an internal owner,
 *                       and status (active|growth|retired), plus nullable price_min/price_max/price_unit/
 *                       typical_weeks/demo_url (MK1.1) and deposit_usd (C0.7), all additive ADD COLUMN IF NOT EXISTS.
 */
import { sequelize } from '../config/database';

export const REQUIRED_TABLES: ReadonlyArray<string> = ['service_offerings'];

/** Every DDL statement, hoisted so a test can assert the whole set is additive (CREATE ... IF NOT EXISTS only). */
export const SERVICE_OFFERING_STATEMENTS: ReadonlyArray<string> = [
  `CREATE TABLE IF NOT EXISTS service_offerings (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     tenant_id UUID NOT NULL,
     organization_id UUID,
     name TEXT NOT NULL,
     description TEXT,
     category TEXT,
     keywords_json JSONB,
     naics_codes_json JSONB,
     psc_codes_json JSONB,
     past_performance TEXT,
     owner TEXT,
     status TEXT NOT NULL DEFAULT 'active',
     created_by TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  // The catalog is read by (tenant, status) — "the active services for this team" is the hot path (the matcher
  // and the list screen both use it), so index exactly that.
  `CREATE INDEX IF NOT EXISTS idx_service_offering_tenant_status
     ON service_offerings (tenant_id, status)`,
  // Marketplace Intake MK1.1 (CC-20261206-ab28): pricing + delivery signals the marketplace scorer and proposal
  // drafter read. All NULLABLE with no default, so existing rows are untouched and empty means "not priced yet" (the
  // drafter then writes "[PRICE: Ali to set]"). Real prices are entered by a person in the admin page, never
  // committed. ADD COLUMN IF NOT EXISTS makes each statement a no-op on the second boot.
  `ALTER TABLE service_offerings ADD COLUMN IF NOT EXISTS price_min NUMERIC(12,2)`,
  `ALTER TABLE service_offerings ADD COLUMN IF NOT EXISTS price_max NUMERIC(12,2)`,
  `ALTER TABLE service_offerings ADD COLUMN IF NOT EXISTS price_unit TEXT`,
  `ALTER TABLE service_offerings ADD COLUMN IF NOT EXISTS typical_weeks INTEGER`,
  `ALTER TABLE service_offerings ADD COLUMN IF NOT EXISTS demo_url TEXT`,
  // C0.7: a deposit taken once at the start, on top of the recurring price. Added because three of the six offers
  // approved on 2026-12-11 could not be stored at all - a build priced "$888 a month after $7,777 down" had
  // nowhere to put the $7,777, so a proposal drafted from the catalog quoted the monthly and silently omitted a
  // five-figure charge. Nullable with no default: empty means "no deposit", which is what every existing row means.
  // price_unit stays plain TEXT with no CHECK constraint, exactly as the five MK1.1 columns left it, so widening
  // the allowed units to include 'person' is an application-level change and needs no DDL at all.
  `ALTER TABLE service_offerings ADD COLUMN IF NOT EXISTS deposit_usd NUMERIC(12,2)`,
];

export async function ensureServiceOfferingSchema(): Promise<void> {
  for (const sql of SERVICE_OFFERING_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: any) {
      console.warn('[DB] service offering schema stmt skipped:', err?.message);
    }
  }
  await assertServiceOfferingSchema();
}

/** Post-condition: name the table if it failed to appear (bool_or introspection — see ensureGovQualificationSchema). */
export async function assertServiceOfferingSchema(): Promise<boolean> {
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
    console.log('[DB] service offering schema ensured');
    return true;
  }
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'error', service: 'backend',
    event: 'service_offering_schema_invariant_violated', outcome: 'failure',
    error_class: 'SchemaInvariantViolation',
    context: { problems, impact: 'Service catalog reads/writes will fail.', remedy: 'Run the CREATE statements in ensureServiceOfferingSchema.' },
  }));
  return false;
}
