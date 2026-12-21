import { sequelize } from '../config/database';

/**
 * Brand Content Engine schema, Release 1 (BE1.1). Additive raw SQL, idempotent, lazy-created at boot.
 * One exception, put to Ali before Release 4 merges: brand_ai_usage_kind_check is widened to the kinds in
 * BRAND_AI_USAGE_KINDS by a guarded DO block (below). Any other change to an existing table is an escalation.
 *
 * - brand_content_programs: the content program for one brand (voice, pillars, the 14-slot grid,
 *   approver, CTAs, autonomy level, link placement, digest time, daily AI cap). One row per brand.
 * - brand_content_program_edits: append-only history of program edits (who, when, before and after).
 * - content_plan_slots: one row per planned slot. UNIQUE (brand_id, local_date, slot_key) is the
 *   idempotency key that lets the planner run twice and produce the same plan (NF-1).
 * - brand_ai_usage: drafting and transcription spend per brand per day, for the daily cap (NF-6).
 * - media_transcripts (BE5.2): one transcript per media asset with timed segments, provider and status.
 * - clip_suggestions (BE5.3): 30 to 90 second windows of a source video, their review status, the derived asset
 *   an accepted clip becomes, its clip spec and, when the cutter is on, the cut's progress.
 * - video_briefs (BE6.1): one producer brief per planned video slot. UNIQUE (brand_id, local_date, slot_key) lets the
 *   brief job run twice. A CHECK keeps an avatar brief from being released unless the approved script is the current one.
 *   BE6.2 adds the producer's finished master (master_asset_id, delivered_by, delivered_at) to its CREATE: the table has
 *   never existed in production, so no ALTER is needed. BE6.3 adds the YouTube package (package JSONB) the same way, and
   BE6.4 the YouTube record (youtube_url, youtube_video_id, who and when, status 'published'), unique per brand and video.
 * - brand_youtube_channels (BE6.4): the brand's own YouTube channel, one per brand. A pasted YouTube URL is accepted
   only when the video is on this channel. A table of its own for the same reason as the producers.
 * - content_performance_snapshots (BE7.3): LinkedIn and YouTube's own numbers per post or video, with where each came from.
 * - brand_content_scorecards (BE7.3): the Monday scorecards that were sent, one per brand per week, with their numbers.
 * - brand_content_producers (BE6.2): who produces a brand's videos, one row per (brand, admin). A table of its own, not a
 *   column on brand_content_programs, because that table is live and the Build Contract forbids altering it.
 *
 * Why not weekly_live_content_pieces: that table is in use for the four weekly Shorts and is keyed
 * (session_id, piece_key), which cannot hold a per-brand, per-day plan (REPO_FACTS.md).
 *
 * Failure modes: a statement that fails is logged and skipped, as in the other ensure files, and the
 * postcondition check below reports missing columns as a structured SchemaInvariantViolation.
 * Not handled: a table that exists with a different shape (CREATE IF NOT EXISTS leaves it alone);
 * the postcondition check is what surfaces that.
 */

export const SLOT_STATES = [
  'open', 'planned', 'drafted', 'needs_media', 'ready_for_review',
  'approved', 'scheduled', 'published', 'skipped', 'missed',
] as const;

const stateList = SLOT_STATES.map((s) => `'${s}'`).join(',');

/**
 * What brand_ai_usage.kind may hold. aiUsage.ts derives UsageKind from this list, so the code and the table cannot
 * drift apart: 'talent_review' (BE7.6) was added to the code first and the table refused it (attempt-4 grade).
 */
export const BRAND_AI_USAGE_KINDS = ['draft', 'transcribe', 'talent_review'] as const;
const usageKindList = BRAND_AI_USAGE_KINDS.map((k) => `'${k}'`).join(', ');
// True when the current CHECK already names every kind. Kinds only ever grow, so a CHECK naming them all needs no change.
const usageKindsPresent = BRAND_AI_USAGE_KINDS.map((k) => `pg_get_constraintdef(oid) LIKE '%''${k}''%'`).join(' AND ');

