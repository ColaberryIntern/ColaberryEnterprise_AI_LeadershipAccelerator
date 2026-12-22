import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * Brand Content Engine results models (BE7.3), split out of brandContentModels.ts at the 500-line ceiling (BE7.4).
 * Columns must match db/ensureBrandContentSchema.ts EXACTLY; the model parity test enforces it.
 * brandContentModels.ts re-exports both classes, so existing imports keep working.
 */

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
