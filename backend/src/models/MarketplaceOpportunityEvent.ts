import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * One status transition of a marketplace opportunity (Marketplace Intake MK1.2, CC-20261206-ab28): from, to, who
 * (actor_kind 'person' with an email, or 'system' with a job name) and when. Append-only; the efficiency metrics
 * (MK3.3) read their timestamps from here. Schema: db/ensureMarketplaceSchema.ts.
 */
export interface MarketplaceOpportunityEventAttributes {
  id?: string;
  opportunity_id: string;
  from_status?: string | null;
  to_status: string;
  actor_kind: string;
  actor: string;
  note?: string | null;
  transition_key: string;
  created_at?: Date;
}

class MarketplaceOpportunityEvent extends Model<MarketplaceOpportunityEventAttributes> implements MarketplaceOpportunityEventAttributes {
  declare id: string;
  declare opportunity_id: string;
  declare from_status: string | null;
  declare to_status: string;
  declare actor_kind: string;
  declare actor: string;
  declare note: string | null;
  declare transition_key: string;
  declare created_at: Date;
}

MarketplaceOpportunityEvent.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    opportunity_id: { type: DataTypes.UUID, allowNull: false },
    from_status: { type: DataTypes.TEXT, allowNull: true },
    to_status: { type: DataTypes.TEXT, allowNull: false },
    actor_kind: { type: DataTypes.TEXT, allowNull: false },
    actor: { type: DataTypes.TEXT, allowNull: false },
    note: { type: DataTypes.TEXT, allowNull: true },
    transition_key: { type: DataTypes.TEXT, allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'marketplace_opportunity_events', timestamps: true, createdAt: 'created_at', updatedAt: false, underscored: true },
);

export default MarketplaceOpportunityEvent;
