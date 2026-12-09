import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

export interface CapabilityAttributes {
  id?: string;
  project_id: string;
  name: string;
  description?: string;
  status?: string;
  priority?: string;
  sort_order?: number;
  source?: string;
  /**
   * Capability taxonomy. Drives queue task generation:
   *   'service'   — default; gets backend + frontend + verification tasks
   *   'page'      — frontend route; only gets ui_review + verification (no backend ask)
   *   'agent'     — runs as backend agent code; skip backend-build (agent IS the backend)
   *   'component' — UI widget/panel/tabs; doesn't have its own backend or page
   *
   * Backfilled 2026-05-18 from name patterns. New caps default 'service'.
   */
  kind?: 'service' | 'page' | 'agent' | 'component';
  // BPOS fields
  process_type?: string;
  autonomy_level?: string;
  // `| null` as well as optional: the columns are nullable with no default,
  // and null is a meaningful value here meaning NOT ASSESSED, distinct from 0.
  confidence_score?: number | null;
  success_rate?: number | null;
  failure_rate?: number | null;
  approval_dependency_pct?: number | null;
  linked_agents?: string[];
  linked_backend_services?: string[];
  linked_frontend_components?: string[];
  strength_scores?: Record<string, number>;
  hitl_config?: Record<string, any>;
  autonomy_history?: any[];
  last_evaluated_at?: Date;
  lifecycle_status?: string;
  last_execution?: Record<string, any>;
  execution_profile?: string;
  strategy_template?: string;
  mode_override?: string;
  applicability_status?: string;
  department_id?: string;
  modes?: string[];
  frontend_route?: string;
  ui_element_map?: Record<string, any>;
  backend_context?: Record<string, any>;
  /**
   * User-asserted state for this BP. Authoritative.
   *   'in_progress' (default) — system continues to recommend next steps from heuristics.
   *   'verified'              — user clicked Mark Verified after Claude Code reported
   *                             Status: COMPLETE and tests passed. All recommendation
   *                             surfaces treat this BP as done.
   *   'archived'              — hidden from active recommendations and the grid.
   *                             Used for synthetic/Uncategorized buckets the user
   *                             doesn't want to see.
   */
  user_status?: 'in_progress' | 'verified' | 'archived';
  user_status_set_at?: Date | null;
  user_status_set_by?: string | null;
  /**
   * Persisted agent-role classification (2026-05-20, Tier-3 A+E).
   * Populated at brownfield-discovery scan time so the engine refresh
   * can read role evidence without per-refresh GitHub API calls
   * (which silently degrade when rate-limited or token-less).
   *
   * Shape:
   *   detected:        roles found across linked_agents files
   *   files_inspected: how many agent files content was actually read
   *   classified_at:   ISO timestamp of last classification
   *   agent_paths:     snapshot of linked_agents at classification time
   *                    (lets the engine detect drift and re-classify)
   *
   * Stale if classified_at > 7 days ago. Engine surfaces staleness
   * in task descriptions so the operator knows when data is degraded.
   */
  agent_roles_cache?: {
    detected: Array<'monitor' | 'alert' | 'follow_up' | 'core'>;
    files_inspected: number;
    classified_at: string;
    agent_paths: string[];
  } | null;
  /**
   * frontend_calls_capability_ids — populated by frontendCallGraphScanner
   * (2026-05-20). Each cap whose frontend components import / call API
   * endpoints owned by another cap's backend gets the downstream cap IDs
   * listed here. Powers the "uses: Lead Scoring +2" chip on page rows and
   * the inverse "used by" chip on backend rows (derived client-side).
   *
   * Empty array = no outgoing calls detected (or no frontend files).
   * Refresh via scripts/runFrontendCallGraph.js.
   */
  frontend_calls_capability_ids?: string[] | null;
}

