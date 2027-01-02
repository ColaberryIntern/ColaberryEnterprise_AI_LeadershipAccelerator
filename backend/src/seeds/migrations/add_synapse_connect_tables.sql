-- Synapse Connect tables (SC1.1). GENERATED from SYNAPSE_CONNECT_SCHEMA_STATEMENTS in
-- backend/src/db/ensureSynapseConnectSchema.ts; db/__tests__/ensureSynapseConnectSchema.test.ts checks they match.
-- The same statements run at boot (idempotent). Additive only: no table outside Synapse Connect is altered, and its own
-- tables only gain nullable columns (ADD COLUMN IF NOT EXISTS, SC8.3).

BEGIN;

CREATE TABLE IF NOT EXISTS field_lead_sources (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     slug VARCHAR(160) NOT NULL,
     code VARCHAR(16) NOT NULL,
     name VARCHAR(200) NOT NULL,
     kind VARCHAR(16) NOT NULL CONSTRAINT field_lead_sources_kind_check CHECK (kind IN ('event', 'walk', 'meeting', 'standing')),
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
   );

CREATE UNIQUE INDEX IF NOT EXISTS uq_field_lead_sources_slug ON field_lead_sources (slug);

CREATE UNIQUE INDEX IF NOT EXISTS uq_field_lead_sources_code ON field_lead_sources (code);

CREATE UNIQUE INDEX IF NOT EXISTS uq_field_lead_sources_one_default ON field_lead_sources (is_default) WHERE is_default;

CREATE UNIQUE INDEX IF NOT EXISTS uq_field_lead_sources_one_active ON field_lead_sources (created_by) WHERE is_active AND created_by IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_field_lead_sources_brand_event ON field_lead_sources (brand_event_id) WHERE brand_event_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS connect_sessions (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     field_lead_source_id UUID NOT NULL REFERENCES field_lead_sources(id),
     visitor_id UUID,
     correlation_id UUID NOT NULL,
     answer_text TEXT,
     profile JSONB,
     opportunities JSONB,
     selected_key VARCHAR(120),
     inputs JSONB,
     analyzer VARCHAR(16) CONSTRAINT connect_sessions_analyzer_check CHECK (analyzer IS NULL OR analyzer IN ('model', 'matcher')),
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
   );

CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_sessions_blueprint_token ON connect_sessions (blueprint_token) WHERE blueprint_token IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_sessions_handoff_ref ON connect_sessions (handoff_ref) WHERE handoff_ref IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_connect_sessions_source ON connect_sessions (field_lead_source_id, created_at);

CREATE TABLE IF NOT EXISTS connect_contacts (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     capture_id VARCHAR(64) NOT NULL,
     field_lead_source_id UUID NOT NULL REFERENCES field_lead_sources(id),
     session_id UUID REFERENCES connect_sessions(id) ON DELETE SET NULL,
     capture_method VARCHAR(24) NOT NULL CONSTRAINT connect_contacts_method_check CHECK (capture_method IN ('card_photo', 'voice', 'manual', 'exchange', 'exchange_photo')),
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
     status VARCHAR(16) NOT NULL DEFAULT 'captured' CONSTRAINT connect_contacts_status_check CHECK (status IN ('captured', 'confirmed', 'preparing', 'ready', 'prepare_failed', 'sent', 'opened')),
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
   );

CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_contacts_capture_id ON connect_contacts (capture_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_contacts_source_email ON connect_contacts (field_lead_source_id, lower(email)) WHERE email IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_connect_contacts_status ON connect_contacts (status, prepare_claimed_at);

CREATE TABLE IF NOT EXISTS connect_cards (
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
   );

CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_cards_token ON connect_cards (token);

CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_cards_contact ON connect_cards (contact_id);

-- SC8.2: one row per tap on the card (add-only).
CREATE TABLE IF NOT EXISTS connect_events (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     session_id UUID NOT NULL REFERENCES connect_sessions(id) ON DELETE CASCADE,
     seq INTEGER NOT NULL,
     name VARCHAR(40) NOT NULL,
     target VARCHAR(120),
     correlation_id VARCHAR(64) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   );

CREATE UNIQUE INDEX IF NOT EXISTS uq_connect_events_session_seq ON connect_events (session_id, seq);

-- SC9.1: the card signup's draft intake, outside enterprise_intakes until promoted (add-only).
CREATE TABLE IF NOT EXISTS enterprise_intake_drafts (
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
   );

CREATE UNIQUE INDEX IF NOT EXISTS uq_enterprise_intake_drafts_enrollment ON enterprise_intake_drafts (enrollment_id);

-- SC8.3: the card signup's email and the claiming enrollment (add-only, nullable).
ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS signup_email VARCHAR(255);

ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS enrollment_id UUID;

ALTER TABLE connect_cards ADD COLUMN IF NOT EXISTS recipient JSONB;

ALTER TABLE connect_cards ADD COLUMN IF NOT EXISTS content_hash VARCHAR(64);

-- Card performance: internal visits, repeat visits, and what each source cost (add-only; constant defaults).
ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS is_internal BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS visit_count INTEGER NOT NULL DEFAULT 1;

ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS ix_connect_sessions_created ON connect_sessions (created_at);

ALTER TABLE field_lead_sources ADD COLUMN IF NOT EXISTS cost_cents INTEGER;

-- Scanner visits: email link scanners and bots, and the HMAC client key that groups a scanner's burst (add-only).
ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS is_scanner BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS client_key TEXT;

CREATE INDEX IF NOT EXISTS ix_connect_sessions_client_key_created ON connect_sessions (client_key, created_at) WHERE client_key IS NOT NULL;

-- Solution Packs (SP1.1): one industry's AI front-desk blueprint, and the code column that lands a source on one (SP1.3).
CREATE TABLE IF NOT EXISTS solution_packs (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     slug VARCHAR(80) NOT NULL,
     industry VARCHAR(80) NOT NULL,
     status VARCHAR(8) NOT NULL DEFAULT 'draft' CONSTRAINT solution_packs_status_check CHECK (status IN ('draft', 'live')),
     content JSONB NOT NULL DEFAULT '{}'::jsonb,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   );

CREATE UNIQUE INDEX IF NOT EXISTS uq_solution_packs_slug ON solution_packs (slug);

CREATE TABLE IF NOT EXISTS solution_pack_demos (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     session_id UUID NOT NULL REFERENCES connect_sessions(id) ON DELETE CASCADE,
     pack_slug VARCHAR(80) NOT NULL,
     settings JSONB NOT NULL DEFAULT '{}'::jsonb,
     site_key VARCHAR(255),
     site_text TEXT,
     site_status VARCHAR(16) NOT NULL DEFAULT 'none' CONSTRAINT solution_pack_demos_site_status_check CHECK (site_status IN ('read', 'cached', 'failed', 'skipped', 'none')),
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   );

CREATE UNIQUE INDEX IF NOT EXISTS uq_solution_pack_demos_session ON solution_pack_demos (session_id);

CREATE INDEX IF NOT EXISTS ix_solution_pack_demos_site ON solution_pack_demos (site_key, created_at);

CREATE INDEX IF NOT EXISTS ix_solution_pack_demos_created ON solution_pack_demos (created_at);

CREATE TABLE IF NOT EXISTS solution_pack_calls (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     ref_no BIGSERIAL,
     session_id UUID NOT NULL REFERENCES connect_sessions(id) ON DELETE CASCADE,
     pack_slug VARCHAR(80) NOT NULL,
     phone_hash VARCHAR(64) NOT NULL,
     phone_restricted VARCHAR(16),
     ip_hash VARCHAR(64),
     status VARCHAR(16) NOT NULL DEFAULT 'code_sent' CONSTRAINT solution_pack_calls_status_check CHECK (status IN ('code_sent', 'verified', 'dialing', 'ended', 'failed', 'refused', 'expired')),
     consent_at TIMESTAMPTZ NOT NULL,
     verified_at TIMESTAMPTZ,
     verify_attempts INTEGER NOT NULL DEFAULT 0,
     call_id UUID,
     dialed_at TIMESTAMPTZ,
     error_class VARCHAR(100),
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   );

CREATE UNIQUE INDEX IF NOT EXISTS uq_solution_pack_calls_ref ON solution_pack_calls (ref_no);

CREATE UNIQUE INDEX IF NOT EXISTS uq_solution_pack_calls_call ON solution_pack_calls (call_id) WHERE call_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_solution_pack_calls_session ON solution_pack_calls (session_id, created_at);

CREATE INDEX IF NOT EXISTS ix_solution_pack_calls_phone ON solution_pack_calls (phone_hash, created_at);

CREATE INDEX IF NOT EXISTS ix_solution_pack_calls_created ON solution_pack_calls (created_at);

ALTER TABLE field_lead_sources ADD COLUMN IF NOT EXISTS solution_pack_id UUID;

-- SP2.2: a referral partner's own code for one pack; alumni_referral_profiles.id by value, no foreign key.
ALTER TABLE field_lead_sources ADD COLUMN IF NOT EXISTS referral_profile_id UUID;

CREATE INDEX IF NOT EXISTS ix_field_lead_sources_referral_profile ON field_lead_sources (referral_profile_id) WHERE referral_profile_id IS NOT NULL;

COMMIT;