export const BRAND_CONTENT_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS brand_content_programs (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     tenant_id UUID NOT NULL,
     brand_id UUID NOT NULL REFERENCES brands(id),
     voice JSONB NOT NULL DEFAULT '{}'::jsonb,
     pillars JSONB NOT NULL DEFAULT '[]'::jsonb,
     slot_grid JSONB NOT NULL DEFAULT '{}'::jsonb,
     series JSONB NOT NULL DEFAULT '[]'::jsonb,
     ctas JSONB NOT NULL DEFAULT '{}'::jsonb,
     approver_admin_id UUID,
     channel_account_id UUID,
     landing_page_id UUID,
     link_placement VARCHAR(32) NOT NULL DEFAULT 'end_of_post',
     autonomy_level SMALLINT NOT NULL DEFAULT 2 CHECK (autonomy_level IN (1, 2)),
     digest_time_local VARCHAR(5) NOT NULL DEFAULT '18:00',
     daily_ai_cap_usd NUMERIC(8,2) NOT NULL DEFAULT 5,
     clip_cutter_enabled BOOLEAN NOT NULL DEFAULT false,
     enabled BOOLEAN NOT NULL DEFAULT false,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_brand_content_programs_brand ON brand_content_programs (brand_id)`,
  `CREATE TABLE IF NOT EXISTS brand_content_program_edits (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     program_id UUID NOT NULL REFERENCES brand_content_programs(id),
     actor_admin_id UUID,
     diff JSONB NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_brand_content_program_edits_program ON brand_content_program_edits (program_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS content_plan_slots (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     tenant_id UUID NOT NULL,
     brand_id UUID NOT NULL REFERENCES brands(id),
     local_date DATE NOT NULL,
     slot_key VARCHAR(8) NOT NULL,
     scheduled_for TIMESTAMPTZ NOT NULL,
     pillar VARCHAR(32) NOT NULL,
     format VARCHAR(32) NOT NULL,
     fallback_format VARCHAR(32),
     cta_audience VARCHAR(16),
     idea_item_id UUID REFERENCES content_items(id),
     content_item_id UUID REFERENCES content_items(id),
     state VARCHAR(24) NOT NULL DEFAULT 'open' CHECK (state IN (${stateList})),
     reason TEXT,
     mix_report JSONB,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_content_plan_slots_brand_date_slot ON content_plan_slots (brand_id, local_date, slot_key)`,
  `CREATE INDEX IF NOT EXISTS idx_content_plan_slots_due ON content_plan_slots (state, scheduled_for)`,
  `CREATE TABLE IF NOT EXISTS brand_ai_usage (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     brand_id UUID NOT NULL REFERENCES brands(id),
     usage_date DATE NOT NULL,
     kind VARCHAR(16) NOT NULL CONSTRAINT brand_ai_usage_kind_check CHECK (kind IN (${usageKindList})),
     cost_usd NUMERIC(10,4) NOT NULL DEFAULT 0,
     calls INTEGER NOT NULL DEFAULT 0,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_brand_ai_usage_brand_date_kind ON brand_ai_usage (brand_id, usage_date, kind)`,
  // A table made before a kind was added keeps its old CHECK (CREATE IF NOT EXISTS leaves it alone), so the CHECK is
  // replaced with the current list. One DO block: the drop and the add are one statement, so the table is never left
  // without the check, and a re-run ends in the same state. Production's constraint is named brand_ai_usage_kind_check
  // (read 2026-12-18), the name Postgres gives an inline CHECK on kind and the name the CREATE above now gives it.
  // BE7.4: it runs only when a kind is missing, so an up-to-date table is not locked and re-checked at every boot.
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'brand_ai_usage'::regclass AND conname = 'brand_ai_usage_kind_check' AND ${usageKindsPresent}) THEN
       ALTER TABLE brand_ai_usage DROP CONSTRAINT IF EXISTS brand_ai_usage_kind_check;
       ALTER TABLE brand_ai_usage ADD CONSTRAINT brand_ai_usage_kind_check CHECK (kind IN (${usageKindList}));
     END IF;
   END $$`,
  // BE4.1 (BCE-21): one-click email decisions. Only the sha256 of a token is stored; the token itself is in the email.
  // Bound to one slot, one post revision and one action, for one approver, until expires_at; used_at makes it single-use.
  `CREATE TABLE IF NOT EXISTS brand_content_action_tokens (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     brand_id UUID NOT NULL REFERENCES brands(id),
     slot_id UUID NOT NULL REFERENCES content_plan_slots(id) ON DELETE CASCADE,
     content_item_id UUID NOT NULL,
     revision INTEGER NOT NULL,
     action VARCHAR(16) NOT NULL CHECK (action IN ('approve', 'skip', 'edit')),
     token_hash CHAR(64) NOT NULL,
     actor_admin_id UUID,
     actor_email VARCHAR(255),
     expires_at TIMESTAMPTZ NOT NULL,
     used_at TIMESTAMPTZ,
     outcome VARCHAR(32),
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_brand_content_action_tokens_hash ON brand_content_action_tokens (token_hash)`,
  // BE4.2 (BCE-20, NF-1): one row per evening email, written only after the mail was handed over. The unique key is
  // the job's idempotency key; the email_send_ledger independently refuses a second send of the same day's mail.
  `CREATE TABLE IF NOT EXISTS content_approval_digests (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     brand_id UUID NOT NULL REFERENCES brands(id),
     digest_date DATE NOT NULL,
     sent_at TIMESTAMPTZ NOT NULL,
     message_ref VARCHAR(255),
     item_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_content_approval_digests_brand_date ON content_approval_digests (brand_id, digest_date)`,
  // BE5.2 (BCE-11): one transcript per media asset, reused by clips and drafts. Zoom VTT for Monday sessions, whisper-1 for
  // uploads (M0 Q5). queued and running rows are worked by the BrandTranscripts cron; failed rows are retried by hand.
  `CREATE TABLE IF NOT EXISTS media_transcripts (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     brand_id UUID NOT NULL REFERENCES brands(id),
     media_asset_id UUID NOT NULL REFERENCES media_assets(id),
     provider VARCHAR(16) NOT NULL CHECK (provider IN ('zoom_vtt', 'whisper', 'none')),
     status VARCHAR(16) NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed', 'needs_setup', 'unavailable', 'paused_cap')),
     segments JSONB NOT NULL DEFAULT '[]'::jsonb,
     text TEXT NOT NULL DEFAULT '',
     duration_s NUMERIC(10,2),
     error_class VARCHAR(64),
     attempts SMALLINT NOT NULL DEFAULT 0,
     started_at TIMESTAMPTZ,
     recording_started_at TIMESTAMPTZ, -- BE5.3: Zoom recording wall-clock start, maps marked moments to offsets
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_media_transcripts_asset ON media_transcripts (media_asset_id)`,
  `CREATE INDEX IF NOT EXISTS idx_media_transcripts_status ON media_transcripts (status, updated_at)`,
  // BE5.3 (BCE-12, BCE-13): clip suggestions. UNIQUE (source_asset_id, start_ms, end_ms) makes a second suggest run a no-op.
  // produce_status is NULL until accepted; spec_only with the cutter off (M0 Q6), queued -> cutting -> cut | failed with it on.
  `CREATE TABLE IF NOT EXISTS clip_suggestions (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     brand_id UUID NOT NULL REFERENCES brands(id),
     source_asset_id UUID NOT NULL REFERENCES media_assets(id),
     start_ms INTEGER NOT NULL CHECK (start_ms >= 0),
     end_ms INTEGER NOT NULL,
     hook TEXT NOT NULL,
     problem TEXT NOT NULL,
     confidence VARCHAR(8) NOT NULL CHECK (confidence IN ('normal', 'lower')),
     status VARCHAR(12) NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested', 'accepted', 'dismissed')),
     derived_asset_id UUID REFERENCES media_assets(id),
     spec JSONB,
     produce_status VARCHAR(12) CHECK (produce_status IN ('spec_only', 'queued', 'cutting', 'cut', 'failed')),
     produce_error VARCHAR(64),
     produce_attempts SMALLINT NOT NULL DEFAULT 0,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     CHECK (end_ms - start_ms BETWEEN 30000 AND 90000)
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_clip_suggestions_source_range ON clip_suggestions (source_asset_id, start_ms, end_ms)`,
  `CREATE INDEX IF NOT EXISTS idx_clip_suggestions_produce ON clip_suggestions (produce_status, updated_at) WHERE produce_status IN ('queued', 'cutting')`,
  // BE6.1 (BCE-39, BCE-41): producer briefs. An avatar brief stays 'waiting_on_ali' until Ali approves this exact script;
  // editing the script clears the approval. The CHECK is the last guard: a released avatar brief must carry the hash of
  // the script Ali approved, equal to the script it holds now. NULL-safe on purpose: a CHECK whose result is NULL passes,
  // so without IS NOT NULL a released avatar brief with no approval at all would get through (caught by the Postgres tier).
  `CREATE TABLE IF NOT EXISTS video_briefs (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     tenant_id UUID NOT NULL,
     brand_id UUID NOT NULL REFERENCES brands(id),
     slot_id UUID REFERENCES content_plan_slots(id) ON DELETE SET NULL,
     local_date DATE NOT NULL,
     slot_key VARCHAR(8) NOT NULL,
     series_key VARCHAR(48) NOT NULL,
     series_name VARCHAR(120) NOT NULL,
     host VARCHAR(8) NOT NULL CHECK (host IN ('real', 'avatar')),
     format VARCHAR(12) NOT NULL CHECK (format IN ('short', 'long_form')),
     script_kind VARCHAR(8) NOT NULL CHECK (script_kind IN ('script', 'outline')),
     script TEXT NOT NULL,
     script_hash CHAR(64) NOT NULL,
     hook TEXT NOT NULL,
     on_screen_text JSONB NOT NULL DEFAULT '[]'::jsonb,
     length_s_min INTEGER NOT NULL,
     length_s_max INTEGER NOT NULL,
     aspect_ratio VARCHAR(8) NOT NULL,
     next_step TEXT NOT NULL,
     source_links JSONB NOT NULL DEFAULT '[]'::jsonb,
     due_date DATE NOT NULL,
     disclosure_line TEXT,
     blocked_topics JSONB NOT NULL DEFAULT '[]'::jsonb,
     status VARCHAR(16) NOT NULL CHECK (status IN ('waiting_on_ali', 'ready', 'delivered', 'published', 'cancelled')),
     script_approved_hash CHAR(64),
     script_approved_by UUID,
     script_approved_at TIMESTAMPTZ,
     master_asset_id UUID REFERENCES media_assets(id) ON DELETE SET NULL,
     delivered_by UUID,
     delivered_at TIMESTAMPTZ,
     package JSONB,
     youtube_url TEXT,
     youtube_video_id VARCHAR(16),
     youtube_published_by UUID,
     youtube_published_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     CONSTRAINT ck_video_briefs_avatar_release CHECK (host <> 'avatar' OR status IN ('waiting_on_ali', 'cancelled') OR (script_approved_hash IS NOT NULL AND script_approved_hash = script_hash)),
     CONSTRAINT ck_video_briefs_published CHECK (status <> 'published' OR (youtube_video_id IS NOT NULL AND youtube_url IS NOT NULL))
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_video_briefs_brand_date_slot ON video_briefs (brand_id, local_date, slot_key)`,
  `CREATE INDEX IF NOT EXISTS idx_video_briefs_status ON video_briefs (brand_id, status, due_date)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_video_briefs_brand_youtube ON video_briefs (brand_id, youtube_video_id) WHERE youtube_video_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS brand_content_producers (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     brand_id UUID NOT NULL REFERENCES brands(id),
     admin_id UUID NOT NULL,
     added_by UUID,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_brand_content_producers_brand_admin ON brand_content_producers (brand_id, admin_id)`,
  `CREATE TABLE IF NOT EXISTS brand_youtube_channels (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     brand_id UUID NOT NULL REFERENCES brands(id),
     handle VARCHAR(100) NOT NULL,
     channel_url TEXT NOT NULL,
     set_by UUID,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_brand_youtube_channels_brand ON brand_youtube_channels (brand_id)`,
  // BE7.3 (BCE-30): the network's own numbers for one post or one video. A missing number is NULL, never 0. period_days 0 is
  // a total to date; otherwise the numbers cover that many days ending captured_on. The unique key lets an import run twice.
  `CREATE TABLE IF NOT EXISTS content_performance_snapshots (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     brand_id UUID NOT NULL REFERENCES brands(id),
     content_item_id UUID REFERENCES content_items(id) ON DELETE CASCADE,
     video_brief_id UUID REFERENCES video_briefs(id) ON DELETE CASCADE,
     provider VARCHAR(16) NOT NULL CHECK (provider IN ('linkedin', 'youtube')),
     source VARCHAR(8) NOT NULL CHECK (source IN ('api', 'import', 'manual')),
     captured_on DATE NOT NULL,
     period_days INTEGER NOT NULL DEFAULT 0 CHECK (period_days >= 0),
     impressions BIGINT CHECK (impressions >= 0),
     engagements BIGINT CHECK (engagements >= 0),
     reactions BIGINT CHECK (reactions >= 0),
     comments BIGINT CHECK (comments >= 0),
     shares BIGINT CHECK (shares >= 0),
     clicks BIGINT CHECK (clicks >= 0),
     views BIGINT CHECK (views >= 0),
     watch_minutes BIGINT CHECK (watch_minutes >= 0),
     subscribers_gained BIGINT CHECK (subscribers_gained >= 0),
     external_ref VARCHAR(80),
     entered_by UUID,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     CONSTRAINT ck_content_performance_snapshots_subject CHECK ((content_item_id IS NULL) <> (video_brief_id IS NULL))
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_content_performance_snapshots_key ON content_performance_snapshots ((COALESCE(content_item_id, video_brief_id)), provider, source, captured_on, period_days)`,
  `CREATE INDEX IF NOT EXISTS idx_content_performance_snapshots_brand ON content_performance_snapshots (brand_id, captured_on)`,
  // BE7.3 (BCE-31): one row per Monday scorecard, written after the mail was handed over. numbers keeps every figure with the
  // ids of the rows it was counted from.
  `CREATE TABLE IF NOT EXISTS brand_content_scorecards (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     brand_id UUID NOT NULL REFERENCES brands(id),
     week_start DATE NOT NULL,
     sent_at TIMESTAMPTZ NOT NULL,
     message_ref VARCHAR(255),
     numbers JSONB NOT NULL DEFAULT '{}'::jsonb,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_brand_content_scorecards_brand_week ON brand_content_scorecards (brand_id, week_start)`,
];

const REQUIRED_COLUMNS: Record<string, string[]> = {
  brand_content_programs: ['id', 'brand_id', 'slot_grid', 'autonomy_level', 'daily_ai_cap_usd', 'enabled'],
  brand_content_program_edits: ['id', 'program_id', 'diff', 'created_at'],
  content_plan_slots: ['id', 'brand_id', 'local_date', 'slot_key', 'scheduled_for', 'state'],
  brand_ai_usage: ['id', 'brand_id', 'usage_date', 'kind', 'cost_usd'],
  brand_content_action_tokens: ['id', 'slot_id', 'revision', 'action', 'token_hash', 'expires_at', 'used_at'],
  content_approval_digests: ['id', 'brand_id', 'digest_date', 'sent_at', 'item_ids'],
  media_transcripts: ['id', 'brand_id', 'media_asset_id', 'provider', 'status', 'segments', 'attempts', 'recording_started_at'],
  clip_suggestions: ['id', 'brand_id', 'source_asset_id', 'start_ms', 'end_ms', 'status', 'derived_asset_id', 'spec', 'produce_status'],
  video_briefs: ['id', 'brand_id', 'slot_id', 'local_date', 'slot_key', 'host', 'script', 'script_hash', 'status', 'script_approved_hash', 'due_date', 'master_asset_id', 'delivered_at', 'package', 'youtube_url', 'youtube_video_id', 'youtube_published_at'],
  brand_content_producers: ['id', 'brand_id', 'admin_id', 'created_at'],
  brand_youtube_channels: ['id', 'brand_id', 'handle', 'channel_url'],
  content_performance_snapshots: ['id', 'brand_id', 'content_item_id', 'video_brief_id', 'provider', 'source', 'captured_on', 'period_days', 'impressions', 'engagements', 'views', 'external_ref'],
  brand_content_scorecards: ['id', 'brand_id', 'week_start', 'sent_at', 'numbers'],
};

/**
 * Every unique index above, read from the statements themselves. Each one is an idempotency key, so a new one is checked at
 * boot without anyone remembering to list it here.
 */
export const REQUIRED_INDEXES: readonly string[] = BRAND_CONTENT_SCHEMA_STATEMENTS
  .flatMap((sql) => /^CREATE UNIQUE INDEX IF NOT EXISTS (\w+)/.exec(sql)?.[1] ?? []);

export interface BrandContentSchemaResult {
  ok: boolean;
  missing: Array<{ table: string; columns: string[] }>;
  missingIndexes: string[];
}

type Query = (sql: string, opts?: { replacements?: Record<string, unknown> }) => Promise<unknown>;

const violation = (context: Record<string, unknown>) => console.error(JSON.stringify({
  timestamp: new Date().toISOString(),
  level: 'error', service: 'backend', event: 'SchemaInvariantViolation',
  outcome: 'failure', error_class: 'SchemaInvariantViolation', context,
}));

/** Create the tables (idempotent), then check the postcondition. `query` is injectable for tests. */
export async function ensureBrandContentSchema(
  query: Query = (sql, opts) => sequelize.query(sql, opts),
): Promise<BrandContentSchemaResult> {
  for (const sql of BRAND_CONTENT_SCHEMA_STATEMENTS) {
    try {
      await query(sql);
    } catch (err: unknown) {
      console.warn('[DB] brand content schema stmt skipped:', (err as Error)?.message?.split('\n')[0]);
    }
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
        violation({ table, missing_columns: absent });
      }
    }
    // Look the indexes up by name, never by a hand-kept table list: a table list missed the two
    // Release 2 tables and reported their indexes absent on every boot (caught by the Postgres tier).
    const idx = (await query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname IN (:names)`,
      { replacements: { names: REQUIRED_INDEXES } },
    )) as [Array<{ indexname: string }>, unknown];
    const presentIdx = new Set((idx?.[0] || []).map((r) => r.indexname));
    missingIndexes = REQUIRED_INDEXES.filter((i) => !presentIdx.has(i));
    if (missingIndexes.length > 0) {
      violation({ missing_indexes: missingIndexes, impact: 'the planner could write the same slot twice' });
    }
  } catch (err: unknown) {
    console.warn('[DB] brand content schema verification failed:', (err as Error)?.message);
  }

  console.log('[DB] Brand content schema ensured');
  return { ok: missing.length === 0 && missingIndexes.length === 0, missing, missingIndexes };
}
