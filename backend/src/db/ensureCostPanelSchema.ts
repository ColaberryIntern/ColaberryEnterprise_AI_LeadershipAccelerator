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
 *
 * -- WHY AN OVERRIDE CARRIES ITS OWN CONFIDENCE -------------------------------------------
 *
 * The panel labels every figure measured, estimate or unknown, because most of this cost base
 * is a guess and a panel that drew all three alike would be read as far more solid than it is.
 * Until 2026-12-07 this table could not carry a confidence, so correcting a salary to the real
 * payroll number still displayed it as an estimate: the seed's label survived the correction
 * that disproved it. On 7 December five real India salaries were entered and every one of them
 * read as a guess, which understates the panel in the one direction nobody checks for.
 *
 * A confidence therefore belongs to the override, not only to the seed. Promoting one is an
 * attributable act: `updated_by` and `updated_at` are written on the same row.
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
     confidence  TEXT,
     updated_by  TEXT,
     updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  // Added 2026-12-07. CREATE TABLE IF NOT EXISTS above is a no-op on a database that already
  // has the table, so the column has to be added separately or every deployment that predates
  // today keeps displaying a measured salary as a guess. See the header note.
  `ALTER TABLE cost_panel_people ADD COLUMN IF NOT EXISTS confidence TEXT`,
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
