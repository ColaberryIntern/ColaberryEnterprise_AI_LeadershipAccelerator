import { sequelize } from '../config/database';
import { seedSynapseConnect } from './synapseConnectSeeds';
import { randomUUID } from 'crypto';
import { logConnect } from '../services/synapseConnect/connectLog';

/**
 * Synapse Connect schema (SC1.1, docs/synapse-connect/R0_DESIGN_NOTE.md). Additive raw SQL, idempotent, lazy-created at
 * boot whether or not ENABLE_SYNAPSE_CONNECT is on (as lifecycleEnforcement does). No table outside Synapse Connect is
 * altered; Synapse Connect's own tables only ever gain nullable or defaulted columns (ALTER ... ADD COLUMN IF NOT EXISTS, SC8.3).
 *
 * - field_lead_sources: where Ali met someone (event, walk, meeting, or the standing printed card). `code` is the short
 *   code a source's QR carries. `brand_event_id` (nullable, no foreign key yet) links an event to the Brand Events
 *   Machine's brand_events row once that table exists (SC7.5); unique where set, so a second "go" reuses the source.
 * - connect_sessions: one anonymous visitor on the public card: their answer, the opportunities shown, the selection and
 *   calculator inputs, the saved-blueprint token and the demo-pilot hand-off reference. lead_id is set only when they
 *   give a way to reach them.
 * - connect_contacts: one person Ali captured. `capture_id` (client generated) makes a capture idempotent; a contact is
 *   unique per source and lower(email). The prepare claim columns serve the background worker (SC6.2a).
 * - connect_cards: one personalized card per contact. A send is allowed only when approved_revision = revision; the
 *   send_claim column is the atomic claim (kit ground rule 12).
 *
 * Columns that later releases need are created now: these tables have never existed in production, so carrying them
 * in the CREATE avoids an ALTER later.
 *
 * Foreign keys stay inside these four tables. lead_id, visitor_id, lead_source_id and created_by point
 * at existing tables by value only, so boot order cannot break the ensure and the existing lead deletion practice is
 * untouched (the delete path, SC7.7a, clears these rows itself).
 *
 * Failure modes: a statement that fails is logged and skipped, as in the other ensure files, and the postcondition check
 * reports missing columns or indexes as a structured SchemaInvariantViolation. Not handled: a table that exists with a
 * different shape (CREATE IF NOT EXISTS leaves it alone); the postcondition check is what surfaces that.
 * Rollback: the tables are new; turning the flag off makes them unreachable; they are never dropped in a rollback.
 */

export const FIELD_SOURCE_KINDS = ['event', 'walk', 'meeting', 'standing'] as const;
export const CAPTURE_METHODS = ['card_photo', 'voice', 'manual', 'exchange', 'exchange_photo'] as const;
export const CONTACT_STATUSES = ['captured', 'confirmed', 'preparing', 'ready', 'prepare_failed', 'sent', 'opened'] as const;
export const ANALYZERS = ['model', 'matcher'] as const;
export const SOLUTION_PACK_STATUSES = ['draft', 'live'] as const;
/** How a demo got its site text: read now, reused from a read in the last 24 h, failed, skipped (a cap), or none given. */
export const SITE_STATUSES = ['read', 'cached', 'failed', 'skipped', 'none'] as const;
/** A "Call me now" request (SP1.10); equals packCall/packCallStore.ts STATUSES (a test pins it). */
export const PACK_CALL_STATUSES = ['code_sent', 'verified', 'dialing', 'ended', 'failed', 'refused', 'expired'] as const;

const list = (xs: readonly string[]): string => xs.map((x) => `'${x}'`).join(', ');

