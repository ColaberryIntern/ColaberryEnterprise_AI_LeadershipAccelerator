import { sequelize } from '../config/database';

/**
 * Weekly Live Studio data model (Basecamp WL2.1, Ali 2026-11-24): the topic picker, its research,
 * the content plan and the live moments. Created at startup like every other ensure*Schema (prod
 * never alter-syncs). Every statement is CREATE ... IF NOT EXISTS, so a second startup creates
 * nothing; there is no DROP, RENAME or type change anywhere in this file.
 *
 *  - weekly_live_plans: one planning run for an air date (inputs, the batch it lands in, the pick).
 *  - weekly_live_signals: dated, fetched news items a plan found, tagged with the 10 viral factors.
 *  - weekly_live_demand: best recent YouTube video per curriculum week vs its channel median.
 *  - weekly_live_topics: the five scored topics a plan offered.
 *  - weekly_live_content_pieces: one row per piece of the content plan (long video, Shorts, cards,
 *    posts). UNIQUE(session_id, piece_key) is the idempotency key for the Basecamp to-do button.
 *    video_id / posted_at record which video a planned Short went out as, so results can be read back
 *    by role instead of guessed from a title.
 *  - weekly_live_moments: "mark a moment" timestamps during the live, for clips.
 *  - weekly_live_session_weeks: which curriculum week a live session taught (the curriculum map's
 *    coverage). import_batch lets the one-time history import be deleted by id.
 *  - weekly_live_plan_runs: the stage, message and heartbeat of a plan's latest run.
 *  - weekly_live_spend: one row per paid research call, reserved before the call (the monthly cap).
 *  - weekly_live_question_answers: which private guest questions were answered from the Live tab.
 *  - weekly_live_buzz_watches: a trend Short's buzz check, re-run nightly until it posts (WL9.2).
 *  - weekly_live_handoffs: the same-night class video + transcript post to the team, one per class (WL9.4).
 *  - weekly_live_surveys / weekly_live_survey_answers: the live class survey, when it opened and the
 *    anonymous 5-word answers, one per guest per question (WL5.6).
 */
export const WEEKLY_LIVE_TABLES = [
  'weekly_live_plans',
  'weekly_live_signals',
  'weekly_live_demand',
  'weekly_live_topics',
  'weekly_live_content_pieces',
  'weekly_live_moments',
  'weekly_live_session_weeks',
  'weekly_live_spend',
  'weekly_live_plan_runs',
  'weekly_live_blueprints',
  'weekly_live_briefs',
  'weekly_live_session_checks',
  'weekly_live_question_answers',
  'weekly_live_buzz_watches',
  'weekly_live_handoffs',
  'weekly_live_surveys',
  'weekly_live_survey_answers',
] as const;

export const PLAN_STATUSES = ['draft', 'researching', 'ready', 'chosen', 'failed'] as const;
export const PIECE_STATUSES = ['planned', 'assigned', 'uploaded', 'approved', 'scheduled', 'posted', 'rejected'] as const;
export const MOMENT_KINDS = ['clip', 'quote', 'question', 'demo', 'note'] as const;

const list = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(', ');

