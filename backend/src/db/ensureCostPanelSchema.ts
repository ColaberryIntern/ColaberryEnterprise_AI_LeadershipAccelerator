import { sequelize } from '../config/database';

/**
 * R28 — storage for the cost panel's adjustable assumptions.
 *
 * Ali, 2026-11-29: *"Ram and Ali and super admins can actually drill down and adjust the
 * numbers to get a live update."* "Live" has to mean live for everyone looking, not live in
 * one browser, so an adjustment is written here rather than kept in local storage.
 *
 * Additive and idempotent, in the shape every other ensure* module in this directory uses:
 * one statement per entry, each individually caught so a partial database self-heals on the
 * next boot, and nothing is ever altered or dropped.
 *
 * ── WHY EVERY CHANGE CARRIES WHO AND WHEN ────────────────────────────────────────────────
 *
 * These numbers decide whether the business looks solvent. Two people may change them, and a
 * figure that moved with no record of who moved it is worse than no figure, because the next
 * reader has no way to ask. So `updated_by` and `updated_at` are written on every upsert and
 * are surfaced in the panel beside the value.
 *
 * NUMERIC rather than a money integer: these are rates and percentages as often as dollars,
 * and 22.5% does not survive being stored in cents.
 */
export const COST_PANEL_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS cost_panel_assumptions (
     key         TEXT PRIMARY KEY,
     value       NUMERIC NOT NULL,
     updated_by  TEXT,
     updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  // Per-person pay overrides, keyed on the roster id. Separate from the assumptions table
  // because the access rule is different: a summary-tier viewer may never read this one.
  `CREATE TABLE IF NOT EXISTS cost_panel_people (
     person_id   TEXT PRIMARY KEY,
     amount      NUMERIC,
     unit        TEXT,
     region      TEXT,
     full_time   BOOLEAN,
     active      BOOLEAN,
     updated_by  TEXT,
     updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_cost_panel_people_updated_at
     ON cost_panel_people (updated_at DESC)`,
];

export async function ensureCostPanelSchema(): Promise<void> {
  for (const sql of COST_PANEL_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: any) {
      console.warn('[DB] cost panel schema stmt skipped:', err?.message);
    }
  }
  console.log('[DB] Cost panel schema ensured');
}
