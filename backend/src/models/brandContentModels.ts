import { DataTypes, Model } from 'sequelize';
import type { BRAND_AI_USAGE_KINDS } from '../db/ensureBrandContentSchema';
import { sequelize } from '../config/database';

/**
 * Brand Content Engine models (BE1.1). Columns must match db/ensureBrandContentSchema.ts EXACTLY;
 * db/__tests__/ensureBrandContentSchema.modelParity.test.ts enforces it.
 */

export class BrandContentProgram extends Model {
  declare id: string;
  declare tenant_id: string;
  declare brand_id: string;
  declare voice: Record<string, unknown>;
  declare pillars: unknown[];
  declare slot_grid: Record<string, unknown>;
  declare series: unknown[];
  declare ctas: Record<string, unknown>;
  declare approver_admin_id: string | null;
  declare channel_account_id: string | null;
  declare landing_page_id: string | null;
  declare link_placement: string;
  declare autonomy_level: number;
  declare digest_time_local: string;
  declare daily_ai_cap_usd: string;
  declare clip_cutter_enabled: boolean;
  declare enabled: boolean;
  declare created_at: Date;
  declare updated_at: Date;
}

BrandContentProgram.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    tenant_id: { type: DataTypes.UUID, allowNull: false },
    brand_id: { type: DataTypes.UUID, allowNull: false, unique: true },
    voice: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    pillars: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    slot_grid: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    series: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    ctas: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    approver_admin_id: { type: DataTypes.UUID, allowNull: true },
    channel_account_id: { type: DataTypes.UUID, allowNull: true },
    landing_page_id: { type: DataTypes.UUID, allowNull: true },
    link_placement: { type: DataTypes.STRING(32), allowNull: false, defaultValue: 'end_of_post' },
    autonomy_level: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 2 },
    digest_time_local: { type: DataTypes.STRING(5), allowNull: false, defaultValue: '18:00' },
    daily_ai_cap_usd: { type: DataTypes.DECIMAL(8, 2), allowNull: false, defaultValue: 5 },
    clip_cutter_enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'brand_content_programs', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export class BrandContentProgramEdit extends Model {
  declare id: string;
  declare program_id: string;
  declare actor_admin_id: string | null;
  declare diff: Record<string, { before: unknown; after: unknown }>;
  declare created_at: Date;
}

BrandContentProgramEdit.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    program_id: { type: DataTypes.UUID, allowNull: false },
    actor_admin_id: { type: DataTypes.UUID, allowNull: true },
    diff: { type: DataTypes.JSONB, allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'brand_content_program_edits', timestamps: false },
);

export class ContentPlanSlot extends Model {
  declare id: string;
  declare tenant_id: string;
  declare brand_id: string;
  declare local_date: string;
  declare slot_key: string;
  declare scheduled_for: Date;
  declare pillar: string;
  declare format: string;
  declare fallback_format: string | null;
  declare cta_audience: string | null;
  declare idea_item_id: string | null;
  declare content_item_id: string | null;
  declare state: string;
  declare reason: string | null;
  declare mix_report: Record<string, unknown> | null;
  declare created_at: Date;
  declare updated_at: Date;
}

ContentPlanSlot.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    tenant_id: { type: DataTypes.UUID, allowNull: false },
    brand_id: { type: DataTypes.UUID, allowNull: false },
    local_date: { type: DataTypes.DATEONLY, allowNull: false },
    slot_key: { type: DataTypes.STRING(8), allowNull: false },
    scheduled_for: { type: DataTypes.DATE, allowNull: false },
    pillar: { type: DataTypes.STRING(32), allowNull: false },
    format: { type: DataTypes.STRING(32), allowNull: false },
    fallback_format: { type: DataTypes.STRING(32), allowNull: true },
    cta_audience: { type: DataTypes.STRING(16), allowNull: true },
    idea_item_id: { type: DataTypes.UUID, allowNull: true },
    content_item_id: { type: DataTypes.UUID, allowNull: true },
    state: { type: DataTypes.STRING(24), allowNull: false, defaultValue: 'open' },
    reason: { type: DataTypes.TEXT, allowNull: true },
    mix_report: { type: DataTypes.JSONB, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  {
    sequelize, tableName: 'content_plan_slots', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at',
    indexes: [{ unique: true, fields: ['brand_id', 'local_date', 'slot_key'] }],
  },
);

export class BrandAiUsage extends Model {
  declare id: string;
  declare brand_id: string;
  declare usage_date: string;
  /** The table's CHECK is built from the same list (ensureBrandContentSchema.ts). */
  declare kind: (typeof BRAND_AI_USAGE_KINDS)[number];
  declare cost_usd: string;
  declare calls: number;
  declare updated_at: Date;
}