export const SYNAPSE_CONNECT_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS field_lead_sources (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     slug VARCHAR(160) NOT NULL,
     code VARCHAR(16) NOT NULL,
     name VARCHAR(200) NOT NULL,
     kind VARCHAR(16) NOT NULL CONSTRAINT field_lead_sources_kind_check CHECK (kind IN (${list(FIELD_SOURCE_KINDS)})),
     city VARCHAR(120),
     area VARCHAR(160),
     starts_on DATE,
     ends_on DATE,
     audience VARCHAR(160),
     primary_objective VARCHAR(40),
     secondary_objective VARCHAR(40),
     follow_up_preference VARCHAR(40),
     lead_source_id UUID,
     brand_event_id UUID,
     is_default BOOLEAN NOT NULL DEFAULT false,
     is_active BOOLEAN NOT NULL DEFAULT false,
     created_by UUID,
     cost_cents INTEGER,
     solution_pack_id UUID,
     referral_profile_id UUID,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     CONSTRAINT field_lead_sources_dates_check CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on)
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_field_lead_sources_slug ON field_lead_sources (slug)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_field_lead_sources_code ON field_lead_sources (code)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_field_lead_sources_one_default ON field_lead_sources (is_default) WHERE is_default`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_field_lead_sources_one_active ON field_lead_sources (created_by) WHERE is_active AND created_by IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_field_lead_sources_brand_event ON field_lead_sources (brand_event_id) WHERE brand_event_id IS NOT NULL`,

  `CREATE TABLE IF NOT EXISTS connect_sessions (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     field_lead_source_id UUID NOT NULL REFERENCES field_lead_sources(id),
     visitor_id UUID,
     correlation_id UUID NOT NULL,
     answer_text TEXT,
     profile JSONB,
     opportunities JSONB,
     selected_key VARCHAR(120),
     inputs JSONB,
     analyzer VARCHAR(16) CONSTRAINT connect_sessions_analyzer_check CHECK (analyzer IS NULL OR analyzer IN (${list(ANALYZERS)})),
     model_calls SMALLINT NOT NULL DEFAULT 0,
     lead_id INTEGER,
     blueprint_token VARCHAR(64),
     blueprint_expires_at TIMESTAMPTZ,
     handoff_ref VARCHAR(64),
     handoff_expires_at TIMESTAMPTZ,
     signup_email VARCHAR(255),
     enrollment_id UUID,
     is_internal BOOLEAN NOT NULL DEFAULT false,
     visit_count INTEGER NOT NULL DEFAULT 1,
     last_seen_at TIMESTAMPTZ,
     is_scanner BOOLEAN NOT NULL DEFAULT false,
     client_key TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_sessions_blueprint_token ON connect_sessions (blueprint_token) WHERE blueprint_token IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_sessions_handoff_ref ON connect_sessions (handoff_ref) WHERE handoff_ref IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS ix_connect_sessions_source ON connect_sessions (field_lead_source_id, created_at)`,

  `CREATE TABLE IF NOT EXISTS connect_contacts (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     capture_id VARCHAR(64) NOT NULL,
     field_lead_source_id UUID NOT NULL REFERENCES field_lead_sources(id),
     session_id UUID REFERENCES connect_sessions(id) ON DELETE SET NULL,
     capture_method VARCHAR(24) NOT NULL CONSTRAINT connect_contacts_method_check CHECK (capture_method IN (${list(CAPTURE_METHODS)})),
     correlation_id UUID NOT NULL,
     name VARCHAR(200),
     title VARCHAR(200),
     company VARCHAR(200),
     email VARCHAR(320),
     phone VARCHAR(50),
     website VARCHAR(500),
     linkedin_url VARCHAR(500),
     industry_id VARCHAR(60),
     city VARCHAR(120),
     extraction JSONB,
     private_note TEXT,
     status VARCHAR(16) NOT NULL DEFAULT 'captured' CONSTRAINT connect_contacts_status_check CHECK (status IN (${list(CONTACT_STATUSES)})),
     lead_id INTEGER,
     lead_refused_reason VARCHAR(200),
     duplicate_of UUID,
     interests JSONB NOT NULL DEFAULT '[]'::jsonb,
     fit JSONB,
     priority_score SMALLINT CONSTRAINT connect_contacts_priority_check CHECK (priority_score IS NULL OR priority_score BETWEEN 0 AND 100),
     priority_reasons JSONB,
     photo_path TEXT,
     audio_path TEXT,
     transcript_confirmed_at TIMESTAMPTZ,
     prepare_claimed_at TIMESTAMPTZ,
     prepare_attempts SMALLINT NOT NULL DEFAULT 0,
     prepare_error VARCHAR(64),
     created_by UUID,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_contacts_capture_id ON connect_contacts (capture_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_contacts_source_email ON connect_contacts (field_lead_source_id, lower(email)) WHERE email IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS ix_connect_contacts_status ON connect_contacts (status, prepare_claimed_at)`,

  `CREATE TABLE IF NOT EXISTS connect_cards (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     contact_id UUID NOT NULL REFERENCES connect_contacts(id) ON DELETE CASCADE,
     token VARCHAR(64) NOT NULL,
     greeting TEXT,
     met_at TEXT,
     opportunities JSONB NOT NULL DEFAULT '[]'::jsonb,
     more_ways JSONB NOT NULL DEFAULT '[]'::jsonb,
     research JSONB,
     recipient JSONB,
     content_hash VARCHAR(64),
     followup_subject TEXT,
     followup_body TEXT,
     revision INTEGER NOT NULL DEFAULT 1,
     approved_revision INTEGER,
     approved_by UUID,
     approved_at TIMESTAMPTZ,
     send_claim VARCHAR(64),
     sent_at TIMESTAMPTZ,
     send_error VARCHAR(64),
     expires_at TIMESTAMPTZ NOT NULL,
     share_engagement BOOLEAN NOT NULL DEFAULT true,
     first_opened_at TIMESTAMPTZ,
     last_opened_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     CONSTRAINT connect_cards_revision_check CHECK (approved_revision IS NULL OR approved_revision <= revision)
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_cards_token ON connect_cards (token)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_cards_contact ON connect_cards (contact_id)`,

  // SC8.2: one row per tap on the card, keyed by the server-issued visit. A replayed batch adds nothing.
  `CREATE TABLE IF NOT EXISTS connect_events (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     session_id UUID NOT NULL REFERENCES connect_sessions(id) ON DELETE CASCADE,
     seq INTEGER NOT NULL,
     name VARCHAR(40) NOT NULL,
     target VARCHAR(120),
     correlation_id VARCHAR(64) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_events_session_seq ON connect_events (session_id, seq)`,

  // SC9.1 (R5_DESIGN_NOTE.md D4): the intake a card signup starts, kept OUT of enterprise_intakes so no scheduler, board
  // or Basecamp list sees it until it is promoted. One per account (enrollment_id unique). answers uses intakeFormSchema's
  // own field names; promoting_at + promote_attempts are the claim-first promotion (intakeDraft.ts).
  `CREATE TABLE IF NOT EXISTS enterprise_intake_drafts (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     enrollment_id UUID NOT NULL,
     org_id UUID,
     lead_id INTEGER,
     answers JSONB NOT NULL DEFAULT '{}'::jsonb,
     source_session_id UUID REFERENCES connect_sessions(id) ON DELETE SET NULL,
     promoted_intake_id UUID,
     promoting_at TIMESTAMPTZ,
     promote_attempts INTEGER NOT NULL DEFAULT 0,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_enterprise_intake_drafts_enrollment ON enterprise_intake_drafts (enrollment_id)`,

  // SC8.3 (add-only; connect_sessions already exists in production, so the CREATE above alone would not add them):
  // the lowercased email a card signup typed, and the enrollment that claimed the visit after signing in.
  `ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS signup_email VARCHAR(255)`,
  `ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS enrollment_id UUID`,

  // SC6.2a (add-only; connect_cards already exists in production): the whole recipient-safe card exactly as Prepare
  // built it, so what Ali approves is frozen even if the contact is edited later, and the hash planCard compares to
  // decide whether a re-run changed anything (same hash: same revision, an approval still matches).
  `ALTER TABLE connect_cards ADD COLUMN IF NOT EXISTS recipient JSONB`,
  `ALTER TABLE connect_cards ADD COLUMN IF NOT EXISTS content_hash VARCHAR(64)`,

  // Card performance (add-only, Ali 2026-12-30). is_internal: an admin signed in on the same browser opened the card,
  // so the visit is ours and stays out of every live number; it only ever turns on (connectSessionService.startOrResume).
  // visit_count + last_seen_at: a returning browser bumps the count instead of opening a second session. No fingerprint:
  // a "unique device" is a card session. NOT NULL with a default is a metadata-only add in Postgres 11+.
  `ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS is_internal BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS visit_count INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS ix_connect_sessions_created ON connect_sessions (created_at)`,
  // What a source cost (cards printed, an event fee), in cents, set by Ali on the card performance page. NULL means not
  // entered yet, which the page shows as "Add cost", never as zero.
  `ALTER TABLE field_lead_sources ADD COLUMN IF NOT EXISTS cost_cents INTEGER`,
  // Scanner visits (add-only, Ali 2026-12-30, connectScanner.ts). is_scanner: an email link scanner or bot opened the
  // card, so the visit stays out of every live number like is_internal. client_key: an HMAC of the client IP keyed
  // with the server secret, never the IP; the index serves the burst lookup (same key, last few seconds).
  `ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS is_scanner BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS client_key TEXT`,
  `CREATE INDEX IF NOT EXISTS ix_connect_sessions_client_key_created ON connect_sessions (client_key, created_at) WHERE client_key IS NOT NULL`,

  // Solution Packs (SP1.1, Ali 2026-12-30): one industry's AI front-desk blueprint. The try-it page, the demo, the
  // codes and the flyer are all generated from this one row. `content` holds the rest of the record (names, job,
  // form, personas, prompt, intake groups, FAQs, summary, never-say/ask, flyer, acceptance), validated whole by
  // services/solutionPacks/packSchema.ts before any write and again on every read. Only 'live' packs are public.
  `CREATE TABLE IF NOT EXISTS solution_packs (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     slug VARCHAR(80) NOT NULL,
     industry VARCHAR(80) NOT NULL,
     status VARCHAR(8) NOT NULL DEFAULT 'draft' CONSTRAINT solution_packs_status_check CHECK (status IN (${list(SOLUTION_PACK_STATUSES)})),
     content JSONB NOT NULL DEFAULT '{}'::jsonb,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_solution_packs_slug ON solution_packs (slug)`,
  // SP1.2: one try-it demo's settings and the visitor's website text, kept for THAT demo session only and purged after
  // 30 days (lazily on each new demo, and by the admin "purge now" button; no cron). site_key is the normalized site
  // origin, so a site read in the last 24 hours is reused instead of read again (one visitor cannot make us re-read).
  `CREATE TABLE IF NOT EXISTS solution_pack_demos (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     session_id UUID NOT NULL REFERENCES connect_sessions(id) ON DELETE CASCADE,
     pack_slug VARCHAR(80) NOT NULL,
     settings JSONB NOT NULL DEFAULT '{}'::jsonb,
     site_key VARCHAR(255),
     site_text TEXT,
     site_status VARCHAR(16) NOT NULL DEFAULT 'none' CONSTRAINT solution_pack_demos_site_status_check CHECK (site_status IN (${list(SITE_STATUSES)})),
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_solution_pack_demos_session ON solution_pack_demos (session_id)`,
  `CREATE INDEX IF NOT EXISTS ix_solution_pack_demos_site ON solution_pack_demos (site_key, created_at)`,
  `CREATE INDEX IF NOT EXISTS ix_solution_pack_demos_created ON solution_pack_demos (created_at)`,
  // SP1.10: one "Call me now" request on a pack demo, from the texted code to the dial. phone_restricted holds the
  // number only until the dial attempt (cleared after it, on failure and on expiry); every count uses phone_hash (the
  // voice gateway's keyed hash). ref_no is the opaque reference the voice gateway resolves (never the number).
  `CREATE TABLE IF NOT EXISTS solution_pack_calls (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     ref_no BIGSERIAL,
     session_id UUID NOT NULL REFERENCES connect_sessions(id) ON DELETE CASCADE,
     pack_slug VARCHAR(80) NOT NULL,
     phone_hash VARCHAR(64) NOT NULL,
     phone_restricted VARCHAR(16),
     ip_hash VARCHAR(64),
     status VARCHAR(16) NOT NULL DEFAULT 'code_sent' CONSTRAINT solution_pack_calls_status_check CHECK (status IN (${list(PACK_CALL_STATUSES)})),
     consent_at TIMESTAMPTZ NOT NULL,
     verified_at TIMESTAMPTZ,
     verify_attempts INTEGER NOT NULL DEFAULT 0,
     call_id UUID,
     dialed_at TIMESTAMPTZ,
     error_class VARCHAR(100),
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_solution_pack_calls_ref ON solution_pack_calls (ref_no)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_solution_pack_calls_call ON solution_pack_calls (call_id) WHERE call_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS ix_solution_pack_calls_session ON solution_pack_calls (session_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS ix_solution_pack_calls_phone ON solution_pack_calls (phone_hash, created_at)`,
  `CREATE INDEX IF NOT EXISTS ix_solution_pack_calls_created ON solution_pack_calls (created_at)`,
  // SP1.3 (add-only): a code that lands on a pack's try-it page instead of the card. By value, no foreign key, like
  // brand_event_id: boot order cannot break the ensure, and a pack is never deleted (it goes back to draft).
  `ALTER TABLE field_lead_sources ADD COLUMN IF NOT EXISTS solution_pack_id UUID`,
  // SP2.2 (add-only): a referral partner's own code for one pack (kind 'standing', slug partner-<pack>-<profile8>). The
  // alumni_referral_profiles.id by value, no foreign key, like solution_pack_id. Null on every other source.
  `ALTER TABLE field_lead_sources ADD COLUMN IF NOT EXISTS referral_profile_id UUID`,
  `CREATE INDEX IF NOT EXISTS ix_field_lead_sources_referral_profile ON field_lead_sources (referral_profile_id) WHERE referral_profile_id IS NOT NULL`,
];

