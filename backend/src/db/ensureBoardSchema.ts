import { sequelize } from '../config/database';

/**
 * Tab Board (the VS Code extension staff, interns and Ali install): its two tables. Additive and idempotent, created at
 * boot (no global sequelize.sync), the ensure*Schema pattern.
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
];

export const BOARD_TABLES = ['board_signin_codes', 'board_sessions'] as const;

export async function ensureBoardSchema(run: (sql: string) => Promise<unknown> = (sql) => sequelize.query(sql)): Promise<void> {
  for (const sql of STATEMENTS) {
    try { await run(sql); } catch (err: any) {
      console.warn('[DB] Tab Board schema statement failed:', String(err?.message || err).split('\n')[0]);
    }
  }
}

/** The tables that are missing (empty when the board's schema is all there). */
export async function missingBoardTables(): Promise<string[]> {
  const [rows] = await sequelize.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name IN (:names)`,
    { replacements: { names: [...BOARD_TABLES] } },
  );
  const have = new Set((rows as Array<{ table_name: string }>).map((r) => r.table_name));
  return BOARD_TABLES.filter((t) => !have.has(t));
}
