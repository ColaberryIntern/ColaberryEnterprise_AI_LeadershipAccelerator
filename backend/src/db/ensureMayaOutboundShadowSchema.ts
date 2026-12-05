/**
 * ensureMayaOutboundShadowSchema - the shadow record: what the score WOULD have decided, stored
 * beside what the person actually decided.
 *
 * ## Why this table exists, in the words of the code that promised it
 *
 * `outboundAutomationControls.ts` reports `auto_approve_confidence` as `state: 'not_built'` with
 * this `blocked_until`:
 *
 *   > "Nothing reads a threshold yet. Next comes shadow mode, which records what the automation
 *   > WOULD have decided beside what you actually decided. Once that record shows the score
 *   > predicts your own calls, the slider becomes real."
 *
 * This is that record. It is the evidence step, and nothing more than the evidence step.
 *
 * ## THE SCORE IS CAPTURED AT QUEUE TIME, AND THAT IS THE WHOLE POINT
 *
 * A score computed later is a different score. `composeConfidence`'s heaviest single input,
 * `agreement` (weight 20), is `COUNT(*)` over the approvals table's own decided rows. Score a
 * message after Ali decided it and that count includes his decision on this very message, plus
 * every decision he made in between. The sweep would then be grading the score on information
 * that did not exist when the score would have had to fire.
 *
 * So the row is written once, at the moment the message enters the queue, from the inputs an
 * auto-approver would genuinely have had in hand. `captured_at` is not decoration: it is the
 * claim that this reading predates the decision it is being compared against.
 *
 * ## WHAT THIS TABLE CANNOT DO
 *
 * It holds no `status`, no `decided_by`, no `approve_after`, no `body` and no recipient. It is
 * not a queue, it cannot be a queue, and no code can read a row out of it and send anything,
 * because a row carries no message and no address. `__tests__/outboundShadowCannotDecide.test.ts`
 * asserts the exact column list in both directions, so adding one of those columns fails the
 * build rather than quietly turning an evidence log into a second decision path.
 *
 * The human decision is deliberately NOT copied here. It already lives on
 * `maya_outbound_approvals` (`status`, `decided_by`, `decided_at`), and a second copy of an audit
 * trail is a second thing that can drift from the truth. The sweep joins on `approval_id`.
 *
 * ## PII
 *
 * No email address, no name, no lead id. `capability`, `composed_by` and `correlation_id` are the
 * same opaque strings every log line already carries, and `inputs` holds `composeConfidence`'s
 * own measurement strings, which describe scores and counts.
 */

import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { normalizeNameRows } from './ensureAgentDomainProjectSchema';

export const REQUIRED_TABLES: ReadonlyArray<string> = ['maya_outbound_shadow_scores'];

const T = 'maya_outbound_shadow_scores';

export const REQUIRED_COLUMNS: ReadonlyArray<string> = [
  `${T}.id`,
  // WHICH queued message this is the reading for. Unique: one message, one reading.
  `${T}.approval_id`,
  // WHEN the reading was taken. The claim that it predates the decision it is compared against.
  `${T}.captured_at`,
  // CONTEXT, all of it already in the logs. No recipient, no address, no name.
  `${T}.capability`,
  `${T}.composed_by`,
  `${T}.correlation_id`,
  `${T}.decision_id`,
  // THE READING ITSELF.
  `${T}.percent`,
  `${T}.coverage`,
  // Every input, so a later analysis can recompose variants without re-running history.
  `${T}.inputs`,
  `${T}.caveats`,
];

/**
 * Columns this table must NEVER have.
 *
 * Not enforceable as a constraint - SQL cannot assert the absence of a column - so it is enforced
 * as a test over this list. The point of naming them here rather than only in the test is that
 * the reason travels with the schema: each of these would turn an evidence log into something
 * that could hold a decision or a message.
 */
export const FORBIDDEN_COLUMNS: ReadonlyArray<string> = [
  'status',
  'decided_by',
  'decided_at',
  'approve_after',
  'auto_approved',
  'body',
  'recipient_address',
  'recipient_ref',
];

export const REQUIRED_INDEXES: ReadonlyArray<string> = [
  'uq_moss_approval_id',
  'idx_moss_captured_at',
  'idx_moss_capability_captured',
];

export const REQUIRED_CHECKS: ReadonlyArray<string> = [
  'chk_moss_percent_is_a_percentage',
  'chk_moss_coverage_is_a_percentage',
  'chk_moss_inputs_is_an_array',
  'chk_moss_context_is_present',
];