/** Columns every boot checks are present (the postcondition). */
export const REQUIRED_COLUMNS: Record<string, string[]> = {
  field_lead_sources: ['id', 'slug', 'code', 'kind', 'brand_event_id', 'is_default', 'is_active', 'created_by', 'cost_cents', 'solution_pack_id', 'referral_profile_id'],
  solution_packs: ['id', 'slug', 'industry', 'status', 'content'],
  solution_pack_demos: ['id', 'session_id', 'pack_slug', 'settings', 'site_key', 'site_text', 'site_status', 'created_at'],
  solution_pack_calls: ['id', 'ref_no', 'session_id', 'pack_slug', 'phone_hash', 'phone_restricted', 'status', 'consent_at', 'verified_at', 'verify_attempts', 'call_id', 'created_at'],
  connect_sessions: ['id', 'field_lead_source_id', 'correlation_id', 'lead_id', 'blueprint_token', 'handoff_ref', 'signup_email', 'enrollment_id',
    'is_internal', 'visit_count', 'last_seen_at', 'is_scanner', 'client_key'],
  connect_contacts: ['id', 'capture_id', 'field_lead_source_id', 'email', 'status', 'lead_id', 'prepare_claimed_at'],
  connect_cards: ['id', 'contact_id', 'token', 'revision', 'approved_revision', 'send_claim', 'expires_at', 'share_engagement', 'recipient', 'content_hash'],
  connect_events: ['id', 'session_id', 'seq', 'name', 'target', 'correlation_id', 'created_at'],
  enterprise_intake_drafts: ['id', 'enrollment_id', 'org_id', 'lead_id', 'answers', 'source_session_id', 'promoted_intake_id', 'promoting_at', 'promote_attempts'],
};

