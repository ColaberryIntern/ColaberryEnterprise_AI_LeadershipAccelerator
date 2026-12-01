import { sequelize } from '../config/database';

// PaySimple charge ledger: one row per PaySimple payment our app can tie to a member.
// subscriptions.paysimple_payment_id holds only the LATEST charge (each renewal overwrites
// it), so payment history was being lost. This table keeps every charge with its current
// PaySimple status, and the admin digest's cash figures are summed from it.
//
// Idempotent, additive DDL (sequelize.sync is disabled on this graph): CREATE ... IF NOT
// EXISTS, each statement in its own try/catch so a re-run at boot is a no-op.
export async function ensurePaysimpleChargeSchema(): Promise<void> {
  const statements = [
    `CREATE TABLE IF NOT EXISTS paysimple_charges (
       paysimple_payment_id VARCHAR(40) PRIMARY KEY,
       enrollment_id UUID NOT NULL,
       subscription_id UUID,
       schedule_id VARCHAR(40),
       amount_cents INTEGER NOT NULL,
       status VARCHAR(40) NOT NULL,
       collected BOOLEAN NOT NULL,
       payment_date TIMESTAMPTZ,
       link_source VARCHAR(40) NOT NULL,
       link_note TEXT,
       first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
       last_synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
     )`,
    `CREATE INDEX IF NOT EXISTS idx_paysimple_charges_enrollment ON paysimple_charges (enrollment_id)`,
    `CREATE INDEX IF NOT EXISTS idx_paysimple_charges_subscription ON paysimple_charges (subscription_id)`,
    `CREATE INDEX IF NOT EXISTS idx_paysimple_charges_schedule ON paysimple_charges (schedule_id)`,
  ];
  for (const sql of statements) {
    try {
      await sequelize.query(sql);
    } catch (err: unknown) {
      console.warn('[DB] paysimple_charges schema stmt skipped:', err instanceof Error ? err.message : String(err));
    }
  }
}
