/**
 * Every run of a domain agent's tool, and WHO ran it: a human or a machine. APPEND-ONLY, except
 * the one review a person adds to a run afterwards.
 *
 * CC-20261203-q7dn. Ali, 2026-12-03: "should be a tool and then attached to the button and we
 * should be able to tell the difference between a human and machine running it." The first tool
 * built for a domain agent (read_curriculum_health_snapshots, PlatformDomainAgent) gets a Run
 * button for its builder; later the agent's own runtime will call the same tool. Both land here,
 * and `run_by_kind` is the column that tells them apart.
 *
 * ## Why not the existing tool telemetry
 *
 * `withToolRecording` -> `emitToolCall` is fire-and-forget telemetry that records argument KEYS
 * and never an identity, by design ("Not a grant and not an identity"). A step 4 evidence trail
 * needs the opposite: who ran it, what it answered, and whether a person judged the answer right.
 * That is a record, not telemetry, so it gets a table. The telemetry still fires as well.
 *
 * ## Batches (Ali, 2026-12-29, change request 65be66d8)
 *
 * `agent_domain_tool_run_batches` is one task's worth of runs, made by the agent's own software in one
 * go and signed off ONCE by an approver. A run points at its batch through `batch_id`. Two CHECKs carry
 * the rule: a batch cannot be reviewed before it is complete, and a review always says who and when.
 * The partial unique index allows one running batch per agent and tool, so a double click cannot start two.
 *
 * ## What it deliberately cannot hold
 *
 * No grant, no status for the agent, no autonomy level. A row here cannot make a tool usable; it
 * only records that a usable tool was run. The service refuses to run a tool that is not
 * registered for the agent, not granted, or whose agent is disabled, before any row is written.
 *
 * ## Failure behavior
 *
 * Statements are idempotent (IF NOT EXISTS). A failing statement is logged with its class and
 * the boot continues; the assert then reports what is missing, and the guarded entry point turns
 * that into `{ ok: false }`. A missing table costs the Run button (the route answers 503), never
 * the port binding.
 */

import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { normalizeNameRows } from './ensureAgentDomainProjectSchema';

const T = 'agent_domain_tool_runs';
const B = 'agent_domain_tool_run_batches';

export const REQUIRED_TABLES: ReadonlyArray<string> = [T, B];

export const REQUIRED_COLUMNS: ReadonlyArray<string> = [
  `${T}.id`,
  `${T}.agent_id`,
  `${T}.tool_name`,
  // WHO ran it: the human/machine distinction, and the identity within it.
  `${T}.run_by_kind`,
  `${T}.run_by_identity`,
  `${T}.surface`,
  // WHAT it answered.
  `${T}.ok`,
  `${T}.duration_ms`,
  `${T}.result`,
  // A person's judgment of the answer, added once afterwards.
  `${T}.review_verdict`,
  `${T}.review_note`,
  `${T}.reviewed_by`,
  `${T}.reviewed_at`,
  `${T}.batch_id`,
  `${T}.created_at`,
  ...['id', 'agent_id', 'tool_name', 'task_id', 'source_commit', 'status', 'started_by', 'planned_runs', 'report',
    'failure_class', 'review_verdict', 'review_note', 'reviewed_by', 'reviewed_at', 'created_at', 'finished_at'].map((c) => `${B}.${c}`),
];

export const REQUIRED_INDEXES: ReadonlyArray<string> = ['idx_adtr_agent_tool_created', 'idx_adtr_batch', 'uq_adtrb_one_running'];

export const REQUIRED_CHECKS: ReadonlyArray<string> = [
  'chk_adtr_run_by_kind_is_known',
  'chk_adtr_run_by_identity_not_blank',
  'chk_adtr_review_verdict_is_known',
  'chk_adtr_review_is_whole',
  'chk_adtrb_status_is_known',
  'chk_adtrb_started_by_not_blank',
  'chk_adtrb_review_is_whole',
  'chk_adtrb_review_only_when_complete',
];

