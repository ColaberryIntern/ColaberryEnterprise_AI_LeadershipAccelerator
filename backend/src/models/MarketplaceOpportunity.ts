import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * One job pulled or pasted from a freelance marketplace (Marketplace Intake MK1.2, CC-20261206-ab28). Dedupe key
 * UNIQUE (source, source_job_id). Status moves only through services/marketplace/opportunityStatus.ts, which keeps
 * `submitted` (and the other outcome states) person-only: the system never submits a proposal.
 * NUMERIC budget columns arrive from pg as strings; JSONB columns are `any` by repo convention (validated upstream).
 * Job text is deleted 24 hours after content_fetched_at (MK1.4, services/marketplace/retentionPolicy.ts).
 * Schema: db/ensureMarketplaceSchema.ts.
 */
export interface MarketplaceOpportunityAttributes {
  id?: string;
  source: string;
  source_job_id: string;
  url?: string | null;
  title: string;
  description?: string | null;
  budget_type?: string;
  budget_min?: string | number | null;
  budget_max?: string | number | null;
  client?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  skills?: string[];
  proposals_count?: number | null;
  posted_at?: Date | null;
  raw?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  status?: string;
  score?: number | null;
  band?: string | null;
  score_breakdown?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  matched_service_ids?: string[];
  matched_case_study_ids?: string[];
  bc_list_id?: string | number | null;
  bc_list_url?: string | null;
  pulled_by?: string | null;
  content_fetched_at?: Date | null;
  content_purged_at?: Date | null;
  created_at?: Date;
  updated_at?: Date;
}

class MarketplaceOpportunity extends Model<MarketplaceOpportunityAttributes> implements MarketplaceOpportunityAttributes {
  declare id: string;
  declare source: string;
  declare source_job_id: string;
  declare url: string | null;
  declare title: string;
  declare description: string | null;
  declare budget_type: string;
  declare budget_min: string | number | null;
  declare budget_max: string | number | null;
  declare client: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  declare skills: string[];
  declare proposals_count: number | null;
  declare posted_at: Date | null;
  declare raw: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  declare status: string;
  declare score: number | null;
  declare band: string | null;
  declare score_breakdown: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  declare matched_service_ids: string[];
  declare matched_case_study_ids: string[];
  declare bc_list_id: string | number | null;
  declare bc_list_url: string | null;
  declare pulled_by: string | null;
  declare content_fetched_at: Date | null;
  declare content_purged_at: Date | null;
  declare created_at: Date;
  declare updated_at: Date;
}

MarketplaceOpportunity.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    source: { type: DataTypes.TEXT, allowNull: false },
    source_job_id: { type: DataTypes.TEXT, allowNull: false },
    url: { type: DataTypes.TEXT, allowNull: true },
    title: { type: DataTypes.TEXT, allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: true },
    budget_type: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'unknown' },
    budget_min: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    budget_max: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    client: { type: DataTypes.JSONB, allowNull: true },
    skills: { type: DataTypes.ARRAY(DataTypes.TEXT), allowNull: false, defaultValue: [] },
    proposals_count: { type: DataTypes.INTEGER, allowNull: true },
    posted_at: { type: DataTypes.DATE, allowNull: true },
    raw: { type: DataTypes.JSONB, allowNull: true },
    status: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'new' },
    score: { type: DataTypes.INTEGER, allowNull: true },
    band: { type: DataTypes.TEXT, allowNull: true },
    score_breakdown: { type: DataTypes.JSONB, allowNull: true },
    matched_service_ids: { type: DataTypes.ARRAY(DataTypes.UUID), allowNull: false, defaultValue: [] },
    matched_case_study_ids: { type: DataTypes.ARRAY(DataTypes.UUID), allowNull: false, defaultValue: [] },
    bc_list_id: { type: DataTypes.BIGINT, allowNull: true },
    bc_list_url: { type: DataTypes.TEXT, allowNull: true },
    pulled_by: { type: DataTypes.TEXT, allowNull: true },
    content_fetched_at: { type: DataTypes.DATE, allowNull: true },
    content_purged_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'marketplace_opportunities', timestamps: true, underscored: true },
);

export default MarketplaceOpportunity;