BrandAiUsage.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    brand_id: { type: DataTypes.UUID, allowNull: false },
    usage_date: { type: DataTypes.DATEONLY, allowNull: false },
    kind: { type: DataTypes.STRING(16), allowNull: false },
    cost_usd: { type: DataTypes.DECIMAL(10, 4), allowNull: false, defaultValue: 0 },
    calls: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  {
    sequelize, tableName: 'brand_ai_usage', timestamps: true, createdAt: false, updatedAt: 'updated_at',
    indexes: [{ unique: true, fields: ['brand_id', 'usage_date', 'kind'] }],
  },
);

/** BE4.1 (BCE-21): one-click email decision tokens. Only the sha256 is stored. */
export type BrandContentAction = 'approve' | 'skip' | 'edit';
export class BrandContentActionToken extends Model {
  declare id: string;
  declare brand_id: string;
  declare slot_id: string;
  declare content_item_id: string;
  declare revision: number;
  declare action: BrandContentAction;
  declare token_hash: string;
  declare actor_admin_id: string | null;
  declare actor_email: string | null;
  declare expires_at: Date;
  declare used_at: Date | null;
  declare outcome: string | null;
  declare created_at: Date;
}

BrandContentActionToken.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    brand_id: { type: DataTypes.UUID, allowNull: false },
    slot_id: { type: DataTypes.UUID, allowNull: false },
    content_item_id: { type: DataTypes.UUID, allowNull: false },
    revision: { type: DataTypes.INTEGER, allowNull: false },
    action: { type: DataTypes.STRING(16), allowNull: false },
    token_hash: { type: DataTypes.CHAR(64), allowNull: false, unique: true },
    actor_admin_id: { type: DataTypes.UUID, allowNull: true },
    actor_email: { type: DataTypes.STRING(255), allowNull: true },
    expires_at: { type: DataTypes.DATE, allowNull: false },
    used_at: { type: DataTypes.DATE, allowNull: true },
    outcome: { type: DataTypes.STRING(32), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'brand_content_action_tokens', timestamps: true, createdAt: 'created_at', updatedAt: false },
);

/** One evening approval email (BE4.2). Written only after the mail was handed over; unique (brand_id, digest_date). */
export class BrandContentApprovalDigest extends Model {
  declare id: string;
  declare brand_id: string;
  declare digest_date: string;
  declare sent_at: Date;
  declare message_ref: string | null;
  declare item_ids: string[];
  declare created_at: Date;
}

BrandContentApprovalDigest.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    brand_id: { type: DataTypes.UUID, allowNull: false },
    digest_date: { type: DataTypes.DATEONLY, allowNull: false },
    sent_at: { type: DataTypes.DATE, allowNull: false },
    message_ref: { type: DataTypes.STRING(255), allowNull: true },
    item_ids: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'content_approval_digests', timestamps: true, createdAt: 'created_at', updatedAt: false },
);

/** One transcript per media asset (BE5.2). Unique media_asset_id; segments are [{ start_s, end_s, speaker, text }]. */
export class MediaTranscript extends Model {
  declare id: string;
  declare brand_id: string;
  declare media_asset_id: string;
  declare provider: 'zoom_vtt' | 'whisper' | 'none';
  declare status: 'queued' | 'running' | 'done' | 'failed' | 'needs_setup' | 'unavailable' | 'paused_cap';
  declare segments: Array<{ start_s: number; end_s: number; speaker: string | null; text: string }>;
  declare text: string;
  declare duration_s: string | null;
  declare error_class: string | null;
  declare attempts: number;
  declare started_at: Date | null;
  declare recording_started_at: Date | null;
  declare created_at: Date;
  declare updated_at: Date;
}

MediaTranscript.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    brand_id: { type: DataTypes.UUID, allowNull: false },
    media_asset_id: { type: DataTypes.UUID, allowNull: false },
    provider: { type: DataTypes.STRING(16), allowNull: false },
    status: { type: DataTypes.STRING(16), allowNull: false },
    segments: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    text: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    duration_s: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    error_class: { type: DataTypes.STRING(64), allowNull: true },
    attempts: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 0 },
    started_at: { type: DataTypes.DATE, allowNull: true },
    recording_started_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'media_transcripts', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

/** BE5.3: a 30 to 90 second window of a source video; see ensureBrandContentSchema.ts (clip_suggestions). */
export class ClipSuggestion extends Model {
  declare id: string;
  declare brand_id: string;
  declare source_asset_id: string;
  declare start_ms: number;
  declare end_ms: number;
  declare hook: string;
  declare problem: string;
  declare confidence: 'normal' | 'lower';
  declare status: 'suggested' | 'accepted' | 'dismissed';
  declare derived_asset_id: string | null;
  declare spec: Record<string, unknown> | null;
  declare produce_status: 'spec_only' | 'queued' | 'cutting' | 'cut' | 'failed' | null;
  declare produce_error: string | null;
  declare produce_attempts: number;
  declare created_at: Date;
  declare updated_at: Date;
}

