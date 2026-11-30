import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * AdmissionsOpsSavedView (AO4.1): one person's named filter set on an Admissions & Ops screen. `filters` is validated
 * against ViewFilters (services/admissionsOps/students/studentsSchema.ts) before it is written and again when read.
 * Columns match ensureAdmissionsOpsSavedViewsSchema.ts exactly (modelParity test).
 */
export interface SavedViewAttributes {
  id?: string;
  owner: string;
  screen: string;
  name: string;
  filters: Record<string, unknown>;
  created_at?: Date;
  updated_at?: Date;
}

class AdmissionsOpsSavedView extends Model<SavedViewAttributes> implements SavedViewAttributes {
  declare id: string;
  declare owner: string;
  declare screen: string;
  declare name: string;
  declare filters: Record<string, unknown>;
  declare created_at: Date;
  declare updated_at: Date;
}

AdmissionsOpsSavedView.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    owner: { type: DataTypes.STRING(255), allowNull: false },
    screen: { type: DataTypes.STRING(32), allowNull: false },
    name: { type: DataTypes.STRING(80), allowNull: false },
    filters: { type: DataTypes.JSONB, allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'admissions_ops_saved_views', timestamps: false },
);

export default AdmissionsOpsSavedView;
