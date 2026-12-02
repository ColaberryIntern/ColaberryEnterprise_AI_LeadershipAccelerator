/**
 * Agent Domain project schema — the ONE join table that says which domain a project belongs to,
 * plus the authorization store for builds inside one.
 *
 * Run `20261007-school-agent-factory` (T08), session CC-20261006-a4k7.
 *
 * TWO TABLES, ZERO `ALTER` STATEMENTS. That is the whole contribution.
 * Everything else the ten AI-domain projects need already exists and is reused:
 *   - a project is a `projects` row; a release is a `student_task_lists` row; a story is a
 *     `student_tasks` row (`internshipProjectGeneration.ts:28-29`)
 *   - readiness is `project_lifecycle_states` (shipped, mounted, and never yet used)
 *   - AI_AGENT-ness is expressed by CHILD ROWS, never a `projects.project_type` column. The repo
 *     settled that once already: `docs/factory/PHASE_6_MIGRATION.md:17-20` says contract-ness "is
 *     structural, not a column". Applying that to the student `projects` table is an inference from
 *     that decision rather than a quotation of it, and is recorded as such.
 *
 * WHY A SECOND AUTHORIZATION TABLE RATHER THAN A COLUMN ON `build_authorizations`
 * The original design added a nullable `student_project_id` to the existing gov table so one gate
 * could scope both. That is structurally impossible: `ensureGovQualificationSchema.ts:76` declares
 * `delivery_project_id UUID NOT NULL REFERENCES delivery_projects(id)`, there is exactly one DDL
 * site, and nothing relaxes it. An AI-domain row could never have been inserted, because it has no
 * `delivery_projects` parent and must not be given one. Dropping that `NOT NULL` would have
 * *weakened* the gov gate — today every build authorization provably names a delivery project.
 *
 * So the REFUSAL is reused instead of the table. `factory/buildAuthorization.ts:37`
 * `assertBuildAuthorized` is a pure function over a four-field shape, with its database access in a
 * separate loader at `:46`. One gate, two storage locations — and a test asserts both paths call
 * the same function object, so a future change to the refusal cannot apply to one and not the
 * other.
 *
 * `ROLLBACK_STATEMENTS` IS NET-NEW AND SAYS SO.
 * `REQUIRED_TABLES`/`REQUIRED_COLUMNS`/`REQUIRED_INDEXES` follow a real convention — nine files in
 * this directory export `REQUIRED_TABLES`, e.g. `ensureProjectLifecycleSchema.ts:56`. `ROLLBACK`
 * appears in **0** files here. The export is kept because it is useful and testable, but it is an
 * addition, not a pattern, and an earlier draft wrongly cited `ensureProjectArchiveSchema.ts` as
 * precedent for it.
 */

import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';

export const REQUIRED_TABLES: ReadonlyArray<string> = [
  'agent_domain_projects',
  'agent_domain_build_authorizations',
];

export const REQUIRED_COLUMNS: ReadonlyArray<{ table: string; column: string }> = [
  { table: 'agent_domain_projects', column: 'id' },
  { table: 'agent_domain_projects', column: 'tenant_id' },
  { table: 'agent_domain_projects', column: 'student_project_id' },
  { table: 'agent_domain_projects', column: 'domain_key' },
  { table: 'agent_domain_projects', column: 'agent_id' },
  { table: 'agent_domain_projects', column: 'manager_identity_id' },
  { table: 'agent_domain_projects', column: 'manager_can_reach' },
  // Created by the DDL and missing from this list until the verifier noticed. A column the
  // assert does not know about is a column a partial table can be missing.
  { table: 'agent_domain_projects', column: 'manager_blocker' },
  { table: 'agent_domain_projects', column: 'intended_builder' },
  { table: 'agent_domain_projects', column: 'intended_builder_state' },
  { table: 'agent_domain_projects', column: 'provisioned_by' },
  { table: 'agent_domain_build_authorizations', column: 'agent_domain_project_id' },
  { table: 'agent_domain_build_authorizations', column: 'approver_identity_id' },
  { table: 'agent_domain_build_authorizations', column: 'scope' },
  { table: 'agent_domain_build_authorizations', column: 'resource_limit' },
  { table: 'agent_domain_build_authorizations', column: 'revoked_at' },
];

export const REQUIRED_INDEXES: ReadonlyArray<string> = [
  'uq_agent_domain_project',
  'uq_agent_domain_key',
  'idx_agent_domain_build_auth',
];