ClipSuggestion.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    brand_id: { type: DataTypes.UUID, allowNull: false },
    source_asset_id: { type: DataTypes.UUID, allowNull: false },
    start_ms: { type: DataTypes.INTEGER, allowNull: false },
    end_ms: { type: DataTypes.INTEGER, allowNull: false },
    hook: { type: DataTypes.TEXT, allowNull: false },
    problem: { type: DataTypes.TEXT, allowNull: false },
    confidence: { type: DataTypes.STRING(8), allowNull: false },
    status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'suggested' },
    derived_asset_id: { type: DataTypes.UUID, allowNull: true },
    spec: { type: DataTypes.JSONB, allowNull: true },
    produce_status: { type: DataTypes.STRING(12), allowNull: true },
    produce_error: { type: DataTypes.STRING(64), allowNull: true },
    produce_attempts: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'clip_suggestions', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

/** BE6.1: one producer brief per planned video slot; see ensureBrandContentSchema.ts (video_briefs). */
export class VideoBrief extends Model {
  declare id: string;
  declare tenant_id: string;
  declare brand_id: string;
  declare slot_id: string | null;
  declare local_date: string;
  declare slot_key: string;
  declare series_key: string;
  declare series_name: string;
  declare host: 'real' | 'avatar';
  declare format: 'short' | 'long_form';
  declare script_kind: 'script' | 'outline';
  declare script: string;
  declare script_hash: string;
  declare hook: string;
  declare on_screen_text: string[];
  declare length_s_min: number;
  declare length_s_max: number;
  declare aspect_ratio: string;
  declare next_step: string;
  declare source_links: string[];
  declare due_date: string;
  declare disclosure_line: string | null;
  declare blocked_topics: string[];
  declare status: 'waiting_on_ali' | 'ready' | 'delivered' | 'published' | 'cancelled';
  declare script_approved_hash: string | null;
  declare script_approved_by: string | null;
  declare script_approved_at: Date | null;
  declare master_asset_id: string | null;
  declare delivered_by: string | null;
  declare delivered_at: Date | null;
  /** BE6.3: the YouTube package built when the master is delivered (youtubePackage.ts). */
  declare package: Record<string, unknown> | null;
  declare youtube_url: string | null;
  declare youtube_video_id: string | null;
  declare youtube_published_by: string | null;
  declare youtube_published_at: Date | null;
  declare created_at: Date;
  declare updated_at: Date;
}

VideoBrief.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    tenant_id: { type: DataTypes.UUID, allowNull: false },
    brand_id: { type: DataTypes.UUID, allowNull: false },
    slot_id: { type: DataTypes.UUID, allowNull: true },
    local_date: { type: DataTypes.DATEONLY, allowNull: false },
    slot_key: { type: DataTypes.STRING(8), allowNull: false },
    series_key: { type: DataTypes.STRING(48), allowNull: false },
    series_name: { type: DataTypes.STRING(120), allowNull: false },
    host: { type: DataTypes.STRING(8), allowNull: false },
    format: { type: DataTypes.STRING(12), allowNull: false },
    script_kind: { type: DataTypes.STRING(8), allowNull: false },
    script: { type: DataTypes.TEXT, allowNull: false },
    script_hash: { type: DataTypes.CHAR(64), allowNull: false },
    hook: { type: DataTypes.TEXT, allowNull: false },
    on_screen_text: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    length_s_min: { type: DataTypes.INTEGER, allowNull: false },
    length_s_max: { type: DataTypes.INTEGER, allowNull: false },
    aspect_ratio: { type: DataTypes.STRING(8), allowNull: false },
    next_step: { type: DataTypes.TEXT, allowNull: false },
    source_links: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    due_date: { type: DataTypes.DATEONLY, allowNull: false },
    disclosure_line: { type: DataTypes.TEXT, allowNull: true },
    blocked_topics: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    status: { type: DataTypes.STRING(16), allowNull: false },
    script_approved_hash: { type: DataTypes.CHAR(64), allowNull: true },
    script_approved_by: { type: DataTypes.UUID, allowNull: true },
    script_approved_at: { type: DataTypes.DATE, allowNull: true },
    master_asset_id: { type: DataTypes.UUID, allowNull: true },
    delivered_by: { type: DataTypes.UUID, allowNull: true },
    delivered_at: { type: DataTypes.DATE, allowNull: true },
    package: { type: DataTypes.JSONB, allowNull: true },
    youtube_url: { type: DataTypes.TEXT, allowNull: true },
    youtube_video_id: { type: DataTypes.STRING(16), allowNull: true },
    youtube_published_by: { type: DataTypes.UUID, allowNull: true },
    youtube_published_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'video_briefs', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