/** Every unique index, read from the statements, so a new idempotency key is checked at boot automatically. */
export const REQUIRED_INDEXES: readonly string[] = SYNAPSE_CONNECT_SCHEMA_STATEMENTS
  .flatMap((sql) => /^CREATE UNIQUE INDEX IF NOT EXISTS (\w+)/.exec(sql)?.[1] ?? []);

export interface SynapseConnectSchemaResult {
  ok: boolean;
  missing: Array<{ table: string; columns: string[] }>;
  missingIndexes: string[];
  /** Seeds still absent after seeding (SC1.1a, db/synapseConnectSeeds.ts); empty when seeded. */
  missingSeeds: string[];
}

type Query = (sql: string, opts?: { replacements?: Record<string, unknown> }) => Promise<unknown>;


/** Create the tables (idempotent), seed them (idempotent), then check the postcondition. Injectable for tests. */
export async function ensureSynapseConnectSchema(
  query: Query = (sql, opts) => sequelize.query(sql, opts),
  seed: (q: Query, correlationId: string) => Promise<string[]> = seedSynapseConnect,
): Promise<SynapseConnectSchemaResult> {
  const correlationId = randomUUID();
  const started = Date.now();
  const log = (level: 'warn' | 'error', event: string, context: Record<string, unknown>, errorClass: string): void =>
    logConnect({ level, event, correlationId, outcome: 'failure', errorClass, context });
  for (const sql of SYNAPSE_CONNECT_SCHEMA_STATEMENTS) {
    try {
      await query(sql);
    } catch (err: unknown) {
      log('warn', 'synapse_connect_schema_stmt_skipped', { statement: sql.split('\n')[0].slice(0, 120), message: (err as Error)?.message?.split('\n')[0] }, 'SchemaStatementFailed');
    }
  }

  let missingSeeds: string[] = [];
  try {
    missingSeeds = await seed(query, correlationId);
  } catch (err: unknown) {
    missingSeeds = ['seed_run'];
    log('error', 'synapse_connect_seed_run_failed', { message: (err as Error)?.message }, 'SeedRunFailed');
  }

  const missing: Array<{ table: string; columns: string[] }> = [];
  let missingIndexes: string[] = [];
  try {
    for (const [table, required] of Object.entries(REQUIRED_COLUMNS)) {
      const res = (await query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = :table`,
        { replacements: { table } },
      )) as [Array<{ column_name: string }>, unknown];
      const present = new Set((res?.[0] || []).map((r) => r.column_name));
      const absent = required.filter((c) => !present.has(c));
      if (absent.length > 0) {
        missing.push({ table, columns: absent });
        log('error', 'SchemaInvariantViolation', { table, missing_columns: absent }, 'SchemaInvariantViolation');
      }
    }
    const idx = (await query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname IN (:names)`,
      { replacements: { names: REQUIRED_INDEXES } },
    )) as [Array<{ indexname: string }>, unknown];
    const presentIdx = new Set((idx?.[0] || []).map((r) => r.indexname));
    missingIndexes = REQUIRED_INDEXES.filter((i) => !presentIdx.has(i));
    if (missingIndexes.length > 0) {
      log('error', 'SchemaInvariantViolation', { missing_indexes: missingIndexes, impact: 'a capture, send or source could be written twice' }, 'SchemaInvariantViolation');
    }
  } catch (err: unknown) {
    log('warn', 'synapse_connect_schema_verify_failed', { message: (err as Error)?.message }, 'SchemaVerificationFailed');
  }

  const ok = missing.length === 0 && missingIndexes.length === 0 && missingSeeds.length === 0;
  logConnect({ level: 'info', event: 'synapse_connect_schema_ensured', correlationId, outcome: ok ? 'success' : 'partial', durationMs: Date.now() - started });
  return { ok, missing, missingIndexes, missingSeeds };
}
