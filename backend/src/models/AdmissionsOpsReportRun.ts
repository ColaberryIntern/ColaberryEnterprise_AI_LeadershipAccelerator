import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * AdmissionsOpsReportRun (AO8.1): one built report for one period. Columns match ensureAdmissionsOpsReportsSchema.ts
 * exactly (modelParity test). figures is validated on read (reportStore).
 */
export type ReportRunStatus = 'built' | 'needs_system' | 'approved' | 'held';

export interface ReportRunAttributes {
  id?: string;
  run_key: string;
  report: string;
  period_key: string;
  period_start: string;
  period_end: string;
  status: ReportRunStatus;
  figures: unknown;
  built_by: string;
  built_at?: Date;
  approved_by?: string | null;
  approved_at?: Date | null;
  created_at?: Date;
}

class AdmissionsOpsReportRun extends Model<ReportRunAttributes> implements ReportRunAttributes {
  declare id: string;
  declare run_key: string;
  declare report: string;
  declare period_key: string;
  declare period_start: string;
  declare period_end: string;
  declare status: ReportRunStatus;
  declare figures: unknown;
  declare built_by: string;
  declare built_at: Date;
  declare approved_by: string | null;
  declare approved_at: Date | null;
  declare created_at: Date;
}

AdmissionsOpsReportRun.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    run_key: { type: DataTypes.STRING(80), allowNull: false },
    report: { type: DataTypes.STRING(40), allowNull: false },
    period_key: { type: DataTypes.STRING(16), allowNull: false },
    period_start: { type: DataTypes.DATEONLY, allowNull: false },
    period_end: { type: DataTypes.DATEONLY, allowNull: false },
    status: { type: DataTypes.STRING(16), allowNull: false },
    figures: { type: DataTypes.JSONB, allowNull: false },
    built_by: { type: DataTypes.STRING(128), allowNull: false },
    built_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    approved_by: { type: DataTypes.STRING(128), allowNull: true },
    approved_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'admissions_ops_report_runs', timestamps: false },
);

export default AdmissionsOpsReportRun;
