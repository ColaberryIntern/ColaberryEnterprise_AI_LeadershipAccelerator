import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * One version of an AI proposal draft for a marketplace opportunity (Marketplace Intake MK2.4, CC-20261206-ab28):
 * our draft (cover letter, milestones, screening answers, citations, who does the work) and what the checker found.
 * Append-only; UNIQUE (opportunity_id, version). Our words only: the letter paraphrases the job, it never copies it.
 * Schema: db/ensureMarketplaceSchema.ts.
 */
export interface MarketplaceProposalDraftAttributes {
  id?: string;
  opportunity_id: string;
  version: number;
  draft: object;
  checks: object;
  created_by: string;
  created_at?: Date;
}

class MarketplaceProposalDraft extends Model<MarketplaceProposalDraftAttributes> implements MarketplaceProposalDraftAttributes {
  declare id: string;
  declare opportunity_id: string;
  declare version: number;
  declare draft: object;
  declare checks: object;
  declare created_by: string;
  declare created_at: Date;
}

MarketplaceProposalDraft.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    opportunity_id: { type: DataTypes.UUID, allowNull: false },
    version: { type: DataTypes.INTEGER, allowNull: false },
    draft: { type: DataTypes.JSONB, allowNull: false },
    checks: { type: DataTypes.JSONB, allowNull: false },
    created_by: { type: DataTypes.TEXT, allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'marketplace_proposal_drafts', timestamps: true, createdAt: 'created_at', updatedAt: false, underscored: true },
);

export default MarketplaceProposalDraft;