const STATEMENTS: ReadonlyArray<string> = [
  `CREATE TABLE IF NOT EXISTS ${T} (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     agent_id UUID NOT NULL REFERENCES ai_agents (id) ON DELETE CASCADE,
     tool_name TEXT NOT NULL,
     run_by_kind TEXT NOT NULL,
     run_by_identity TEXT NOT NULL,
     surface TEXT NOT NULL,
     ok BOOLEAN NOT NULL,
     duration_ms INTEGER NOT NULL DEFAULT 0,
     result JSONB,
     review_verdict TEXT,
     review_note TEXT,
     reviewed_by TEXT,
     reviewed_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     -- Two kinds, not an open string: "who ran it" is only answerable if the values are known.
     CONSTRAINT chk_adtr_run_by_kind_is_known CHECK (run_by_kind IN ('human', 'machine')),
     CONSTRAINT chk_adtr_run_by_identity_not_blank CHECK (length(btrim(run_by_identity)) > 0),
     CONSTRAINT chk_adtr_review_verdict_is_known CHECK (review_verdict IS NULL OR review_verdict IN ('matches', 'does_not_match')),
     -- A verdict always says who gave it and when; half a review is not a review.
     CONSTRAINT chk_adtr_review_is_whole CHECK (
       (review_verdict IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL)
       OR (review_verdict IS NOT NULL AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
     )
   )`,
  // "The recent runs of this tool on this agent" is the only question asked of it.
  `CREATE INDEX IF NOT EXISTS idx_adtr_agent_tool_created ON ${T} (agent_id, tool_name, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS ${B} (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     agent_id UUID NOT NULL REFERENCES ai_agents (id) ON DELETE CASCADE,
     tool_name TEXT NOT NULL,
     task_id TEXT NOT NULL,
     source_commit TEXT NOT NULL,
     status TEXT NOT NULL,
     started_by TEXT NOT NULL,
     planned_runs INTEGER NOT NULL,
     report JSONB,
     failure_class TEXT,
     review_verdict TEXT,
     review_note TEXT,
     reviewed_by TEXT,
     reviewed_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     finished_at TIMESTAMPTZ,
     CONSTRAINT chk_adtrb_status_is_known CHECK (status IN ('running', 'complete', 'failed')),
     CONSTRAINT chk_adtrb_started_by_not_blank CHECK (length(btrim(started_by)) > 0),
     CONSTRAINT chk_adtrb_review_is_whole CHECK (
       (review_verdict IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL)
       OR (review_verdict IN ('matches', 'does_not_match') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
     ),
     CONSTRAINT chk_adtrb_review_only_when_complete CHECK (review_verdict IS NULL OR status = 'complete')
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_adtrb_one_running ON ${B} (agent_id, tool_name) WHERE status = 'running'`,
  // Existing rows stay NULL: every run made before batches was made on its own.
  `ALTER TABLE ${T} ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES ${B} (id)`,
  `CREATE INDEX IF NOT EXISTS idx_adtr_batch ON ${T} (batch_id) WHERE batch_id IS NOT NULL`,
];

/** Net-new, so it reverts whole. Runs first: they point at batches. */
export const ROLLBACK_STATEMENTS: ReadonlyArray<string> = [`DROP TABLE IF EXISTS ${T}`, `DROP TABLE IF EXISTS ${B}`];

export async function ensureAgentDomainToolRunSchema(): Promise<void> {
  for (const statement of STATEMENTS) {
    try {
      await sequelize.query(statement);
    } catch (err: unknown) {
      console.warn(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'warn',
        service: 'backend',
        event: 'agent_domain_tool_run_schema_statement_failed',
        outcome: 'failure',
        error_class: err instanceof Error ? err.constructor.name : 'UnknownError',
        context: { message: err instanceof Error ? err.message : String(err) },
      }));
    }
  }
}

/** NAMED bind plus `normalizeNameRows`, the shape proven against this driver by its siblings. */
async function readNames(sql: string, names: ReadonlyArray<string>): Promise<string[]> {
  const rows = await sequelize.query(sql, { bind: { names: names as string[] }, type: QueryTypes.SELECT });
  return normalizeNameRows(rows);
}

export async function assertAgentDomainToolRunSchema(): Promise<void> {
  const problems: string[] = [];
  const tables = await readNames(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = ANY($names)`,
    REQUIRED_TABLES,
  );
  for (const t of REQUIRED_TABLES) if (!tables.includes(t)) problems.push(`missing table ${t}`);

  if (problems.length === 0) {
    const cols = await readNames(
      `SELECT table_name || '.' || column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ANY($names)`,
      REQUIRED_TABLES,
    );
    for (const c of REQUIRED_COLUMNS) if (!cols.includes(c)) problems.push(`missing column ${c}`);
    const idx = await readNames(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = ANY($names)`,
      REQUIRED_TABLES,
    );
    for (const i of REQUIRED_INDEXES) if (!idx.includes(i)) problems.push(`missing index ${i}`);
    const checks = await readNames(
      `SELECT constraint_name FROM information_schema.table_constraints
        WHERE table_schema = 'public' AND table_name = ANY($names) AND constraint_type = 'CHECK'`,
      REQUIRED_TABLES,
    );
    for (const c of REQUIRED_CHECKS) if (!checks.includes(c)) problems.push(`missing constraint ${c}`);
  }

  if (problems.length > 0) throw new Error(`SchemaInvariantViolation: ${problems.join('; ')}`);
}

export interface GuardedAgentDomainToolRunSchemaResult { ok: boolean; error_class?: string }

/** Boot entry point. CANNOT REJECT, the same contract its siblings have. */
export async function ensureAgentDomainToolRunSchemaGuarded(): Promise<GuardedAgentDomainToolRunSchemaResult> {
  try {
    await ensureAgentDomainToolRunSchema();
    await assertAgentDomainToolRunSchema();
    return { ok: true };
  } catch (err: unknown) {
    const error_class = err instanceof Error ? err.constructor.name : 'UnknownError';
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'backend',
      event: 'agent_domain_tool_run_schema_unavailable',
      outcome: 'failure',
      error_class,
      context: { message: err instanceof Error ? err.message : String(err) },
    }));
    return { ok: false, error_class };
  }
}
