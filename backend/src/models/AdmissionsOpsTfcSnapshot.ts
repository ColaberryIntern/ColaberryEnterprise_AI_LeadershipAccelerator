import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * AdmissionsOpsTfcSnapshot (AO6.4): one uploaded, validated TFC export. Never edited. Columns match
 * ensureAdmissionsOpsTfcSchema.ts exactly (modelParity test). rows is validated again on every read (tfcStore).
 */
export interface TfcSnapshotAttributes {
  id?: string;
  content_hash: string;
  file_name: string;
  as_of: string;
  row_count: number;
  rows: unknown;
  uploaded_by: string;
  created_at?: Date;
}

class AdmissionsOpsTfcSnapshot extends Model<TfcSnapshotAttributes> implements TfcSnapshotAttributes {
  declare id: string;
  declare content_hash: string;
  declare file_name: string;
  declare as_of: string;
  declare row_count: number;
  declare rows: unknown;
  declare uploaded_by: string;
  declare created_at: Date;
}

AdmissionsOpsTfcSnapshot.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    content_hash: { type: DataTypes.STRING(64), allowNull: false },
    file_name: { type: DataTypes.STRING(200), allowNull: false },
    as_of: { type: DataTypes.DATEONLY, allowNull: false },
    row_count: { type: DataTypes.INTEGER, allowNull: false },
    rows: { type: DataTypes.JSONB, allowNull: false },
    uploaded_by: { type: DataTypes.STRING(128), allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'admissions_ops_tfc_snapshots', timestamps: false },
);

export default AdmissionsOpsTfcSnapshot;
