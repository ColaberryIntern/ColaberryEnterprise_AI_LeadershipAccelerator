import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * AdmissionsOpsAgencyRequest (AO7.3): one workforce-agency request with its received and due dates (Central DATEs).
 * Columns match ensureAdmissionsOpsComplianceSchema.ts exactly (modelParity test).
 */
export type AgencyRequestStatus = 'open' | 'waiting_on_student' | 'letter_drafted' | 'sent' | 'closed';

export interface AgencyRequestAttributes {
  id?: string;
  request_key: string;
  agency: string;
  enrollment_id?: string | null;
  subject_label: string;
  asked: string;
  received_on: string;
  due_on: string;
  status: AgencyRequestStatus;
  created_by: string;
  updated_by: string;
  created_at?: Date;
  updated_at?: Date;
}

class AdmissionsOpsAgencyRequest extends Model<AgencyRequestAttributes> implements AgencyRequestAttributes {
  declare id: string;
  declare request_key: string;
  declare agency: string;
  declare enrollment_id: string | null;
  declare subject_label: string;
  declare asked: string;
  declare received_on: string;
  declare due_on: string;
  declare status: AgencyRequestStatus;
  declare created_by: string;
  declare updated_by: string;
  declare created_at: Date;
  declare updated_at: Date;
}

AdmissionsOpsAgencyRequest.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    request_key: { type: DataTypes.STRING(64), allowNull: false },
    agency: { type: DataTypes.STRING(120), allowNull: false },
    enrollment_id: { type: DataTypes.UUID, allowNull: true },
    subject_label: { type: DataTypes.STRING(200), allowNull: false },
    asked: { type: DataTypes.TEXT, allowNull: false },
    received_on: { type: DataTypes.DATEONLY, allowNull: false },
    due_on: { type: DataTypes.DATEONLY, allowNull: false },
    status: { type: DataTypes.STRING(24), allowNull: false },
    created_by: { type: DataTypes.STRING(128), allowNull: false },
    updated_by: { type: DataTypes.STRING(128), allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'admissions_ops_agency_requests', timestamps: false },
);

export default AdmissionsOpsAgencyRequest;
