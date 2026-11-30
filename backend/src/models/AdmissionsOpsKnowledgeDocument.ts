import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * AdmissionsOpsKnowledgeDocument (AO5.4): one version of a policy, procedure, leadership decision or template. Never
 * edited; a change is a new version. Columns match ensureAdmissionsOpsKnowledgeSchema.ts exactly (modelParity test).
 */
export type KnowledgeKind = 'policy' | 'procedure' | 'decision' | 'template';
export type KnowledgeStatus = 'draft' | 'under_review' | 'approved' | 'retired';

export interface KnowledgeDocumentAttributes {
  id?: string;
  doc_key: string;
  kind: KnowledgeKind;
  title: string;
  area: string;
  version: number;
  effective_on: string;
  status: KnowledgeStatus;
  body: string;
  channel?: string | null;
  created_by: string;
  created_at?: Date;
}

class AdmissionsOpsKnowledgeDocument extends Model<KnowledgeDocumentAttributes> implements KnowledgeDocumentAttributes {
  declare id: string;
  declare doc_key: string;
  declare kind: KnowledgeKind;
  declare title: string;
  declare area: string;
  declare version: number;
  declare effective_on: string;
  declare status: KnowledgeStatus;
  declare body: string;
  declare channel: string | null;
  declare created_by: string;
  declare created_at: Date;
}

AdmissionsOpsKnowledgeDocument.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    doc_key: { type: DataTypes.STRING(64), allowNull: false },
    kind: { type: DataTypes.STRING(16), allowNull: false },
    title: { type: DataTypes.STRING(200), allowNull: false },
    area: { type: DataTypes.STRING(64), allowNull: false },
    version: { type: DataTypes.INTEGER, allowNull: false },
    effective_on: { type: DataTypes.DATEONLY, allowNull: false },
    status: { type: DataTypes.STRING(16), allowNull: false },
    body: { type: DataTypes.TEXT, allowNull: false },
    channel: { type: DataTypes.STRING(64), allowNull: true },
    created_by: { type: DataTypes.STRING(128), allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'admissions_ops_knowledge_documents', timestamps: false },
);

export default AdmissionsOpsKnowledgeDocument;
