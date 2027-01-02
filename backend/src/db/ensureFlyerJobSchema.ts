import { randomUUID } from 'crypto';
import { sequelize } from '../config/database';
import { logConnect } from '../services/synapseConnect/connectLog';

/**
 * Flyer jobs (FJ1, Release 1). A paid tasker posts printed flyers; each flyer carries the QR of one Synapse Connect walk
 * source (field_lead_sources). These three tables record the job, its cards and every drop the tasker reports. Same
 * shape as ensureSynapseConnectSchema: additive raw SQL, idempotent, run at every boot right after the Synapse Connect
 * ensure (field_lead_sources must exist first), whether or not ENABLE_SYNAPSE_CONNECT is on (empty and unreachable when off).
 *
 * - flyer_jobs: one job. Only the SHA-256 of the tasker's link token is stored (token_hash), so a database read cannot
 *   rebuild the link. Pickup fields are plain text. status open -> complete (every card resolved) -> paid (admin);
 *   paid_at starts the 90 day photo retention clock (services/flyerJobs/flyerPhotoRetention.ts).
 * - flyer_job_cards: the sources in a job, unique per (job, source).
 * - flyer_drops: every report from the tasker's phone. outcome verified | rejected | skipped. A card has at most ONE
 *   counted drop (verified or skipped): uq_flyer_drops_one_counted is the database half of that rule, the job row lock
 *   in flyerJobStore.recordDrop is the other. Rejected drops are kept (with their reason) and do not count.
 *
 * Foreign keys stay inside these tables plus field_lead_sources. created_by is an admin id by value only.
 * Failure modes: a failing statement is logged and skipped; the postcondition reports missing columns or indexes as
 * SchemaInvariantViolation. Not handled: a table that already exists with a different shape (the postcondition shows it).
 * Rollback: the tables are new and are never dropped; with the flag off nothing reads or writes them.
 */
export const FLYER_JOB_STATUSES = ['open', 'complete', 'paid'] as const;
export const FLYER_DROP_OUTCOMES = ['verified', 'rejected', 'skipped'] as const;

const list = (xs: readonly string[]): string => xs.map((x) => `'${x}'`).join(', ');

export const FLYER_JOB_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS flyer_jobs (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     name VARCHAR(200) NOT NULL,
     token_hash CHAR(64) NOT NULL,
     pickup_store VARCHAR(200),
     pickup_address VARCHAR(300),
     pickup_order_ref VARCHAR(120),
     pickup_notes TEXT,
     status VARCHAR(16) NOT NULL DEFAULT 'open' CONSTRAINT flyer_jobs_status_check CHECK (status IN (${list(FLYER_JOB_STATUSES)})),
     paid_at TIMESTAMPTZ,
     created_by UUID,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_flyer_jobs_token_hash ON flyer_jobs (token_hash)`,
  // FJ2, the one-click job. request_id is minted by the form, so a double click or a retry makes one job.
  `ALTER TABLE flyer_jobs ADD COLUMN IF NOT EXISTS area VARCHAR(120)`,
  `ALTER TABLE flyer_jobs ADD COLUMN IF NOT EXISTS budget_cents INTEGER`,
  `ALTER TABLE flyer_jobs ADD COLUMN IF NOT EXISTS pickup_name VARCHAR(120)`,
  `ALTER TABLE flyer_jobs ADD COLUMN IF NOT EXISTS request_id UUID`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_flyer_jobs_request_id ON flyer_jobs (request_id)`,

  `CREATE TABLE IF NOT EXISTS flyer_job_cards (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     job_id UUID NOT NULL REFERENCES flyer_jobs(id) ON DELETE CASCADE,
     field_lead_source_id UUID NOT NULL REFERENCES field_lead_sources(id),
     position SMALLINT NOT NULL DEFAULT 0,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_flyer_job_cards_job_source ON flyer_job_cards (job_id, field_lead_source_id)`,
  // FJ4, the planned stop: where this flyer is meant to go. Both set or both null (a card without a plan).
  `ALTER TABLE flyer_job_cards ADD COLUMN IF NOT EXISTS stop_name VARCHAR(120)`,
  `ALTER TABLE flyer_job_cards ADD COLUMN IF NOT EXISTS stop_address VARCHAR(300)`,

  `CREATE TABLE IF NOT EXISTS flyer_drops (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     job_id UUID NOT NULL REFERENCES flyer_jobs(id) ON DELETE CASCADE,
     card_id UUID NOT NULL REFERENCES flyer_job_cards(id) ON DELETE CASCADE,
     field_lead_source_id UUID NOT NULL REFERENCES field_lead_sources(id),
     outcome VARCHAR(16) NOT NULL CONSTRAINT flyer_drops_outcome_check CHECK (outcome IN (${list(FLYER_DROP_OUTCOMES)})),
     lat DOUBLE PRECISION,
     lng DOUBLE PRECISION,
     accuracy_m REAL,
     place_type VARCHAR(40),
     photo_ref VARCHAR(80),
     photo_purged_at TIMESTAMPTZ,
     reject_reason VARCHAR(40),
     skip_reason VARCHAR(200),
     correlation_id VARCHAR(64),
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_flyer_drops_one_counted ON flyer_drops (card_id) WHERE outcome <> 'rejected'`,
  `CREATE INDEX IF NOT EXISTS ix_flyer_drops_job ON flyer_drops (job_id, created_at)`,
];

