import { sequelize } from '../config/database';
import { clientPortalStatements, CLIENT_PORTAL_TABLE_SPECS } from './clientPortalTableSpecs';

/**
 * Enterprise Client Portal schema (EP1.1, EP2.1, EP2.2, EP2.4, EP2.5, EP3.1, EP3.2): 22 client_* tables, idempotent raw DDL generated from
 * clientPortalTableSpecs.ts (which also defines the models), same pattern as ensureVoiceStudioSchema.ts.
 *
 * ADDITIVE ONLY: CREATE TABLE / CREATE INDEX IF NOT EXISTS. While every client_portals.enabled is false
 * (the default) no client reads these tables, so they are inert. Rollback is "leave them unused".
 *
 * Failure: each statement is attempted independently; a failure is logged as structured JSON with an
 * error_class and never thrown, so one bad statement cannot stop the server. Re-running boot retries it.
 */
export const CLIENT_PORTAL_TABLES: readonly string[] = CLIENT_PORTAL_TABLE_SPECS.map((t) => t.table);

function logStatementFailure(sql: string, err: unknown): void {
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'error',
    service: 'backend',
    event: 'ensure_client_portal_schema_statement_failed',
    outcome: 'failure',
    error_class: err instanceof Error ? err.constructor.name : 'UnknownError',
    context: { sql: sql.slice(0, 160), message: err instanceof Error ? err.message : String(err) },
  }));
}

export async function ensureClientPortalSchema(): Promise<{ attempted: number; failed: number }> {
  let failed = 0;
  const statements = clientPortalStatements();
  for (const sql of statements) {
    try {
      await sequelize.query(sql);
    } catch (err) {
      failed += 1;
      logStatementFailure(sql, err);
    }
  }
  return { attempted: statements.length, failed };
}
