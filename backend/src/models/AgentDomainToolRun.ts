/**
 * One run of a domain agent's tool, and who ran it (CC-20261203-q7dn). The table, its CHECK
 * constraints and why it exists are in `db/ensureAgentDomainToolRunSchema.ts`.
 */
import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

/** A person pressed Run, or software (the agent's runtime, a schedule) called the tool. */
export type ToolRunByKind = 'human' | 'machine';
export type ToolRunReviewVerdict = 'matches' | 'does_not_match';

export interface AgentDomainToolRunAttributes {
  id?: string;
  agent_id: string;
  tool_name: string;
  run_by_kind: ToolRunByKind;
  /** A human's email, or a machine's name (e.g. "agent_runtime:PlatformDomainAgent"). Never blank. */
  run_by_identity: string;
  /** Where it was run from, e.g. "agent_page_run_button". */
  surface: string;
  ok: boolean;
  duration_ms: number;
  result?: unknown;
  review_verdict?: ToolRunReviewVerdict | null;
  review_note?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: Date | null;
  /** The batch this run is part of (AgentDomainToolRunBatch); null for a run made on its own. */
  batch_id?: string | null;
  created_at?: Date;
}

class AgentDomainToolRun extends Model<AgentDomainToolRunAttributes> implements AgentDomainToolRunAttributes {
  declare id: string;
  declare agent_id: string;
  declare tool_name: string;
  declare run_by_kind: ToolRunByKind;
  declare run_by_identity: string;
  declare surface: string;
  declare ok: boolean;
  declare duration_ms: number;
  declare result: unknown;
  declare review_verdict: ToolRunReviewVerdict | null;
  declare review_note: string | null;
  declare reviewed_by: string | null;
  declare reviewed_at: Date | null;
  declare batch_id: string | null;
  declare created_at: Date;
}

AgentDomainToolRun.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    agent_id: { type: DataTypes.UUID, allowNull: false },
    tool_name: { type: DataTypes.TEXT, allowNull: false },
    run_by_kind: { type: DataTypes.TEXT, allowNull: false },
    run_by_identity: { type: DataTypes.TEXT, allowNull: false },
    surface: { type: DataTypes.TEXT, allowNull: false },
    ok: { type: DataTypes.BOOLEAN, allowNull: false },
    duration_ms: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    result: { type: DataTypes.JSONB, allowNull: true },
    review_verdict: { type: DataTypes.TEXT, allowNull: true },
    review_note: { type: DataTypes.TEXT, allowNull: true },
    reviewed_by: { type: DataTypes.TEXT, allowNull: true },
    reviewed_at: { type: DataTypes.DATE, allowNull: true },
    batch_id: { type: DataTypes.UUID, allowNull: true },
    created_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'agent_domain_tool_runs', timestamps: false, indexes: [{ fields: ['agent_id', 'tool_name', 'created_at'] }] },
);

export default AgentDomainToolRun;
