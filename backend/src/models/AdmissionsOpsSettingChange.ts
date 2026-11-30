import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/** AdmissionsOpsSettingChange (AO8.3): one append-only audit row per settings save. Columns match
 *  ensureAdmissionsOpsBriefingSchema.ts exactly (modelParity test). */
export interface SettingChangeAttributes { id?: string; setting: string; old_value: unknown; new_value: unknown; changed_by: string; changed_at?: Date }

class AdmissionsOpsSettingChange extends Model<SettingChangeAttributes> implements SettingChangeAttributes {
  declare id: string;
  declare setting: string;
  declare old_value: unknown;
  declare new_value: unknown;
  declare changed_by: string;
  declare changed_at: Date;
}

AdmissionsOpsSettingChange.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    setting: { type: DataTypes.STRING(80), allowNull: false },
    old_value: { type: DataTypes.JSONB, allowNull: true },
    new_value: { type: DataTypes.JSONB, allowNull: true },
    changed_by: { type: DataTypes.STRING(128), allowNull: false },
    changed_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'admissions_ops_setting_changes', timestamps: false },
);

export default AdmissionsOpsSettingChange;
