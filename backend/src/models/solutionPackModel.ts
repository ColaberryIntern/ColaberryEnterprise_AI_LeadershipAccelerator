import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * Solution Packs (SP1.1, SP1.2). Columns must match the solution_packs and solution_pack_demos CREATEs in
 * db/ensureSynapseConnectSchema.ts EXACTLY; db/__tests__/ensureSynapseConnectSchema.test.ts enforces it. The tables
 * are created by the ensure, never by sync. `content` and `settings` are typed loosely here on purpose:
 * services/solutionPacks/packSchema.ts and packDemoSettings.ts are the contracts, and the stores parse every row.
 */
const stamps = {
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
};
const opts = (tableName: string) => ({ sequelize, tableName, timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

export class SolutionPack extends Model {
  declare id: string;
  declare slug: string;
  declare industry: string;
  declare status: 'draft' | 'live';
  declare content: unknown;
  declare created_at: Date;
  declare updated_at: Date;
}

SolutionPack.init({
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  slug: { type: DataTypes.STRING(80), allowNull: false },
  industry: { type: DataTypes.STRING(80), allowNull: false },
  status: { type: DataTypes.STRING(8), allowNull: false, defaultValue: 'draft' },
  content: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
  ...stamps,
}, opts('solution_packs'));

export class SolutionPackDemo extends Model {
  declare id: string;
  declare session_id: string;
  declare pack_slug: string;
  declare settings: unknown;
  declare site_key: string | null;
  declare site_text: string | null;
  declare site_status: 'read' | 'cached' | 'failed' | 'skipped' | 'none';
  declare created_at: Date;
  declare updated_at: Date;
}

SolutionPackDemo.init({
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  session_id: { type: DataTypes.UUID, allowNull: false },
  pack_slug: { type: DataTypes.STRING(80), allowNull: false },
  settings: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
  site_key: { type: DataTypes.STRING(255), allowNull: true },
  site_text: { type: DataTypes.TEXT, allowNull: true },
  site_status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'none' },
  ...stamps,
}, opts('solution_pack_demos'));
