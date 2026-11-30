import { sequelize } from '../config/database';

/**
 * R5 — storage for what the Basecamp ingestion did, and for the container declarations a
 * human has made.
 *
 * ── WHY A RUN TABLE AT ALL ───────────────────────────────────────────────────────────────
 *
 * R5's ticket asks for "a failed sync visible as a failure, never an empty timeline", and
 * that sentence is the reason this table exists. The spine already distinguishes a missing
 * table from an empty one (R3 rule 3). It cannot distinguish an empty one from one the
 * ingestion failed to fill, because nothing recorded that the ingestion ran. An initiative
 * with no links would render the same confident "measured zero" either way, which is the
 * failure mode this ladder keeps finding: a surface that cannot tell silence from a broken
 * microphone.
 *
 * `bcSyncService` keeps its last-sync IN MEMORY, so a restart erases the only evidence a
 * sync ever happened. That is survivable for an ops queue someone looks at hourly. It is not
 * survivable for a provenance claim, so this one is a table.
 *
 * APPEND ONLY. A run is never updated after it finishes and never deleted. The history is
 * the point: "it failed once at 3am and has worked since" and "it has failed every run for
 * nine days" are the same single latest row and completely different situations.
 *
 * ── WHY THE CONTAINER MAP IS A TABLE AND NOT A CONSTANT ──────────────────────────────────
 *
 * `basecampInitiativeMap.ts` explains why the seeded map is three entries: the rest requires
 * knowing whether, say, a glass company's billing automation is a "paid 90-day accelerator"
 * pilot, which is Ali's knowledge and not a thing source code should assert. Storing his
 * answers makes extending coverage a decision in a browser rather than a deploy, which is
 * the difference between a map that grows and one that stays at three.
 */
export const REVENUE_INGESTION_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS revenue_ingestion_runs (
     id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     source_system   TEXT NOT NULL,
     trigger         TEXT NOT NULL,
     status          TEXT NOT NULL,
     considered      INTEGER NOT NULL DEFAULT 0,
     matched         INTEGER NOT NULL DEFAULT 0,
     created_links   INTEGER NOT NULL DEFAULT 0,
     already_linked  INTEGER NOT NULL DEFAULT 0,
     blocked_by_unlink INTEGER NOT NULL DEFAULT 0,
     rejected        INTEGER NOT NULL DEFAULT 0,
     skipped         JSONB NOT NULL DEFAULT '{}'::jsonb,
     -- The undeclared containers this run saw, biggest first, capped at 25. Stored ON THE RUN
     -- rather than recomputed for the panel, which buys two things beyond the obvious saving
     -- of reading 8,368 rows on every page load: there is exactly one implementation of the
     -- ranking (the pure one the plan uses, which is the one under test), and the proposals a
     -- reader sees cannot disagree with the counts printed beside them, because both came out
     -- of the same pass. A live recount would drift from the run it is displayed next to.
     unmatched_containers JSONB NOT NULL DEFAULT '[]'::jsonb,
     correlation_id  TEXT,
     error_class     TEXT,
     error_summary   TEXT,
     started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
     completed_at    TIMESTAMPTZ
   )`,
  // Every read of this table is "the latest run, optionally for one source system", so the
  // index matches that query rather than being a general-purpose one on started_at.
  `CREATE INDEX IF NOT EXISTS idx_revenue_ingestion_runs_latest
     ON revenue_ingestion_runs (source_system, started_at DESC)`,
  // Additive, for a database created before the column existed. Postgres has no
  // ADD COLUMN IF NOT EXISTS before 9.6 but does have it now, so this is a true no-op on
  // re-run rather than a caught exception.
  `ALTER TABLE revenue_ingestion_runs
     ADD COLUMN IF NOT EXISTS unmatched_containers JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `CREATE TABLE IF NOT EXISTS revenue_ingestion_container_map (
     container_kind  TEXT NOT NULL,
     container_id    TEXT NOT NULL,
     label           TEXT NOT NULL,
     initiative_type TEXT NOT NULL,
     initiative_key  TEXT NOT NULL,
     relation        TEXT NOT NULL,
     confidence      NUMERIC NOT NULL,
     evidence        TEXT NOT NULL,
     assigned_by     TEXT NOT NULL,
     created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (container_kind, container_id)
   )`,
  // A declaration must carry a confidence the spine will accept, or the links it produces
  // are rejected one at a time at write time with no indication the MAPPING is what is
  // wrong. Checked here so a bad assignment fails where it is made.
  `ALTER TABLE revenue_ingestion_container_map
     ADD CONSTRAINT revenue_ingestion_container_map_confidence_range
     CHECK (confidence >= 0 AND confidence <= 1)`,
];

export async function ensureRevenueIngestionSchema(): Promise<void> {
  for (const sql of REVENUE_INGESTION_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: any) {
      // Expected and harmless on every boot after the first for the ALTER above: Postgres
      // has no ADD CONSTRAINT IF NOT EXISTS, so re-adding throws 42710. Same additive,
      // self-healing shape as every other ensure* module here.
      const msg = String(err?.message || '');
      if (!/already exists|duplicate/i.test(msg)) {
        console.warn('[DB] revenue ingestion schema stmt skipped:', msg);
      }
    }
  }
  console.log('[DB] Revenue ingestion schema ensured');
}
