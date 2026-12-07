/**
 * ensureMarketplaceSchema - the Marketplace Intake store (MK1.2, CC-20261206-ab28). Additive only: three NEW tables,
 * every statement IF NOT EXISTS, no foreign key into any existing table, nothing altered. Safe to run on every boot.
 *
 *   marketplace_opportunities       one row per job pulled or pasted from a marketplace (Upwork first). Dedupe key
 *                                   UNIQUE (source, source_job_id): a re-pull refreshes proposals_count + updated_at
 *                                   only (opportunityRepo.upsertOpportunity). Status follows opportunityStatus.ts.
 *                                   Job text is deleted 24 hours after content_fetched_at (MK1.4, retentionPolicy.ts);
 *                                   content_purged_at records when.
 *   marketplace_queries             the saved searches a person picks when pressing Pull (Ali edits the list).
 *   marketplace_proposal_drafts     one row per proposal draft version (MK2.4): our draft text and its check results,
 *                                   UNIQUE (opportunity_id, version). Our words only: the letter paraphrases the job.
 *   marketplace_build_ladders       the build spec a Won opportunity's ladder was rendered from (MK3.2), one per
 *                                   opportunity (UNIQUE), so a resumed ladder write never asks the model again.
 *   marketplace_opportunity_events  one row per status transition (from, to, who, when): the audit trail and the
 *                                   timestamps the efficiency metrics (MK3.3) are computed from. Spec 3.2: UNIQUE
 *                                   (opportunity_id, transition_key), key '<from>-><to>#<n>' (n-th time that edge is
 *                                   taken), so a retried write can never double-post while rework loops stay legal.
 *
 * Failure handling: each statement is attempted independently and a failure is logged with an error_class, never
 * thrown, and these tables are NOT in any boot-required list, so a problem here cannot take the server down; the
 * post-condition check names any table that failed to appear. What it does not handle: a pre-existing table of the
 * same name with a different shape (IF NOT EXISTS leaves it alone; the parity test guards our own DDL).
 */
import { sequelize } from '../config/database';

export const MARKETPLACE_TABLES: ReadonlyArray<string> = [
  'marketplace_opportunities', 'marketplace_queries', 'marketplace_opportunity_events', 'marketplace_proposal_drafts',
  'marketplace_build_ladders',
];

/** Every DDL statement, hoisted so a test can assert the set is additive (CREATE ... IF NOT EXISTS only). */
export const MARKETPLACE_STATEMENTS: ReadonlyArray<string> = [
  `CREATE TABLE IF NOT EXISTS marketplace_opportunities (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     source TEXT NOT NULL,
     source_job_id TEXT NOT NULL,
     url TEXT,
     title TEXT NOT NULL,
     description TEXT,
     budget_type TEXT NOT NULL DEFAULT 'unknown',
     budget_min NUMERIC(12,2),
     budget_max NUMERIC(12,2),
     client JSONB,
     skills TEXT[] NOT NULL DEFAULT '{}',
     proposals_count INTEGER,
     posted_at TIMESTAMPTZ,
     raw JSONB,
     status TEXT NOT NULL DEFAULT 'new',
     score INTEGER,
     band TEXT,
     score_breakdown JSONB,
     matched_service_ids UUID[] NOT NULL DEFAULT '{}',
     matched_case_study_ids UUID[] NOT NULL DEFAULT '{}',
     bc_list_id BIGINT,
     bc_list_url TEXT,
     pulled_by TEXT,
     content_fetched_at TIMESTAMPTZ DEFAULT now(),
     content_purged_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     CONSTRAINT uq_marketplace_opportunity_source_job UNIQUE (source, source_job_id)
   )`,
  // The tab lists by status then score; the scorer reads status = 'new'.
  `CREATE INDEX IF NOT EXISTS idx_marketplace_opportunity_status_score
     ON marketplace_opportunities (status, score DESC)`,
  // The hourly purge (MK1.4) looks for rows whose text is still present and past 24 hours.
  `CREATE INDEX IF NOT EXISTS idx_marketplace_opportunity_content_clock
     ON marketplace_opportunities (content_fetched_at) WHERE content_purged_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS marketplace_queries (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     name TEXT NOT NULL,
     keywords TEXT[] NOT NULL DEFAULT '{}',
     category TEXT,
     min_budget NUMERIC(12,2),
     active BOOLEAN NOT NULL DEFAULT true,
     created_by TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS marketplace_opportunity_events (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     opportunity_id UUID NOT NULL,
     from_status TEXT,
     to_status TEXT NOT NULL,
     actor_kind TEXT NOT NULL,
     actor TEXT NOT NULL,
     note TEXT,
     transition_key TEXT NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     CONSTRAINT uq_marketplace_opportunity_event_transition UNIQUE (opportunity_id, transition_key)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_marketplace_opportunity_events_opp
     ON marketplace_opportunity_events (opportunity_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS marketplace_proposal_drafts (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     opportunity_id UUID NOT NULL,
     version INTEGER NOT NULL,
     draft JSONB NOT NULL,
     checks JSONB NOT NULL,
     created_by TEXT NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     CONSTRAINT uq_marketplace_proposal_draft_version UNIQUE (opportunity_id, version)
   )`,
  `CREATE TABLE IF NOT EXISTS marketplace_build_ladders (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     opportunity_id UUID NOT NULL,
     spec JSONB NOT NULL,
     created_by TEXT NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     CONSTRAINT uq_marketplace_build_ladder_opportunity UNIQUE (opportunity_id)
   )`,
];

function logSchema(level: 'warn' | 'error', event: string, errorClass: string, context: Record<string, unknown>): void {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event, outcome: 'failure', error_class: errorClass, context });
  if (level === 'error') console.error(line); else console.warn(line);
}

/** Run every statement; never throws (boot must survive a failure here). Returns true when all tables exist. */
export async function ensureMarketplaceSchema(): Promise<boolean> {
  for (const sql of MARKETPLACE_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
      logSchema('warn', 'marketplace_schema_stmt_failed', err?.constructor?.name ?? 'DatabaseError', { message: err?.message, sql: sql.slice(0, 80) });
    }
  }
  return assertMarketplaceSchema();
}

/** The post-condition query. Exported so a unit test pins the text casts. */
export const MARKETPLACE_TABLES_PRESENT_SQL =
  `SELECT table_name::text AS table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name::text = ANY($1::text[])`;

/** Post-condition: name any table that failed to appear. */
export async function assertMarketplaceSchema(): Promise<boolean> {
  const problems: string[] = [];
  try {
    // `::text` matters: information_schema columns are the sql_identifier domain, and the real pg driver hands those
    // rows back so that row.table_name is undefined, which reads every table as missing (ensureBoardSchema, 2026-12-01;
    // caught here by the CI integration tier). Cast to text, always.
    const [rows] = await sequelize.query(
      MARKETPLACE_TABLES_PRESENT_SQL,
      { bind: [[...MARKETPLACE_TABLES]] },
    );
    const have = new Set(((rows as Array<{ table_name: string }>) || []).map((r) => r.table_name));
    for (const t of MARKETPLACE_TABLES) if (!have.has(t)) problems.push(`table ${t} missing`);
  } catch (err: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
    problems.push(`schema introspection failed: ${err?.message}`);
  }
  if (problems.length === 0) { console.log('[DB] marketplace schema ensured'); return true; }
  logSchema('error', 'marketplace_schema_invariant_violated', 'SchemaInvariantViolation', {
    problems, impact: 'Marketplace Intake reads/writes will fail; the rest of the app is unaffected.',
    remedy: 'Run the CREATE statements in ensureMarketplaceSchema.',
  });
  return false;
}
