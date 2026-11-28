import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * AdmissionsOpsSourceSyncState (AO3.1): one row per source system, the source of every freshness label in the
 * Admissions & Ops workspace. Columns match ensureAdmissionsOpsSourceSchema.ts exactly (modelParity test).
 */
export interface SourceSyncStateAttributes {
  system: string;
  connection: 'live' | 'fixture';
  status: 'ok' | 'stale' | 'down' | 'not_connected';
  last_success_at?: Date | null;
  last_attempt_at: Date;
  last_error_class?: string | null;
  last_error?: string | null;
  updated_at?: Date;
}

class AdmissionsOpsSourceSyncState extends Model<SourceSyncStateAttributes> implements SourceSyncStateAttributes {
  declare system: string;
  declare connection: 'live' | 'fixture';
  declare status: 'ok' | 'stale' | 'down' | 'not_connected';
  declare last_success_at: Date | null;
  declare last_attempt_at: Date;
  declare last_error_class: string | null;
  declare last_error: string | null;
  declare updated_at: Date;
}

AdmissionsOpsSourceSyncState.init(
  {
    system: { type: DataTypes.STRING(32), primaryKey: true },
    connection: { type: DataTypes.STRING(16), allowNull: false },
    status: { type: DataTypes.STRING(16), allowNull: false },
    last_success_at: { type: DataTypes.DATE, allowNull: true },
    last_attempt_at: { type: DataTypes.DATE, allowNull: false },
    last_error_class: { type: DataTypes.STRING(32), allowNull: true },
    last_error: { type: DataTypes.TEXT, allowNull: true },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'admissions_ops_source_sync_state', timestamps: false },
);

export default AdmissionsOpsSourceSyncState;