class Capability extends Model<CapabilityAttributes> implements CapabilityAttributes {
  declare id: string;
  declare project_id: string;
  declare name: string;
  declare description: string;
  declare status: string;
  declare priority: string;
  declare sort_order: number;
  declare source: string;
  declare kind: 'service' | 'page' | 'agent' | 'component';
  declare process_type: string;
  declare autonomy_level: string;
  // Nullable on purpose, and now typed to say so. The columns are
  // `allowNull: true` with no default, and in production every row is null
  // because the only writer has never completed a run. These were declared as
  // plain `number`, so the compiler could not see a single unguarded read and
  // `(x || 0) * 100` quietly rendered "0%" where the truth was "unknown".
  // NULL MEANS NOT ASSESSED. It does not mean zero. Render it as absent.
  declare confidence_score: number | null;
  declare success_rate: number | null;
  declare failure_rate: number | null;
  declare approval_dependency_pct: number | null;
  declare linked_agents: string[];
  declare linked_backend_services: string[];
  declare linked_frontend_components: string[];
  declare strength_scores: Record<string, number>;
  declare hitl_config: Record<string, any>;
  declare autonomy_history: any[];
  declare last_evaluated_at: Date;
  declare lifecycle_status: string;
  declare frontend_route: string;
  declare user_status: 'in_progress' | 'verified' | 'archived';
  declare user_status_set_at: Date | null;
  declare user_status_set_by: string | null;
}

Capability.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    project_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'projects', key: 'id' } },
    name: { type: DataTypes.STRING(255), allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: true },
    status: { type: DataTypes.STRING(30), defaultValue: 'active' },
    priority: { type: DataTypes.STRING(20), defaultValue: 'medium' },
    sort_order: { type: DataTypes.INTEGER, defaultValue: 0 },
    source: { type: DataTypes.STRING(30), defaultValue: 'parsed' },
    kind: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'service' },
    // BPOS fields
    process_type: { type: DataTypes.STRING(30), defaultValue: 'student_project' },
    autonomy_level: { type: DataTypes.STRING(30), defaultValue: 'manual' },
    confidence_score: { type: DataTypes.FLOAT, allowNull: true },
    success_rate: { type: DataTypes.FLOAT, allowNull: true },
    failure_rate: { type: DataTypes.FLOAT, allowNull: true },
    approval_dependency_pct: { type: DataTypes.FLOAT, allowNull: true },
    linked_agents: { type: DataTypes.JSONB, defaultValue: [] },
    linked_backend_services: { type: DataTypes.JSONB, defaultValue: [] },
    linked_frontend_components: { type: DataTypes.JSONB, defaultValue: [] },
    strength_scores: { type: DataTypes.JSONB, allowNull: true },
    hitl_config: { type: DataTypes.JSONB, allowNull: true },
    lifecycle_status: { type: DataTypes.STRING(20), defaultValue: 'active' },
    last_execution: { type: DataTypes.JSONB, allowNull: true },
    autonomy_history: { type: DataTypes.JSONB, defaultValue: [] },
    last_evaluated_at: { type: DataTypes.DATE, allowNull: true },
    execution_profile: { type: DataTypes.STRING(20), defaultValue: 'production' },
    strategy_template: { type: DataTypes.STRING(30), defaultValue: 'default' },
    mode_override: { type: DataTypes.STRING(20), allowNull: true },
    applicability_status: { type: DataTypes.STRING(20), defaultValue: 'active' },
    department_id: { type: DataTypes.UUID, allowNull: true, references: { model: 'departments', key: 'id' } },
    modes: { type: DataTypes.JSONB, allowNull: true, defaultValue: null },  // null = all modes; ['mvp','production'] = only those
    frontend_route: { type: DataTypes.STRING(200), allowNull: true },  // e.g. "/admin/campaigns"
    ui_element_map: { type: DataTypes.JSONB, allowNull: true },  // cached page element structure
    backend_context: { type: DataTypes.JSONB, allowNull: true },  // cached backend stack: routes, models, agents
    // Canonical user-asserted state — see CapabilityAttributes.user_status doc above.
    // sequelize.sync({ alter: true }) on startup will create this column.
    user_status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'in_progress' },
    user_status_set_at: { type: DataTypes.DATE, allowNull: true },
    user_status_set_by: { type: DataTypes.STRING(255), allowNull: true },
    // Tier-3 A+E (2026-05-20): persisted agent-role classification.
    // See CapabilityAttributes.agent_roles_cache doc above. JSONB so
    // shape can evolve without further migrations.
    agent_roles_cache: { type: DataTypes.JSONB, allowNull: true, defaultValue: null },
    // FE→BE call graph (2026-05-20). Populated by frontendCallGraphScanner.
    frontend_calls_capability_ids: { type: DataTypes.JSONB, allowNull: true, defaultValue: null },
  },
  {
    sequelize, tableName: 'capabilities', timestamps: true, underscored: true,
    indexes: [{ fields: ['project_id'] }, { fields: ['project_id', 'name'], unique: true }],
  }
);

export default Capability;