/** Columns every boot checks are present (the postcondition). */
export const FLYER_REQUIRED_COLUMNS: Record<string, string[]> = {
  flyer_jobs: ['id', 'name', 'token_hash', 'status', 'paid_at', 'created_by', 'area', 'budget_cents', 'pickup_name', 'request_id'],
  flyer_job_cards: ['id', 'job_id', 'field_lead_source_id', 'position', 'stop_name', 'stop_address'],
  flyer_drops: ['id', 'job_id', 'card_id', 'field_lead_source_id', 'outcome', 'lat', 'lng', 'accuracy_m', 'place_type', 'photo_ref',
    'photo_purged_at', 'reject_reason', 'skip_reason'],
};

/** Every unique index, read from the statements, so a new idempotency key is checked at boot automatically. */
export const FLYER_REQUIRED_INDEXES: readonly string[] = FLYER_JOB_SCHEMA_STATEMENTS
  .flatMap((sql) => /^CREATE UNIQUE INDEX IF NOT EXISTS (\w+)/.exec(sql)?.[1] ?? []);

export interface FlyerJobSchemaResult {
  ok: boolean;
  missing: Array<{ table: string; columns: string[] }>;
  missingIndexes: string[];
}

type Query = (sql: string, opts?: { replacements?: Record<string, unknown> }) => Promise<unknown>;

/** Create the tables (idempotent), then check the postcondition. Never throws. Injectable for tests. */
export async function ensureFlyerJobSchema(
  query: Query = (sql, opts) => sequelize.query(sql, opts),
): Promise<FlyerJobSchemaResult> {
  const correlationId = randomUUID();
  const started = Date.now();
  const fail = (level: 'warn' | 'error', event: string, context: Record<string, unknown>, errorClass: string): void =>
    logConnect({ level, event, correlationId, outcome: 'failure', errorClass, context });
  for (const sql of FLYER_JOB_SCHEMA_STATEMENTS) {
    try {
      await query(sql);
    } catch (err: unknown) {
      fail('warn', 'flyer_job_schema_stmt_skipped', { statement: sql.split('\n')[0].slice(0, 120), message: (err as Error)?.message?.split('\n')[0] }, 'SchemaStatementFailed');
    }
  }

  const missing: Array<{ table: string; columns: string[] }> = [];
  let missingIndexes: string[] = [...FLYER_REQUIRED_INDEXES];
  try {
    for (const [table, required] of Object.entries(FLYER_REQUIRED_COLUMNS)) {
      const res = (await query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = :table`,
        { replacements: { table } },
      )) as [Array<{ column_name: string }>, unknown];
      const present = new Set((res?.[0] || []).map((r) => r.column_name));
      const absent = required.filter((c) => !present.has(c));
      if (absent.length > 0) {
        missing.push({ table, columns: absent });
        fail('error', 'SchemaInvariantViolation', { table, missing_columns: absent }, 'SchemaInvariantViolation');
      }
    }
    const idx = (await query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname IN (:names)`,
      { replacements: { names: FLYER_REQUIRED_INDEXES } },
    )) as [Array<{ indexname: string }>, unknown];
    const presentIdx = new Set((idx?.[0] || []).map((r) => r.indexname));
    missingIndexes = FLYER_REQUIRED_INDEXES.filter((i) => !presentIdx.has(i));
    if (missingIndexes.length > 0) {
      fail('error', 'SchemaInvariantViolation', { missing_indexes: missingIndexes, impact: 'a card could count two drops' }, 'SchemaInvariantViolation');
    }
  } catch (err: unknown) {
    fail('warn', 'flyer_job_schema_verify_failed', { message: (err as Error)?.message }, 'SchemaVerificationFailed');
  }

  const ok = missing.length === 0 && missingIndexes.length === 0;
  logConnect({ level: 'info', event: 'flyer_job_schema_ensured', correlationId, outcome: ok ? 'success' : 'partial', durationMs: Date.now() - started });
  return { ok, missing, missingIndexes };
}
