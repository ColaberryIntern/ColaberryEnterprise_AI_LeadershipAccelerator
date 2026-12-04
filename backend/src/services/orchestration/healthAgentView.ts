/**
 * healthAgentView: the read-only data behind GET /api/admin/orchestration/health-agent.
 *
 * Change request 64c609ba (Quincy Nkwain Ninying, approved): view-only access to the
 * Orchestration Health agent's registry row, last run, recent errors and activity log, plus
 * the snapshot history he needs for step 2 of orchestration_health_watch. "Must never include:
 * enable, disable, run now, or any edit."
 *
 * READ-ONLY BY CONSTRUCTION. Every call here is a findAll/findOne. The registry row is returned
 * as an explicit allow-list of columns rather than the whole model: `config`, `system_prompt`,
 * `tools_granted` and the ABAC override fields are agent configuration, not run status, and the
 * section key this serves is a viewing grant.
 *
 * Failure modes: a DB error propagates to the route, which returns 500 with a stable
 * error_class and logs it. An agent row that does not exist returns `agent: null` and empty
 * lists rather than a 404, so the page can still show the snapshot history.
 */
import { Op } from 'sequelize';
import AiAgent from '../../models/AiAgent';
import AiAgentActivityLog from '../../models/AiAgentActivityLog';
import OrchestrationHealth from '../../models/OrchestrationHealth';
import { summarizeHealthHistory, type HistorySummary } from './healthHistorySummary';

export const HEALTH_AGENT_NAME = 'OrchestrationHealthAgent';
export const HISTORY_WINDOW_HOURS = 24;
export const ACTIVITY_LIMIT = 25;
export const ERROR_LIMIT = 10;

/** The registry columns a viewer sees. Anything not listed here is never sent. */
export const REGISTRY_FIELDS = [
  'id', 'agent_name', 'agent_type', 'status', 'enabled', 'category', 'module', 'source_file',
  'trigger_type', 'schedule', 'description', 'last_run_at', 'run_count', 'avg_duration_ms',
  'error_count', 'last_error', 'last_error_at', 'created_at', 'updated_at',
] as const;

const ACTIVITY_FIELDS = ['id', 'action', 'result', 'reason', 'duration_ms', 'created_at'] as const;

export interface HealthAgentView {
  agent: Record<string, unknown> | null;
  activity: Array<Record<string, unknown>>;
  recent_errors: Array<Record<string, unknown>>;
  latest_component_scores: Record<string, number>;
  history: HistorySummary;
  series: Array<{ scan_timestamp: string; status: string; health_score: number | null }>;
}

export async function loadHealthAgentView(now: Date = new Date()): Promise<HealthAgentView> {
  const since = new Date(now.getTime() - HISTORY_WINDOW_HOURS * 3_600_000);

  const [agent, snapshots] = await Promise.all([
    AiAgent.findOne({ where: { agent_name: HEALTH_AGENT_NAME }, attributes: [...REGISTRY_FIELDS] }),
    OrchestrationHealth.findAll({
      where: { scan_timestamp: { [Op.gte]: since } },
      attributes: ['scan_timestamp', 'status', 'health_score', 'component_scores'],
      order: [['scan_timestamp', 'ASC']],
    }),
  ]);

  let activity: AiAgentActivityLog[] = [];
  let errors: AiAgentActivityLog[] = [];
  if (agent) {
    [activity, errors] = await Promise.all([
      AiAgentActivityLog.findAll({
        where: { agent_id: agent.id },
        attributes: [...ACTIVITY_FIELDS],
        order: [['created_at', 'DESC']],
        limit: ACTIVITY_LIMIT,
      }),
      AiAgentActivityLog.findAll({
        where: { agent_id: agent.id, result: 'failed' },
        attributes: [...ACTIVITY_FIELDS, 'stack_trace'],
        order: [['created_at', 'DESC']],
        limit: ERROR_LIMIT,
      }),
    ]);
  }

  const points = snapshots.map((s) => ({
    scan_timestamp: s.scan_timestamp,
    status: s.status,
    health_score: s.health_score,
  }));
  const last = snapshots[snapshots.length - 1];

  return {
    // Spread into plain object literals: the models' attribute interfaces have no index
    // signature, so they are not directly assignable to Record<string, unknown>.
    agent: agent ? { ...agent.get({ plain: true }) } : null,
    activity: activity.map((a) => ({ ...a.get({ plain: true }) })),
    recent_errors: errors.map((e) => ({ ...e.get({ plain: true }) })),
    latest_component_scores: last?.component_scores ?? {},
    history: summarizeHealthHistory(points, now, HISTORY_WINDOW_HOURS),
    series: points.map((p) => ({
      scan_timestamp: new Date(p.scan_timestamp).toISOString(),
      status: p.status,
      health_score: p.health_score,
    })),
  };
}