export const WEEKLY_LIVE_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS weekly_live_plans (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     air_date DATE NOT NULL,
     cohort_id UUID REFERENCES cohorts(id),
     live_session_id UUID REFERENCES live_sessions(id),
     inputs JSONB NOT NULL DEFAULT '{}'::jsonb,
     status VARCHAR(16) NOT NULL DEFAULT 'draft' CHECK (status IN (${list(PLAN_STATUSES)})),
     chosen_topic_id UUID,
     cost_usd NUMERIC(10, 4) NOT NULL DEFAULT 0,
     created_by VARCHAR(254),
     created_at TIMESTAMPTZ DEFAULT NOW(),
     updated_at TIMESTAMPTZ DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS ix_weekly_live_plans_air_date ON weekly_live_plans (air_date)`,
  `CREATE TABLE IF NOT EXISTS weekly_live_signals (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     plan_id UUID NOT NULL REFERENCES weekly_live_plans(id) ON DELETE CASCADE,
     published_at DATE,
     date_confirmed BOOLEAN NOT NULL DEFAULT false,
     factors INTEGER[] NOT NULL DEFAULT '{}',
     headline VARCHAR(500) NOT NULL,
     publisher VARCHAR(200),
     url VARCHAR(1000) NOT NULL,
     fits_weeks INTEGER[] NOT NULL DEFAULT '{}',
     idea TEXT,
     fetched_ok BOOLEAN NOT NULL DEFAULT false,
     dropped_reason VARCHAR(200),
     created_at TIMESTAMPTZ DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_weekly_live_signals_plan_url ON weekly_live_signals (plan_id, url)`,
  `CREATE TABLE IF NOT EXISTS weekly_live_demand (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     week INTEGER NOT NULL CHECK (week BETWEEN 1 AND 12),
     video_url VARCHAR(500),
     video_title VARCHAR(500),
     channel VARCHAR(200),
     views INTEGER,
     channel_median INTEGER,
     multiple NUMERIC(8, 2),
     score INTEGER CHECK (score BETWEEN 0 AND 5),
     thin_median BOOLEAN NOT NULL DEFAULT false,
     error VARCHAR(200),
     measured_at DATE NOT NULL,
     created_at TIMESTAMPTZ DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_weekly_live_demand_week_day ON weekly_live_demand (week, measured_at)`,
  `CREATE TABLE IF NOT EXISTS weekly_live_topics (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     plan_id UUID NOT NULL REFERENCES weekly_live_plans(id) ON DELETE CASCADE,
     rank INTEGER NOT NULL,
     week INTEGER NOT NULL CHECK (week BETWEEN 1 AND 12),
     title VARCHAR(200) NOT NULL,
     spin TEXT,
     parody TEXT,
     hooks JSONB NOT NULL DEFAULT '[]'::jsonb,
     package JSONB NOT NULL DEFAULT '{}'::jsonb,
     marketing JSONB NOT NULL DEFAULT '{}'::jsonb,
     signals_used UUID[] NOT NULL DEFAULT '{}',
     teach_lines JSONB NOT NULL DEFAULT '{}'::jsonb,
     teach NUMERIC(5, 1) NOT NULL,
     viral NUMERIC(5, 1) NOT NULL,
     convert NUMERIC(5, 1) NOT NULL,
     topic_score NUMERIC(5, 1) NOT NULL,
     factors INTEGER[] NOT NULL DEFAULT '{}',
     warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
     created_at TIMESTAMPTZ DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_weekly_live_topics_plan_rank ON weekly_live_topics (plan_id, rank)`,
  `CREATE TABLE IF NOT EXISTS weekly_live_content_pieces (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     session_id UUID NOT NULL REFERENCES live_sessions(id),
     piece_key VARCHAR(64) NOT NULL,
     kind VARCHAR(32) NOT NULL,
     status VARCHAR(16) NOT NULL DEFAULT 'planned' CHECK (status IN (${list(PIECE_STATUSES)})),
     plan JSONB NOT NULL DEFAULT '{}'::jsonb,
     basecamp_todo_id BIGINT,
     created_at TIMESTAMPTZ DEFAULT NOW(),
     updated_at TIMESTAMPTZ DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_weekly_live_content_pieces ON weekly_live_content_pieces (session_id, piece_key)`,
  `CREATE TABLE IF NOT EXISTS weekly_live_moments (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     session_id UUID NOT NULL REFERENCES live_sessions(id),
     at TIMESTAMPTZ NOT NULL,
     kind VARCHAR(16) NOT NULL DEFAULT 'clip' CHECK (kind IN (${list(MOMENT_KINDS)})),
     slide_index INTEGER,
     note VARCHAR(500),
     created_by VARCHAR(254),
     created_at TIMESTAMPTZ DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS ix_weekly_live_moments_session ON weekly_live_moments (session_id, at)`,
  `CREATE TABLE IF NOT EXISTS weekly_live_session_weeks (
     session_id UUID PRIMARY KEY REFERENCES live_sessions(id),
     week INTEGER NOT NULL CHECK (week BETWEEN 1 AND 12),
     source VARCHAR(32) NOT NULL DEFAULT 'studio',
     import_batch VARCHAR(64),
     created_at TIMESTAMPTZ DEFAULT NOW()
   )`,
  `CREATE TABLE IF NOT EXISTS weekly_live_spend (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     plan_id UUID REFERENCES weekly_live_plans(id) ON DELETE SET NULL,
     purpose VARCHAR(64) NOT NULL,
     cost_usd NUMERIC(10, 4) NOT NULL CHECK (cost_usd >= 0),
     settled BOOLEAN NOT NULL DEFAULT false,
     created_at TIMESTAMPTZ DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS ix_weekly_live_spend_created ON weekly_live_spend (created_at)`,
  `CREATE TABLE IF NOT EXISTS weekly_live_plan_runs (
     plan_id UUID PRIMARY KEY REFERENCES weekly_live_plans(id) ON DELETE CASCADE,
     run_id UUID NOT NULL DEFAULT gen_random_uuid(),
     stage VARCHAR(16) NOT NULL DEFAULT 'queued',
     note VARCHAR(300),
     error VARCHAR(300),
     heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  // Which video a planned Short was actually posted as, and when. Without this the channel read cannot
  // tell our viral_parody Shorts from our news Shorts, and has to guess from the title - which it is
  // deliberately not allowed to do. Nullable: every row written before this existed has no id to give.
  `ALTER TABLE weekly_live_content_pieces ADD COLUMN IF NOT EXISTS video_id VARCHAR(32)`,
  `ALTER TABLE weekly_live_content_pieces ADD COLUMN IF NOT EXISTS posted_at TIMESTAMPTZ`,
  // WL4.1: how the plan's session came to be. 'created' = Studio made the row and may retitle it on a
  // re-choose; 'adopted' = a class already sat on that date and Studio only links it, never edits it.
  `ALTER TABLE weekly_live_plans ADD COLUMN IF NOT EXISTS session_origin VARCHAR(16) CHECK (session_origin IN ('created', 'adopted'))`,
  // WL4.2: the session blueprint the deck is built from, one per plan and topic. Kept so a rebuild is
  // free and byte-identical; status/heartbeat make the background writer claimable exactly once.
  `CREATE TABLE IF NOT EXISTS weekly_live_blueprints (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     plan_id UUID NOT NULL REFERENCES weekly_live_plans(id) ON DELETE CASCADE,
     topic_id UUID NOT NULL,
     status VARCHAR(16) NOT NULL DEFAULT 'writing' CHECK (status IN ('writing', 'ready', 'failed')),
     blueprint JSONB,
     problems JSONB NOT NULL DEFAULT '[]'::jsonb,
     error VARCHAR(400),
     model VARCHAR(64),
     attempts INTEGER NOT NULL DEFAULT 0,
     heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     created_at TIMESTAMPTZ DEFAULT NOW(),
     UNIQUE (plan_id, topic_id)
   )`,
  // WL4.4: Jackie's event brief, one per plan. The copy is written in the background (claimed like the
  // blueprint); approving sends one Basecamp to-do, claimed by send_attempt and recorded by its id.
  `CREATE TABLE IF NOT EXISTS weekly_live_briefs (
     plan_id UUID PRIMARY KEY REFERENCES weekly_live_plans(id) ON DELETE CASCADE,
     topic_id UUID NOT NULL,
     status VARCHAR(16) NOT NULL DEFAULT 'writing' CHECK (status IN ('writing', 'ready', 'failed')),
     copy JSONB,
     problems JSONB NOT NULL DEFAULT '[]'::jsonb,
     error VARCHAR(400),
     attempts INTEGER NOT NULL DEFAULT 0,
     written_on DATE,
     heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     approved_at TIMESTAMPTZ,
     approved_by VARCHAR(254),
     send_attempt INTEGER NOT NULL DEFAULT 0,
     sending_at TIMESTAMPTZ,
     send_error VARCHAR(400),
     bc_todo_id BIGINT,
     bc_todo_url VARCHAR(400),
     created_at TIMESTAMPTZ DEFAULT NOW()
   )`,
  // WL4.3: hand-ticked facts the before-air checklist cannot compute, one row per session. Today only
  // "proof marked ready" (Ali confirms the proof he will show exists); everything else is computed.
  `CREATE TABLE IF NOT EXISTS weekly_live_session_checks (
     session_id UUID PRIMARY KEY REFERENCES live_sessions(id) ON DELETE CASCADE,
     proof_ready_at TIMESTAMPTZ,
     proof_ready_by VARCHAR(254),
     updated_at TIMESTAMPTZ DEFAULT NOW()
   )`,
  // WL5.3: a private guest question answered from the Live tab. The primary key is the claim: a second
  // answer (double click, two tabs) finds the row and posts nothing. No foreign key to
  // session_guest_questions: that table belongs to ensureLiveSessionSchema, and this file stays standalone.
  `CREATE TABLE IF NOT EXISTS weekly_live_question_answers (
     question_id UUID PRIMARY KEY,
     session_id UUID NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
     answer TEXT NOT NULL,
     answered_by VARCHAR(254),
     answered_at TIMESTAMPTZ DEFAULT NOW()
   )`,
  // WL9.2: one row per Short being watched. UNIQUE(slot, topic, post_on) makes "watch" idempotent;
  // last_checked_on makes the nightly run once per date; alerted_on makes the drop email once per date.
  `CREATE TABLE IF NOT EXISTS weekly_live_buzz_watches (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     slot VARCHAR(1) NOT NULL CHECK (slot IN ('A','B','C','D')),
     topic VARCHAR(80) NOT NULL,
     names JSONB NOT NULL DEFAULT '[]'::jsonb,
     queries JSONB NOT NULL,
     post_on DATE NOT NULL,
     last_checked_on DATE,
     last_pass BOOLEAN,
     last_reason TEXT,
     last_result JSONB,
     alerted_on DATE,
     created_by VARCHAR(254),
     created_at TIMESTAMPTZ DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS weekly_live_buzz_watches_key ON weekly_live_buzz_watches (slot, topic, post_on)`,
  // One row per class: session_id is the idempotency key, so a class is handed off once whatever runs.
  `CREATE TABLE IF NOT EXISTS weekly_live_handoffs (
     session_id UUID PRIMARY KEY REFERENCES live_sessions(id) ON DELETE CASCADE,
     recording_uuid VARCHAR(200),
     status VARCHAR(20) NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','posting','sent','failed')),
     video_mode VARCHAR(10) CHECK (video_mode IN ('attached','link')),
     attempts INTEGER NOT NULL DEFAULT 0,
     todo_id BIGINT,
     comment_id BIGINT,
     last_error TEXT,
     sent_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ DEFAULT NOW(),
     updated_at TIMESTAMPTZ DEFAULT NOW()
   )`,
  // WL5.6: when a survey question first went on screen (the KPI clock). The key is the claim, so every
  // later broadcast of the same slide changes nothing.
  `CREATE TABLE IF NOT EXISTS weekly_live_surveys (
     session_id UUID NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
     poll_key VARCHAR(40) NOT NULL,
     question VARCHAR(200) NOT NULL DEFAULT '',
     ask VARCHAR(300) NOT NULL DEFAULT '',
     opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     PRIMARY KEY (session_id, poll_key)
   )`,
  // WL5.6: one answer per guest per question, editable (upsert). changes counts edits that changed the
  // grouping key. No foreign key to session_guests: that table belongs to ensureLiveSessionSchema.
  `CREATE TABLE IF NOT EXISTS weekly_live_survey_answers (
     session_id UUID NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
     poll_key VARCHAR(40) NOT NULL,
     guest_id UUID NOT NULL,
     answer_text VARCHAR(60) NOT NULL,
     answer_norm VARCHAR(60) NOT NULL,
     changes INTEGER NOT NULL DEFAULT 0,
     first_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     PRIMARY KEY (session_id, poll_key, guest_id)
   )`,
];

/** Run every statement in order. Throws on the first failure: a half-made schema must not boot quietly. */
export async function ensureWeeklyLiveSchema(): Promise<void> {
  for (const ddl of WEEKLY_LIVE_DDL) await sequelize.query(ddl);
}
