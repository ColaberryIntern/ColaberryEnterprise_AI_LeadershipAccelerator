import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * AdmissionsOpsComplianceDocument (AO7.3): one document a student's funding needs and where it stands. Opened only by
 * named compliance staff. Columns match ensureAdmissionsOpsComplianceSchema.ts exactly (modelParity test).
 */
export type ComplianceDocState = 'missing' | 'requested' | 'received';

export interface ComplianceDocumentAttributes {
  id?: string;
  doc_key: string;
  enrollment_id: string;
  kind: string;
  period?: string | null;
  state: ComplianceDocState;
  note?: string | null;
  updated_by: string;
  created_at?: Date;
  updated_at?: Date;
}

class AdmissionsOpsComplianceDocument extends Model<ComplianceDocumentAttributes> implements ComplianceDocumentAttributes {
  declare id: string;
  declare doc_key: string;
  declare enrollment_id: string;
  declare kind: string;
  declare period: string | null;
  declare state: ComplianceDocState;
  declare note: string | null;
  declare updated_by: string;
  declare created_at: Date;
  declare updated_at: Date;
}

AdmissionsOpsComplianceDocument.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    doc_key: { type: DataTypes.STRING(64), allowNull: false },
    enrollment_id: { type: DataTypes.UUID, allowNull: false },
    kind: { type: DataTypes.STRING(40), allowNull: false },
    period: { type: DataTypes.STRING(20), allowNull: true },
    state: { type: DataTypes.STRING(16), allowNull: false },
    note: { type: DataTypes.TEXT, allowNull: true },
    updated_by: { type: DataTypes.STRING(128), allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'admissions_ops_compliance_documents', timestamps: false },
);

export default AdmissionsOpsComplianceDocument;
