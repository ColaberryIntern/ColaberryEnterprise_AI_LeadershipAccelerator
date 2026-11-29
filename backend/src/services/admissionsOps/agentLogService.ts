/**
 * Reading the agent audit log and the caller's session (AO4.3). Read only; the log itself is append-only (AO2.3).
 *
 *   readLog(filters)   newest first, filterable by actor, outcome, action, screen, who it acted for, and since when;
 *                      at most 200 rows a call. Parameters are bound (Sequelize where), never interpolated.
 *   sessionFor(caller) the mode, who the caller is acting for, and which levels run, go to Approvals, or may be decided.
 *                      Built from the token only, so nothing a client sends can widen it.
 */
import { Op, type WhereOptions } from 'sequelize';
import { z } from 'zod';
import AdmissionsOpsAgentLog, { type AdmissionsOpsAgentLogAttributes } from '../../models/AdmissionsOpsAgentLog';
import { decideAllowed } from './intentPolicy';
import { CURRENT_MODE, type Caller } from './intentService';

export const LogFilters = z.object({
  actor: z.enum(['agent', 'person']).optional(),
  outcome: z.enum(['done', 'drafted', 'sent_to_approval', 'refused', 'failed']).optional(),
  action: z.string().regex(/^[a-zA-Z0-9]+\.[a-zA-Z0-9]+$/).optional(),
  screen: z.string().regex(/^[a-zA-Z0-9]{1,32}$/).optional(),
  on_behalf_of: z.string().trim().min(1).max(128).optional(),
  since: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}).strict();
export type LogFilters = z.infer<typeof LogFilters>;

export interface LogRow {
  id: string; request_id: string; created_at: string; actor_kind: string; agent_id: string | null; on_behalf_of: string;
  mode: string; intent_type: string; screen: string | null; action: string | null; level: number | null;
  params: Record<string, unknown>; sources_read: Array<{ system: string; ref: string }>; outcome: string; reason: string | null; approval_id: string | null;
}

export async function readLog(f: LogFilters): Promise<LogRow[]> {
  const where: Record<string, unknown> = {};
  if (f.actor) where.actor_kind = f.actor;
  if (f.outcome) where.outcome = f.outcome;
  if (f.action) where.action = f.action;
  if (f.screen) where.screen = f.screen;
  if (f.on_behalf_of) where.on_behalf_of = f.on_behalf_of;
  if (f.since) where.created_at = { [Op.gte]: new Date(f.since) };
  const rows = await AdmissionsOpsAgentLog.findAll({ where: where as WhereOptions<AdmissionsOpsAgentLogAttributes>, order: [['created_at', 'DESC']], limit: f.limit });
  return rows.map((r) => ({
    id: r.id, request_id: r.request_id, created_at: new Date(r.created_at).toISOString(), actor_kind: r.actor_kind, agent_id: r.agent_id,
    on_behalf_of: r.on_behalf_of, mode: r.mode, intent_type: r.intent_type, screen: r.screen, action: r.action, level: r.level,
    params: r.params ?? {}, sources_read: Array.isArray(r.sources_read) ? r.sources_read : [], outcome: r.outcome, reason: r.reason, approval_id: r.approval_id,
  }));
}

export interface Session {
  mode: string; acting_for: string; actor: 'agent' | 'person'; agent_id: string | null;
  /** Levels that run straight away (read only). */
  runs_levels: number[];
  /** Levels that are prepared and wait in Approvals. */
  approval_levels: number[];
  /** Levels this caller may approve or hold. Never any for the agent. */
  may_decide_levels: number[];
}

export function sessionFor(caller: Caller): Session {
  return {
    mode: CURRENT_MODE, acting_for: caller.onBehalfOf, actor: caller.actor, agent_id: caller.agentId,
    runs_levels: [1, 2], approval_levels: [3, 4, 5],
    may_decide_levels: [1, 2, 3, 4, 5].filter((l) => decideAllowed(caller.actor, caller.mgmtRole, l).ok),
  };
}
