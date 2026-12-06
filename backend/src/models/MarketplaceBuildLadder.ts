import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * The build spec a Won marketplace opportunity's Claude Code ladder was rendered from (Marketplace Intake MK3.2,
 * CC-20261206-ab28). One per opportunity (UNIQUE opportunity_id): a ladder write that failed halfway resumes from the
 * same spec, so it never mixes two model answers. Our data only: built from the person's scope note and our services.
 * Schema: db/ensureMarketplaceSchema.ts.
 */
export interface MarketplaceBuildLadderAttributes {
  id?: string;
  opportunity_id: string;
  spec: object;
  created_by: string;
  created_at?: Date;
}

class MarketplaceBuildLadder extends Model<MarketplaceBuildLadderAttributes> implements MarketplaceBuildLadderAttributes {
  declare id: string;
  declare opportunity_id: string;
  declare spec: object;
  declare created_by: string;
  declare created_at: Date;
}

MarketplaceBuildLadder.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    opportunity_id: { type: DataTypes.UUID, allowNull: false, unique: true },
    spec: { type: DataTypes.JSONB, allowNull: false },
    created_by: { type: DataTypes.TEXT, allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'marketplace_build_ladders', timestamps: true, createdAt: 'created_at', updatedAt: false, underscored: true },
);

export default MarketplaceBuildLadder;