/** Who produces a brand's videos (BE6.2). One row per (brand, admin); producers see briefs and never approve. */
export class BrandContentProducer extends Model {
  declare id: string;
  declare brand_id: string;
  declare admin_id: string;
  declare added_by: string | null;
  declare created_at: Date;
}

BrandContentProducer.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    brand_id: { type: DataTypes.UUID, allowNull: false },
    admin_id: { type: DataTypes.UUID, allowNull: false },
    added_by: { type: DataTypes.UUID, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  {
    sequelize, tableName: 'brand_content_producers', timestamps: true, createdAt: 'created_at', updatedAt: false,
    indexes: [{ unique: true, fields: ['brand_id', 'admin_id'] }],
  },
);

/** The brand's own YouTube channel (BE6.4). One per brand; a pasted video URL must be on it. */
export class BrandYoutubeChannel extends Model {
  declare id: string;
  declare brand_id: string;
  declare handle: string;
  declare channel_url: string;
  declare set_by: string | null;
  declare created_at: Date;
  declare updated_at: Date;
}

BrandYoutubeChannel.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    brand_id: { type: DataTypes.UUID, allowNull: false },
    handle: { type: DataTypes.STRING(100), allowNull: false },
    channel_url: { type: DataTypes.TEXT, allowNull: false },
    set_by: { type: DataTypes.UUID, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  {
    sequelize, tableName: 'brand_youtube_channels', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at',
    indexes: [{ unique: true, fields: ['brand_id'] }],
  },
);

/** The network's own numbers for one post or one video (BE7.3). A number nobody gave is null, never 0. */
export class ContentPerformanceSnapshot extends Model {
  declare id: string;
  declare brand_id: string;
  declare content_item_id: string | null;
  declare video_brief_id: string | null;
  declare provider: 'linkedin' | 'youtube';
  declare source: 'api' | 'import' | 'manual';
  declare captured_on: string;
  declare period_days: number;
  declare impressions: string | null; // BIGINT arrives as text
  declare engagements: string | null; // BIGINT arrives as text
  declare reactions: string | null; // BIGINT arrives as text
  declare comments: string | null; // BIGINT arrives as text
  declare shares: string | null; // BIGINT arrives as text
  declare clicks: string | null; // BIGINT arrives as text
  declare views: string | null; // BIGINT arrives as text
  declare watch_minutes: string | null; // BIGINT arrives as text
  declare subscribers_gained: string | null; // BIGINT arrives as text
  declare external_ref: string | null;
  declare entered_by: string | null;
  declare created_at: Date;
  declare updated_at: Date;
}

ContentPerformanceSnapshot.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    brand_id: { type: DataTypes.UUID, allowNull: false },
    content_item_id: { type: DataTypes.UUID, allowNull: true },
    video_brief_id: { type: DataTypes.UUID, allowNull: true },
    provider: { type: DataTypes.STRING(16), allowNull: false },
    source: { type: DataTypes.STRING(8), allowNull: false },
    captured_on: { type: DataTypes.DATEONLY, allowNull: false },
    period_days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    impressions: { type: DataTypes.BIGINT, allowNull: true },
    engagements: { type: DataTypes.BIGINT, allowNull: true },
    reactions: { type: DataTypes.BIGINT, allowNull: true },
    comments: { type: DataTypes.BIGINT, allowNull: true },
    shares: { type: DataTypes.BIGINT, allowNull: true },
    clicks: { type: DataTypes.BIGINT, allowNull: true },
    views: { type: DataTypes.BIGINT, allowNull: true },
    watch_minutes: { type: DataTypes.BIGINT, allowNull: true },
    subscribers_gained: { type: DataTypes.BIGINT, allowNull: true },
    external_ref: { type: DataTypes.STRING(80), allowNull: true },
    entered_by: { type: DataTypes.UUID, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'content_performance_snapshots', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

/** A Monday scorecard that was sent (BE7.3). One per brand per week. */
export class BrandContentScorecard extends Model {
  declare id: string;
  declare brand_id: string;
  declare week_start: string;
  declare sent_at: Date;
  declare message_ref: string | null;
  declare numbers: Record<string, unknown>;
  declare created_at: Date;
}

BrandContentScorecard.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    brand_id: { type: DataTypes.UUID, allowNull: false },
    week_start: { type: DataTypes.DATEONLY, allowNull: false },
    sent_at: { type: DataTypes.DATE, allowNull: false },
    message_ref: { type: DataTypes.STRING(255), allowNull: true },
    numbers: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  {
    sequelize, tableName: 'brand_content_scorecards', timestamps: true, createdAt: 'created_at', updatedAt: false,
    indexes: [{ unique: true, fields: ['brand_id', 'week_start'] }],
  },
);