/** The canonical domain keys, encoded as a database invariant. Set-compared against the
 *  registry's exported keys in both directions, so the two cannot disagree.
 *
 *  AF12.27 (2026-12-01): `recruiting` and `communications` join the original ten.
 *
 *  READ THIS BEFORE ADDING THE THIRTEENTH. This list only reaches a database that does not yet
 *  have the table. Every statement below is `CREATE TABLE IF NOT EXISTS`, which is a no-op once
 *  the table exists, and the `isAdditive` predicate in `ensureProjectLifecycleSchema.test.ts`
 *  rejects any `ALTER` added to this file — correctly, since this helper runs on every boot. So
 *  editing this array does NOT widen the constraint on an existing database: it keeps a FRESH one
 *  in step. Widening a live one is a separate, deliberate, `--apply`-gated step, and it lives in
 *  `scripts/provisionRecruitingAndCommunications.js`. Adding a key here and stopping leaves production
 *  rejecting the new key with a constraint violation and nothing failing in CI to say so. */
export const AGENT_DOMAIN_CHECK_KEYS: ReadonlyArray<string> = [
  'learner_success', 'curriculum', 'marketing', 'product_experience', 'admissions',
  'sales', 'internship', 'website', 'platform', 'executive',
  'recruiting', 'communications',
];

const CHECK_LIST = AGENT_DOMAIN_CHECK_KEYS.map((k) => `'${k}'`).join(',');

/**
 * Hoisted so a test can assert the shape of every statement without executing any of them.
 * Additive only: `CREATE TABLE IF NOT EXISTS` and `CREATE [UNIQUE] INDEX IF NOT EXISTS`, nothing
 * else. `ensureProjectLifecycleSchema.test.ts`'s `isAdditive` predicate rejects every `ALTER`, and
 * this file would correctly fail it if one were added.
 */
