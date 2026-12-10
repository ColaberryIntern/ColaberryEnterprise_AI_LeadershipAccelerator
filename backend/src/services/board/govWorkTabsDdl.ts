/**
 * gov_work_tabs DDL, in one place (GP4 attempt 2, CC-20261205-sch1). The table is lazy: govWorkTabStore creates it on first
 * use. The progress poster and the queue's progress flags read it too, and on a database where no work tab was ever opened
 * the table does not exist yet, so a read that names it fails with 42P01 (CI 48296506132, libraryEndToEnd). Both stores run
 * these same statements before they read, so they can never drift apart. Additive and idempotent (IF NOT EXISTS).
 */
export const WORK_TABS_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS gov_work_tabs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), delivery_project_id uuid NOT NULL, tab text NOT NULL,
        opened_by text NOT NULL, instructions text NOT NULL, opened_at timestamptz NOT NULL DEFAULT NOW())`,
  `CREATE UNIQUE INDEX IF NOT EXISTS gov_work_tabs_one_per_tab ON gov_work_tabs (delivery_project_id, tab)`,
];
