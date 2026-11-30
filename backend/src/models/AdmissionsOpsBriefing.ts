import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/** AdmissionsOpsBriefing (AO8.3): one morning briefing per Central day and recipient. Columns match
 *  ensureAdmissionsOpsBriefingSchema.ts exactly (modelParity test). */
export interface BriefingAttributes { id?: string; brief_key: string; brief_day: string; recipient: string; body: unknown; created_at?: Date }

class AdmissionsOpsBriefing extends Model<BriefingAttributes> implements BriefingAttributes {
  declare id: string;
  declare brief_key: string;
  declare brief_day: string;
  declare recipient: string;
  declare body: unknown;
  declare created_at: Date;
}

AdmissionsOpsBriefing.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    brief_key: { type: DataTypes.STRING(200), allowNull: false },
    brief_day: { type: DataTypes.DATEONLY, allowNull: false },
    recipient: { type: DataTypes.STRING(160), allowNull: false },
    body: { type: DataTypes.JSONB, allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'admissions_ops_briefings', timestamps: false },
);

export default AdmissionsOpsBriefing;