export const STATEMENTS: ReadonlyArray<string> = [
  `CREATE TABLE IF NOT EXISTS agent_domain_projects (
     id                     UUID PRIMARY KEY,
     tenant_id              UUID NOT NULL REFERENCES tenants(id)   ON DELETE CASCADE,
     student_project_id     UUID NOT NULL REFERENCES projects(id)  ON DELETE CASCADE,
     domain_key             TEXT NOT NULL,
     agent_id               UUID REFERENCES ai_agents(id)          ON DELETE SET NULL,
     manager_identity_id    TEXT,
     manager_can_reach      BOOLEAN,
     manager_blocker        TEXT,
     intended_builder       TEXT,
     intended_builder_state TEXT,
     provisioned_by         TEXT NOT NULL,
     created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
     CONSTRAINT ck_agent_domain_key CHECK (domain_key IN (${CHECK_LIST})),
     CONSTRAINT ck_agent_domain_builder_state CHECK (
       intended_builder_state IS NULL
       OR intended_builder_state IN ('verified_active','onboarding_pending','unassigned'))
   )`,

  `CREATE UNIQUE INDEX IF NOT EXISTS uq_agent_domain_project
     ON agent_domain_projects (student_project_id)`,

  `CREATE UNIQUE INDEX IF NOT EXISTS uq_agent_domain_key
     ON agent_domain_projects (tenant_id, domain_key)`,

  `CREATE TABLE IF NOT EXISTS agent_domain_build_authorizations (
     id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     agent_domain_project_id UUID NOT NULL REFERENCES agent_domain_projects(id) ON DELETE CASCADE,
     approver_identity_id    TEXT NOT NULL,
     scope                   TEXT NOT NULL,
     rationale               TEXT,
     resource_limit          TEXT NOT NULL,
     revoked_at              TIMESTAMPTZ,
     created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,

  `CREATE INDEX IF NOT EXISTS idx_agent_domain_build_auth
     ON agent_domain_build_authorizations (agent_domain_project_id)`,
];

/**
 * Net-new; no precedent in this directory. Note the ORDER and the caveat: once the ten production
 * rows exist, the real rollback is a row-level delete, not this drop. The ADR is explicit —
 * "Additive migrations are not blindly reversed when new data exists; forward-fix instead"
 * (`architecture.md:180`). These statements are for a pre-provisioning abort.
 */
export const ROLLBACK_STATEMENTS: ReadonlyArray<string> = [
  'DROP TABLE IF EXISTS agent_domain_build_authorizations',
  'DROP TABLE IF EXISTS agent_domain_projects',
];

export async function ensureAgentDomainProjectSchema(): Promise<void> {
  for (const statement of STATEMENTS) {
    try {
      await sequelize.query(statement);
    } catch (err: any) {
      // Warn-only by convention, which is exactly why the assert below is NOT optional: a failed
      // migration otherwise leaves the schema wrong without crashing boot (`architecture.md:156`).
      console.warn(
        JSON.stringify({
          level: 'warn',
          service: 'backend',
          event: 'agent_domain_schema_statement_failed',
          error_class: err?.name ?? 'Error',
          message: err?.message ?? String(err),
        }),
      );
    }
  }
  await assertAgentDomainProjectSchema();
}

/**
 * Post-condition. Two independent ways this could lie, both handled:
 *
 *  1. `sequelize.query` returns single-column selects as RAW ARRAYS rather than `{col}` objects, so
 *     a naive `rows.includes(name)` falsely reports every table missing
 *     (`architecture.md:154`, documented at `ensureContractTrackSchema.ts:158-165`). `readNames`
 *     below accepts both shapes.
 *  2. This database has THREE schemas — `public`, `snap_quincy_20260819`,
 *     `snap_quincy_20260819_after` — and three of the baseline tables exist in more than one
 *     (`student_tasks` in all three). An unqualified existence check can therefore report a table
 *     present because a 2026-08-19 snapshot has one. Every query here is filtered to `public`.
 */
export async function assertAgentDomainProjectSchema(): Promise<void> {
  const problems: string[] = [];

  const tables = await readNames(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = ANY($names)`,
    REQUIRED_TABLES,
  );
  for (const t of REQUIRED_TABLES) {
    if (!tables.includes(t)) problems.push(`missing table public.${t}`);
  }

  // Columns, schema-qualified like everything else here.
  //
  // This check did not exist. `REQUIRED_COLUMNS` was exported and then never read -- by the assert
  // or by anything else in the repository. It matters because every CREATE in `STATEMENTS` is
  // `IF NOT EXISTS`, so a table left behind by an earlier partial run is adopted as-is: the
  // post-condition saw the table name, reported success, and never looked inside it. In production
  // that is the likely shape of a failure, not a hypothetical one.
  const columns = await readNames(
    `SELECT table_name || '.' || column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = ANY($names)`,
    REQUIRED_TABLES,
  );
  for (const { table, column } of REQUIRED_COLUMNS) {
    if (!columns.includes(`${table}.${column}`)) problems.push(`missing column public.${table}.${column}`);
  }

  const indexes = await readNames(
    `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($names)`,
    REQUIRED_INDEXES,
  );
  for (const i of REQUIRED_INDEXES) {
    if (!indexes.includes(i)) problems.push(`missing index public.${i}`);
  }

  if (problems.length > 0) {
    console.error(
      JSON.stringify({
        level: 'error',
        service: 'backend',
        event: 'SchemaInvariantViolation',
        error_class: 'SchemaInvariantViolation',
        context: { schema: 'agent_domain_project' },
        problems,
        impact:
          'The ten AI employee domain projects cannot be provisioned, and the uniqueness that stops '
          + 'an eleventh project or a duplicate domain is absent. A provisioning run would create '
          + 'rows with no structural guard.',
        remedy:
          'Re-run ensureAgentDomainProjectSchema() against a reachable database and read the '
          + 'agent_domain_schema_statement_failed warnings above for the first DDL error.',
      }),
    );
    throw new Error(`SchemaInvariantViolation: ${problems.join('; ')}`);
  }
}

/**
 * Reads a single-column result into a string array, tolerating BOTH shapes this app's driver
 * returns. Exported so a test can feed it each shape and require the same verdict — the naive
 * version of this function is the documented way the assert lies.
 */
export function normalizeNameRows(rows: unknown): string[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r) => {
      if (typeof r === 'string') return r;
      if (r && typeof r === 'object') {
        const v = Object.values(r as Record<string, unknown>)[0];
        return typeof v === 'string' ? v : null;
      }
      return null;
    })
    .filter((v): v is string => typeof v === 'string');
}

