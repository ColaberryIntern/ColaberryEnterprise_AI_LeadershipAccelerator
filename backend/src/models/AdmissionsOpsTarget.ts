import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * AdmissionsOpsTarget (AO5.2): one enrollment target as leadership set it. Append-only (every edit is a new row with
 * who and when). Columns match ensureAdmissionsOpsTargetsSchema.ts exactly (modelParity test).
 */
export interface AdmissionsOpsTargetAttributes {
  id?: string;
  label: string;
  target: number;
  starts_on: string;
  ends_on: string;
  assumed_rate: number | string;
  set_by: string;
  set_at?: Date;
  note?: string | null;
}

class AdmissionsOpsTarget extends Model<AdmissionsOpsTargetAttributes> implements AdmissionsOpsTargetAttributes {
  declare id: string;
  declare label: string;
  declare target: number;
  declare starts_on: string;
  declare ends_on: string;
  /** NUMERIC comes back from Postgres as a string; callers convert with Number(). */
  declare assumed_rate: number | string;
  declare set_by: string;
  declare set_at: Date;
  declare note: string | null;
}

AdmissionsOpsTarget.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    label: { type: DataTypes.STRING(80), allowNull: false },
    target: { type: DataTypes.INTEGER, allowNull: false },
    starts_on: { type: DataTypes.DATEONLY, allowNull: false },
    ends_on: { type: DataTypes.DATEONLY, allowNull: false },
    assumed_rate: { type: DataTypes.DECIMAL(5, 4), allowNull: false },
    set_by: { type: DataTypes.STRING(128), allowNull: false },
    set_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    note: { type: DataTypes.TEXT, allowNull: true },
  },
  { sequelize, tableName: 'admissions_ops_targets', timestamps: false },
);

export default AdmissionsOpsTarget;
