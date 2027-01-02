/**
 * One task's worth of tool runs, made by the agent's software in one go and signed off once. The table
 * and its CHECKs are in `db/ensureAgentDomainToolRunSchema.ts`.
 */
import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';
import type { ToolRunReviewVerdict } from './AgentDomainToolRun';

export type ToolRunBatchStatus = 'running' | 'complete' | 'failed';

export interface AgentDomainToolRunBatchAttributes {
  id?: string;
  agent_id: string;
  tool_name: string;
  /** The step 4 story this batch is evidence for. */
  task_id: string;
  source_commit: string;
  status: ToolRunBatchStatus;
  /** The person who asked for it. The runs themselves are recorded as the machine's. */
  started_by: string;
  planned_runs: number;
  report?: unknown;
  failure_class?: string | null;
  review_verdict?: ToolRunReviewVerdict | null;
  review_note?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: Date | null;
  created_at?: Date;
  finished_at?: Date | null;
}

class AgentDomainToolRunBatch extends Model<AgentDomainToolRunBatchAttributes> implements AgentDomainToolRunBatchAttributes {
  declare id: string;
  declare agent_id: string;
  declare tool_name: string;
  declare task_id: string;
  declare source_commit: string;
  declare status: ToolRunBatchStatus;
  declare started_by: string;
  declare planned_runs: number;
  declare report: unknown;
  declare failure_class: string | null;
  declare review_verdict: ToolRunReviewVerdict | null;
  declare review_note: string | null;
  declare reviewed_by: string | null;
  declare reviewed_at: Date | null;
  declare created_at: Date;
  declare finished_at: Date | null;
}

AgentDomainToolRunBatch.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    agent_id: { type: DataTypes.UUID, allowNull: false },
    tool_name: { type: DataTypes.TEXT, allowNull: false },
    task_id: { type: DataTypes.TEXT, allowNull: false },
    source_commit: { type: DataTypes.TEXT, allowNull: false },
    status: { type: DataTypes.TEXT, allowNull: false },
    started_by: { type: DataTypes.TEXT, allowNull: false },
    planned_runs: { type: DataTypes.INTEGER, allowNull: false },
    report: { type: DataTypes.JSONB, allowNull: true },
    failure_class: { type: DataTypes.TEXT, allowNull: true },
    review_verdict: { type: DataTypes.TEXT, allowNull: true },
    review_note: { type: DataTypes.TEXT, allowNull: true },
    reviewed_by: { type: DataTypes.TEXT, allowNull: true },
    reviewed_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
    finished_at: { type: DataTypes.DATE, allowNull: true },
  },
  { sequelize, tableName: 'agent_domain_tool_run_batches', timestamps: false },
);

export default AgentDomainToolRunBatch;