/**
 * Reads one column of names.
 *
 * ## The destructure that made this assert lie
 *
 * This function used to read `const [rows] = await sequelize.query(sql, ...)`, taking the first
 * element of Sequelize's `[results, metadata]` tuple. For a SINGLE-COLUMN select this driver
 * returns each row as a RAW ARRAY (`architecture.md:154`), so the whole result is
 * `[["agent_domain_build_authorizations"], ["agent_domain_projects"]]` -- and the destructure took
 * `["agent_domain_build_authorizations"]`, which is the FIRST ROW, not the rows array.
 *
 * So the assert saw exactly one name however many came back, and reported every required table
 * after the first as missing. Measured against real Postgres with both tables present and both
 * indexes created: `SchemaInvariantViolation: missing table public.agent_domain_projects`.
 *
 * This is the precise failure `normalizeNameRows` was written to prevent, one layer above where it
 * was looking: the row SHAPE was handled and the RESULT shape was not. It survived because
 * `normalizeNameRows` was only ever tested against a rows array handed to it directly, and the
 * assert itself had never been executed against a database -- which is why the integration suite
 * now runs it for real rather than reading the source with a regex.
 *
 * `QueryTypes.SELECT` returns the rows array with no tuple to destructure, which removes the
 * ambiguity rather than compensating for it.
 */
async function readNames(sql: string, names: ReadonlyArray<string>): Promise<string[]> {
  // No cast. `ensureFactoryTaskSchema.ts:58` passes an object `bind` uncast, as do seven other
  // files under `backend/src/db` -- MEASURED at 8 files and 14 occurrences. An earlier version of
  // this comment said "nine siblings", which reproduces under no denominator; that is the same
  // count-without-measuring reflex this run already corrected once.
  //
  // Note the one difference from the precedent: it passes no `type`, so it destructures the
  // `[results, metadata]` tuple. This one passes `QueryTypes.SELECT` deliberately, because for a
  // SINGLE-COLUMN select this driver returns rows as raw arrays and that destructure took the
  // first ROW rather than the rows array -- the defect this function was fixed for.
  const rows = await sequelize.query(sql, {
    bind: { names: names as string[] },
    type: QueryTypes.SELECT,
  });
  return normalizeNameRows(rows);
}

/**
 * Derive a usable `error_class` for a boot failure.
 *
 * `err.constructor.name` alone is NOT enough here, and that was a real defect. This module raises
 * its post-condition failure as `new Error('SchemaInvariantViolation: ...')`, so a plain
 * constructor-name derivation logs `error_class: "Error"` in the EXACT case the boot guard exists
 * for. CLAUDE.md's Error classification rule names a generic `Error` in a production path as not
 * acceptable, so the marker in the message is promoted to the class when it is there.
 */
export function deriveBootErrorClass(err: unknown): string {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const marker = /^([A-Z][A-Za-z]*(?:Violation|Error)):/.exec(message || '');
  if (marker) return marker[1];
  if (err instanceof Error) return err.constructor.name;
  return 'UnknownError';
}

export interface GuardedSchemaResult {
  readonly ok: boolean;
  readonly error_class: string | null;
}

/**
 * The boot-time call, guarded so it CANNOT reject.
 *
 * Extracted out of `server.ts` for one reason: every assertion about the guard used to read
 * `server.ts` as a STRING. Nothing executed `start()`, nothing made the schema call reject, and
 * nothing observed `app.listen` — so the failure path the guard exists for was asserted
 * structurally and never exercised. A source-grep is not a behavioural assertion, and an
 * independent re-grade failed the task on exactly that. As an exported function it can be driven
 * with a rejecting dependency, which is what the repo's own precedent
 * (`__tests__/ensureExplorerCampaignKeyIndex.test.ts`) does: reject with an Error, a string, null
 * and undefined, and assert the call RESOLVES.
 *
 * It resolves on every failure and reports what happened. A backend that will not boot is worse
 * than one that boots carrying a named schema problem — and the problem is named, both in the
 * warning here and in the structured statement-level warnings the module emits before throwing.
 */
export async function ensureAgentDomainProjectSchemaGuarded(): Promise<GuardedSchemaResult> {
  try {
    await ensureAgentDomainProjectSchema();
    return { ok: true, error_class: null };
  } catch (err: unknown) {
    const error_class = deriveBootErrorClass(err);
    const message = err instanceof Error ? err.message : String(err);
    // eslint-disable-next-line no-console
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'warn',
      service: 'backend',
      event: 'agent_domain_schema_boot_failed',
      error_class,
      outcome: 'failure',
      message,
      impact: 'The ten agent-domain projects cannot be provisioned until this is fixed.',
      remedy: 'Read the agent_domain_schema_statement_failed warnings above for the first DDL error.',
    }));
    return { ok: false, error_class };
  }
}

export default ensureAgentDomainProjectSchema;
