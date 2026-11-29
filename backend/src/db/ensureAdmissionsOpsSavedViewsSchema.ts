import { sequelize } from '../config/database';

/**
 * Admissions & Ops Command Center (AO4.1): saved views on the Students screen, one person's named filter sets.
 * UNIQUE on (owner, screen, name), so saving the same name again updates that view instead of adding a second. Additive only;
 * awaited at boot through boot/admissionsOpsBoot.ts.
 */
export const SAVED_VIEW_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS admissions_ops_saved_views (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     owner VARCHAR(255) NOT NULL,
     screen VARCHAR(32) NOT NULL,
     name VARCHAR(80) NOT NULL,
     filters JSONB NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_saved_views_unique ON admissions_ops_saved_views (owner, screen, name)`,
];

export async function ensureAdmissionsOpsSavedViewsSchema(): Promise<void> {
  for (const sql of SAVED_VIEW_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'admissions_ops_schema_stmt_failed', outcome: 'failure',
        error_class: e?.name ?? 'DatabaseError', context: { message: String(e?.message ?? '').slice(0, 200), stmt: sql.slice(0, 60) } }));
    }
  }
}
