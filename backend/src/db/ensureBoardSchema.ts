import { sequelize } from '../config/database';

/**
 * Tab Board (the VS Code extension staff, interns and Ali install): its four required tables, plus the optional bid rubrics. Additive and idempotent, created at
 * boot (no global sequelize.sync), the ensure*Schema pattern.
 *
 *   board_tickets        (2026-12-02) one Basecamp to-do per intern request or gov contract (services/board/ticketStore.ts)
 *   board_ticket_events  (2026-12-02) the event keys the sync job already posted to each ticket, so nothing posts twice
 *
 *   board_signin_codes   the 6-digit codes emailed at sign-in, stored only as an HMAC, bound to the email and the board's
 *                        state, 10 minutes, 5 tries. Single use is an atomic UPDATE ... WHERE used_at IS NULL.
 *   board_sessions       one row per signed-in board. The token carries its id; every call checks the row, so a session can
 *                        be revoked and a person's access is re-read from the database on every call (never baked in).
 *
 * There is deliberately NO board request table (decision C, 2026-11-30): requests live in the platform's existing queues
 * (agent_domain_change_requests, gov project needs) and the board calls those services, so there is one approval system.
 *
 * Failure: a statement that fails is logged and boot continues (the board is not on the critical path); the assert then
 * reports what is missing so the routes can answer 503 instead of failing per row.
 */
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS board_signin_codes (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     email VARCHAR(320) NOT NULL,
     state VARCHAR(96) NOT NULL,
     code_hash VARCHAR(64) NOT NULL,
     attempts INTEGER NOT NULL DEFAULT 0,
     expires_at TIMESTAMPTZ NOT NULL,
     used_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_board_signin_codes_email ON board_signin_codes (email, created_at)`,
  `CREATE TABLE IF NOT EXISTS board_sessions (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     email VARCHAR(320) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     expires_at TIMESTAMPTZ NOT NULL,
     last_seen_at TIMESTAMPTZ,
     revoked_at TIMESTAMPTZ
   )`,
  `CREATE INDEX IF NOT EXISTS idx_board_sessions_email ON board_sessions (email)`,
  // SYNAPSE live status: when this board's person last used VS Code. Nullable, and only live status reads it.
  `ALTER TABLE board_sessions ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ`,
  // SYNAPSE 1.73.2 (Ali 2026-12-10: Team onboarding shows "which edition they are on"): what this board said it was at its
  // last check-in. Nullable: boards before 1.73.2 never say, and a check-in that does not say leaves the old value.
  `ALTER TABLE board_sessions ADD COLUMN IF NOT EXISTS board_version VARCHAR(20)`,
  `ALTER TABLE board_sessions ADD COLUMN IF NOT EXISTS board_edition VARCHAR(12)`,
  // Ticket store (2026-12-02): which Basecamp to-do belongs to which intern request or gov contract, and which events
  // the sync job already posted to it. One ticket per subject (UNIQUE pair); one post per event key (UNIQUE pair), so a
  // rerun posts nothing twice. See services/board/ticketStore.ts.
  `CREATE TABLE IF NOT EXISTS board_tickets (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     subject_type VARCHAR(16) NOT NULL,
     subject_id VARCHAR(128) NOT NULL,
     kind VARCHAR(16),
     bucket VARCHAR(32) NOT NULL,
     todo_id VARCHAR(32) NOT NULL,
     list_id VARCHAR(32),
     url TEXT NOT NULL,
     created_by VARCHAR(320) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE (subject_type, subject_id)
   )`,
  `CREATE TABLE IF NOT EXISTS board_ticket_events (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     ticket_id UUID NOT NULL REFERENCES board_tickets(id) ON DELETE CASCADE,
     event_key VARCHAR(200) NOT NULL,
     posted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE (ticket_id, event_key)
   )`,
  // Bid rubric (2026-12-03): one per vetted bid, written by the bid's Claude tab from the solicitation documents and shown
  // first in its Brief until the bid is assigned (services/board/bidRubric.ts). Optional: deliberately not in BOARD_TABLES,
  // so a missing table only means "no rubric yet" and never takes the board down.
  // Ali's bid decision on a gov contract (2026-12-03): row present = "We're bidding"; none = still deciding
  // (services/board/boardGovDecision.ts). Optional like the rubrics: a missing table only means the platform stage shows.
  `CREATE TABLE IF NOT EXISTS board_gov_decisions (
     project_id VARCHAR(80) PRIMARY KEY,
     decided_by VARCHAR(320) NOT NULL,
     decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE TABLE IF NOT EXISTS board_bid_rubrics (
     bid_id VARCHAR(80) PRIMARY KEY,
     rubric JSONB NOT NULL,
     written_by VARCHAR(320) NOT NULL,
     written_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  // SYNAPSE School sign-in (SE1.1, CC-20261205-sch1): one row per "sign in like the website" attempt. Only the HMAC of the
  // board's secret state is kept; the portal magic link approves the row, the board collects it once (services/board/
  // schoolHandoff.ts). Optional like board_bid_rubrics: deliberately not in BOARD_TABLES, so a failure here can only
  // stop the school sign-in (its routes answer 503), never the intern or staff board.
  `CREATE TABLE IF NOT EXISTS board_school_handoffs (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     email VARCHAR(320) NOT NULL,
     state_hash VARCHAR(64) NOT NULL UNIQUE,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     expires_at TIMESTAMPTZ NOT NULL,
     approved_at TIMESTAMPTZ,
     code_hash VARCHAR(64),
     attempts INTEGER NOT NULL DEFAULT 0,
     used_at TIMESTAMPTZ
   )`,
  `CREATE INDEX IF NOT EXISTS idx_board_school_handoffs_email ON board_school_handoffs (email, created_at)`,
  // SYNAPSE School Library (SE1.6, schoolLibrary.ts): batch shares and Global requests. Optional like the handoffs table
  // (not in BOARD_TABLES); separate from the staff library_* tables, which are not touched.
  `CREATE TABLE IF NOT EXISTS board_school_shares (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     cohort_id VARCHAR(64) NOT NULL,
     submitter_enrollment_id VARCHAR(64) NOT NULL,
     submitter_email VARCHAR(320) NOT NULL,
     submitter_name VARCHAR(200) NOT NULL,
     idempotency_key VARCHAR(64) NOT NULL,
     type VARCHAR(16) NOT NULL CHECK (type IN ('skill', 'prompt')),
     name VARCHAR(200) NOT NULL,
     envelope TEXT NOT NULL,
     sha256 VARCHAR(64) NOT NULL,
     check_result JSONB NOT NULL,
     global_status VARCHAR(16) NOT NULL DEFAULT 'none' CHECK (global_status IN ('none', 'pending', 'approved', 'rejected', 'reversed')),
     decided_by VARCHAR(320),
     decided_at TIMESTAMPTZ,
     decision_note VARCHAR(500),
     withdrawn_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE (submitter_enrollment_id, idempotency_key)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_board_school_shares_cohort ON board_school_shares (cohort_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_board_school_shares_global ON board_school_shares (global_status) WHERE withdrawn_at IS NULL`,
  // SYNAPSE School setup status (SE1.7, schoolSetup.ts): one row per enrollment, upserted. Optional (not in BOARD_TABLES).
  `CREATE TABLE IF NOT EXISTS board_school_setup (
     enrollment_id VARCHAR(64) PRIMARY KEY,
     cohort_id VARCHAR(64),
     checks JSONB NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
];

export const BOARD_TABLES = ['board_signin_codes', 'board_sessions', 'board_tickets', 'board_ticket_events'] as const;

export async function ensureBoardSchema(run: (sql: string) => Promise<unknown> = (sql) => sequelize.query(sql)): Promise<void> {
  for (const sql of STATEMENTS) {
    try { await run(sql); } catch (err: any) {
      console.warn('[DB] Tab Board schema statement failed:', String(err?.message || err).split('\n')[0]);
    }
  }
}

/**
 * The SQL the readiness check runs. `table_name::text` matters: information_schema columns are the `sql_identifier`
 * domain, and in production the driver handed those rows back as bare strings, so `row.table_name` was undefined, both
 * tables read as missing and the board answered 503 although the tables existed (2026-12-01). Cast to text, always.
 */
export const MISSING_TABLES_SQL =
  `SELECT table_name::text AS table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name::text IN (:names)`;

type TableRow = { table_name: string } | string;
type RunQuery = (sql: string, names: string[]) => Promise<TableRow[]>;

const defaultQuery: RunQuery = async (sql, names) => {
  const [rows] = await sequelize.query(sql, { replacements: { names } });
  return rows as TableRow[];
};

/** Pure: the names a result set holds, whether the driver returned rows as objects or as bare strings. */
export function tableNamesFrom(rows: TableRow[]): Set<string> {
  return new Set(rows.map((r) => (typeof r === 'string' ? r : r?.table_name)).filter((n): n is string => typeof n === 'string'));
}

/** The tables that are missing (empty when the board's schema is all there). */
export async function missingBoardTables(query: RunQuery = defaultQuery): Promise<string[]> {
  const have = tableNamesFrom(await query(MISSING_TABLES_SQL, [...BOARD_TABLES]));
  return BOARD_TABLES.filter((t) => !have.has(t));
}