const STATEMENTS: ReadonlyArray<string> = [
  `CREATE TABLE IF NOT EXISTS ${T} (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

     -- The queued message this reading belongs to. ON DELETE CASCADE because a reading about a
     -- row that no longer exists is not evidence of anything; nothing deletes from the approvals
     -- table today (expiry is a status, not a delete), so this is a guard rather than a path.
     approval_id UUID NOT NULL REFERENCES maya_outbound_approvals(id) ON DELETE CASCADE,

     captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

     capability TEXT NOT NULL,
     composed_by TEXT NOT NULL,
     correlation_id TEXT NOT NULL,
     -- The Governor decision behind the message, when there was one. NULL is a normal state:
     -- anything Maya composes outside Explorer Growth has no Governor decision at all.
     decision_id UUID,

     -- NULL is "no score", which is NOT a low score. composeConfidence returns null when not
     -- one input was recorded, and storing a 0 there would assert a measurement nobody took.
     percent SMALLINT,
     coverage SMALLINT NOT NULL,

     inputs JSONB NOT NULL,
     caveats JSONB NOT NULL,

     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

     CONSTRAINT chk_moss_percent_is_a_percentage CHECK (
       percent IS NULL OR (percent >= 0 AND percent <= 100)
     ),
     CONSTRAINT chk_moss_coverage_is_a_percentage CHECK (coverage >= 0 AND coverage <= 100),

     -- The sweep iterates inputs and reads each element's key and normalized value. A JSONB
     -- column will accept a bare string or a number just as happily as an array, and the sweep
     -- would then silently measure nothing. Rejecting the wrong shape at the write is cheaper
     -- than discovering it in an analysis months later.
     CONSTRAINT chk_moss_inputs_is_an_array CHECK (
       jsonb_typeof(inputs) = 'array' AND jsonb_typeof(caveats) = 'array'
     ),

     CONSTRAINT chk_moss_context_is_present CHECK (
       length(btrim(capability)) > 0
       AND length(btrim(composed_by)) > 0
       AND length(btrim(correlation_id)) > 0
     )
   )`,
  // ONE READING PER MESSAGE. A replayed compose dedupes on the approvals table and must not
  // produce a second reading here either, or the same message would be counted twice in a sweep
  // and the agreement figure would be weighted by how often a job retried.
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_moss_approval_id ON ${T} (approval_id)`,
  // "What has the score been doing over time" is the question the review asks.
  `CREATE INDEX IF NOT EXISTS idx_moss_captured_at ON ${T} (captured_at)`,
  // The sweep is per capability: the Explorer score and a document-send score are not one
  // population and must never be averaged together.
  `CREATE INDEX IF NOT EXISTS idx_moss_capability_captured ON ${T} (capability, captured_at)`,
];

/** Net-new, so it reverts whole. This module owns the table; a module revert is dropping it. */
export const ROLLBACK_STATEMENTS: ReadonlyArray<string> = [
  `DROP TABLE IF EXISTS ${T}`,
];

export async function ensureMayaOutboundShadowSchema(): Promise<void> {
  for (const statement of STATEMENTS) {
    try {
      await sequelize.query(statement);
    } catch (err: unknown) {
      console.warn(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'warn',
        service: 'maya',
        event: 'maya_outbound_shadow_schema_statement_failed',
        outcome: 'failure',
        error_class: err instanceof Error ? err.constructor.name : 'UnknownError',
        context: { message: err instanceof Error ? err.message : String(err) },
      }));
    }
  }
}

/** NAMED bind plus `normalizeNameRows`, the shape proven against this driver. */
async function readNames(sql: string, names: ReadonlyArray<string>): Promise<string[]> {
  const rows = await sequelize.query(sql, {
    bind: { names: names as string[] },
    type: QueryTypes.SELECT,
  });
  return normalizeNameRows(rows);
}

/**
 * Prove the DDL actually ran.
 *
 * `ensureMayaOutboundShadowSchema` swallows every failure into a warn, so it resolves identically
 * on total success and total failure, and `CREATE TABLE IF NOT EXISTS` is a no-op against an
 * existing table. Asserting post-conditions against `information_schema` is the only way to tell
 * the two apart.
 *
 * This also checks the FORBIDDEN columns are absent. A shadow table that grew a `decided_by`
 * would still pass every required-column check while having become a second place a decision can
 * live, which is the one thing this table is not allowed to be.
 */
export async function assertMayaOutboundShadowSchema(): Promise<void> {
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
    for (const c of FORBIDDEN_COLUMNS) {
      if (cols.includes(`${T}.${c}`)) problems.push(`forbidden column ${T}.${c} is present`);
    }

    const idx = await readNames(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = ANY($names)`,
      REQUIRED_TABLES,
    );
    for (const i of REQUIRED_INDEXES) if (!idx.includes(i)) problems.push(`missing index ${i}`);

    const checks = await readNames(
      `SELECT constraint_name FROM information_schema.table_constraints
        WHERE table_schema = 'public' AND table_name = ANY($names)
          AND constraint_type = 'CHECK'`,
      REQUIRED_TABLES,
    );
    for (const c of REQUIRED_CHECKS) if (!checks.includes(c)) problems.push(`missing constraint ${c}`);
  }

  if (problems.length > 0) {
    throw new Error(`SchemaInvariantViolation: ${problems.join('; ')}`);
  }
}

export interface GuardedMayaOutboundShadowSchemaResult {
  ok: boolean;
  error_class?: string;
}

/** Boot entry point. CANNOT REJECT, the same contract its siblings have. */
export async function ensureMayaOutboundShadowSchemaGuarded(
): Promise<GuardedMayaOutboundShadowSchemaResult> {
  try {
    await ensureMayaOutboundShadowSchema();
    await assertMayaOutboundShadowSchema();
    return { ok: true };
  } catch (err: unknown) {
    const error_class = err instanceof Error ? err.constructor.name : 'UnknownError';
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'maya',
      event: 'maya_outbound_shadow_schema_unavailable',
      outcome: 'failure',
      error_class,
      context: { message: err instanceof Error ? err.message : String(err) },
    }));
    return { ok: false, error_class };
  }
}

/** Exported for the containment test, so the SQL it scans is the SQL that runs. */
export const SCHEMA_STATEMENTS: ReadonlyArray<string> = STATEMENTS;
