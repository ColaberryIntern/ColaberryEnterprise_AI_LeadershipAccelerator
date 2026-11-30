import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * AdmissionsOpsIdentityLink (AO3.3): one Enterprise student (the platform enrollment id) linked to one record in one
 * source system, with how it was matched. status: linked | needs_review | rejected. Columns match
 * ensureAdmissionsOpsIdentitySchema.ts exactly (modelParity test).
 */
export interface IdentityLinkAttributes {
  id?: string;
  enterprise_ref: string;
  system: string;
  system_id: string;
  match_method: 'email' | 'phone' | 'system_id' | 'name' | 'manual';
  confidence: 'high' | 'medium' | 'low';
  status: 'linked' | 'needs_review' | 'rejected';
  reason?: string | null;
  decided_by?: string | null;
  decided_at?: Date | null;
  created_at?: Date;
}

class AdmissionsOpsIdentityLink extends Model<IdentityLinkAttributes> implements IdentityLinkAttributes {
  declare id: string;
  declare enterprise_ref: string;
  declare system: string;
  declare system_id: string;
  declare match_method: 'email' | 'phone' | 'system_id' | 'name' | 'manual';
  declare confidence: 'high' | 'medium' | 'low';
  declare status: 'linked' | 'needs_review' | 'rejected';
  declare reason: string | null;
  declare decided_by: string | null;
  declare decided_at: Date | null;
  declare created_at: Date;
}

AdmissionsOpsIdentityLink.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    enterprise_ref: { type: DataTypes.STRING(64), allowNull: false },
    system: { type: DataTypes.STRING(32), allowNull: false },
    system_id: { type: DataTypes.STRING(128), allowNull: false },
    match_method: { type: DataTypes.STRING(16), allowNull: false },
    confidence: { type: DataTypes.STRING(8), allowNull: false },
    status: { type: DataTypes.STRING(16), allowNull: false },
    reason: { type: DataTypes.TEXT, allowNull: true },
    decided_by: { type: DataTypes.STRING(128), allowNull: true },
    decided_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'admissions_ops_identity_links', timestamps: false },
);

export default AdmissionsOpsIdentityLink;
