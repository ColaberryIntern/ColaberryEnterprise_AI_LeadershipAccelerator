import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/** AdmissionsOpsAgentMode (AO9.1): the agent's mode for one person. Columns match ensureAdmissionsOpsGuideSchema.ts
 *  exactly (modelParity test). No row means Answer. */
export type AgentModeValue = 'answer' | 'guide';
export interface AgentModeAttributes { person: string; mode: AgentModeValue; run: number; set_by: string; updated_at?: Date }

class AdmissionsOpsAgentMode extends Model<AgentModeAttributes> implements AgentModeAttributes {
  declare person: string;
  declare mode: AgentModeValue;
  declare run: number;
  declare set_by: string;
  declare updated_at: Date;
}

AdmissionsOpsAgentMode.init(
  {
    person: { type: DataTypes.STRING(160), primaryKey: true },
    mode: { type: DataTypes.STRING(16), allowNull: false },
    run: { type: DataTypes.INTEGER, allowNull: false },
    set_by: { type: DataTypes.STRING(128), allowNull: false },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'admissions_ops_agent_modes', timestamps: false },
);

export default AdmissionsOpsAgentMode;
