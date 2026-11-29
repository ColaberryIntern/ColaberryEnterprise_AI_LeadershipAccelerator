import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * AdmissionsOpsSavedFinding (AO5.4): an investigation's conclusion and open questions, attached to a student, so the
 * same account is not investigated twice. UNIQUE finding_key (the student plus the conclusion). Columns match
 * ensureAdmissionsOpsKnowledgeSchema.ts exactly (modelParity test).
 */
export interface SavedFindingAttributes {
  id?: string;
  finding_key: string;
  enterprise_ref: string;
  subject_label: string;
  conclusion: string;
  open_questions: string[];
  created_by: string;
  created_at?: Date;
}

class AdmissionsOpsSavedFinding extends Model<SavedFindingAttributes> implements SavedFindingAttributes {
  declare id: string;
  declare finding_key: string;
  declare enterprise_ref: string;
  declare subject_label: string;
  declare conclusion: string;
  declare open_questions: string[];
  declare created_by: string;
  declare created_at: Date;
}

AdmissionsOpsSavedFinding.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    finding_key: { type: DataTypes.STRING(64), allowNull: false, unique: true },
    enterprise_ref: { type: DataTypes.STRING(64), allowNull: false },
    subject_label: { type: DataTypes.STRING(200), allowNull: false },
    conclusion: { type: DataTypes.TEXT, allowNull: false },
    open_questions: { type: DataTypes.JSONB, allowNull: false },
    created_by: { type: DataTypes.STRING(128), allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'admissions_ops_saved_findings', timestamps: false },
);

export default AdmissionsOpsSavedFinding;
