import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';
import type { SystemChecked } from './AdmissionsOpsAlert';

/**
 * AdmissionsOpsAlertRun (AO5.1): how each trigger's latest run on a day ended. outcome: ok | suppressed (a source it
 * needs was down, so it raised nothing rather than guess) | needs_system (a system it needs is not connected yet).
 * Primary key (trigger, run_day); upserted. Columns match ensureAdmissionsOpsAlertsSchema.ts (modelParity test).
 */
export type RunOutcome = 'ok' | 'suppressed' | 'needs_system';

export interface AdmissionsOpsAlertRunAttributes {
  trigger: string;
  run_day: string;
  outcome: RunOutcome;
  detail: string | null;
  systems_checked: SystemChecked[];
  alerts_found: number;
  ran_at: Date;
}

class AdmissionsOpsAlertRun extends Model<AdmissionsOpsAlertRunAttributes> implements AdmissionsOpsAlertRunAttributes {
  declare trigger: string;
  declare run_day: string;
  declare outcome: RunOutcome;
  declare detail: string | null;
  declare systems_checked: SystemChecked[];
  declare alerts_found: number;
  declare ran_at: Date;
}

AdmissionsOpsAlertRun.init(
  {
    trigger: { type: DataTypes.STRING(48), allowNull: false, primaryKey: true },
    run_day: { type: DataTypes.DATEONLY, allowNull: false, primaryKey: true },
    outcome: { type: DataTypes.STRING(16), allowNull: false },
    detail: { type: DataTypes.TEXT, allowNull: true },
    systems_checked: { type: DataTypes.JSONB, allowNull: false },
    alerts_found: { type: DataTypes.INTEGER, allowNull: false },
    ran_at: { type: DataTypes.DATE, allowNull: false },
  },
  { sequelize, tableName: 'admissions_ops_alert_runs', timestamps: false },
);

export default AdmissionsOpsAlertRun;
