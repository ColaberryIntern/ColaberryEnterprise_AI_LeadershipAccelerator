import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * AdmissionsOpsAlert (AO5.1): one alert per (trigger, subject, day), from a deterministic evaluator. Columns match
 * ensureAdmissionsOpsAlertsSchema.ts exactly (modelParity test).
 */
export interface SystemChecked { system: string; state: 'ok' | 'stale' | 'down' | 'not_connected' }
export type AlertStatus = 'open' | 'resolved' | 'dismissed';

export interface AdmissionsOpsAlertAttributes {
  id?: string;
  trigger: string;
  section: string;
  subject_kind: 'student' | 'group';
  subject_ref: string;
  subject_label: string;
  alert_day: string;
  reason: string;
  systems_checked: SystemChecked[];
  status?: AlertStatus;
  assignee?: string | null;
  created_at?: Date;
}

class AdmissionsOpsAlert extends Model<AdmissionsOpsAlertAttributes> implements AdmissionsOpsAlertAttributes {
  declare id: string;
  declare trigger: string;
  declare section: string;
  declare subject_kind: 'student' | 'group';
  declare subject_ref: string;
  declare subject_label: string;
  declare alert_day: string;
  declare reason: string;
  declare systems_checked: SystemChecked[];
  declare status: AlertStatus;
  declare assignee: string | null;
  declare created_at: Date;
}

AdmissionsOpsAlert.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    trigger: { type: DataTypes.STRING(48), allowNull: false },
    section: { type: DataTypes.STRING(32), allowNull: false },
    subject_kind: { type: DataTypes.STRING(16), allowNull: false },
    subject_ref: { type: DataTypes.STRING(128), allowNull: false },
    subject_label: { type: DataTypes.STRING(200), allowNull: false },
    alert_day: { type: DataTypes.DATEONLY, allowNull: false },
    reason: { type: DataTypes.TEXT, allowNull: false },
    systems_checked: { type: DataTypes.JSONB, allowNull: false },
    status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'open' },
    assignee: { type: DataTypes.STRING(128), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'admissions_ops_alerts', timestamps: false },
);

export default AdmissionsOpsAlert;
