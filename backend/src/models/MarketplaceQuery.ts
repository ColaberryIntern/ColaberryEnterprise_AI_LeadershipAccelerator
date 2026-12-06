import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * A saved marketplace search a person picks when pressing Pull (Marketplace Intake MK1.2, CC-20261206-ab28).
 * Pull is on demand only; there is no schedule that runs these. Schema: db/ensureMarketplaceSchema.ts.
 */
export interface MarketplaceQueryAttributes {
  id?: string;
  name: string;
  keywords?: string[];
  category?: string | null;
  min_budget?: string | number | null;
  active?: boolean;
  created_by?: string | null;
  created_at?: Date;
  updated_at?: Date;
}

class MarketplaceQuery extends Model<MarketplaceQueryAttributes> implements MarketplaceQueryAttributes {
  declare id: string;
  declare name: string;
  declare keywords: string[];
  declare category: string | null;
  declare min_budget: string | number | null;
  declare active: boolean;
  declare created_by: string | null;
  declare created_at: Date;
  declare updated_at: Date;
}

MarketplaceQuery.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    name: { type: DataTypes.TEXT, allowNull: false },
    keywords: { type: DataTypes.ARRAY(DataTypes.TEXT), allowNull: false, defaultValue: [] },
    category: { type: DataTypes.TEXT, allowNull: true },
    min_budget: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    created_by: { type: DataTypes.TEXT, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'marketplace_queries', timestamps: true, underscored: true },
);

export default MarketplaceQuery;
