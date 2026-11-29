import api from '../utils/api';

/**
 * The agent audit log and session (AO4.3). Mirrors backend/src/routes/admin/admissionsOpsAgentRoutes.ts (GET /agent/log,
 * GET /agent/session). Its own module so screens and tests that mock admissionsOpsApi are not affected.
 */
export type LogOutcome = 'done' | 'drafted' | 'sent_to_approval' | 'refused' | 'failed';
export interface LogRow {
  id: string; request_id: string; created_at: string; actor_kind: 'agent' | 'person' | string; agent_id: string | null; on_behalf_of: string;
  mode: string; intent_type: string; screen: string | null; action: string | null; level: number | null;
  params: Record<string, unknown>; sources_read: Array<{ system: string; ref: string }>; outcome: LogOutcome | string; reason: string | null; approval_id: string | null;
}
export interface LogFilters { actor?: 'agent' | 'person'; outcome?: LogOutcome; action?: string; limit?: number }

export async function getAgentLog(filters: LogFilters = {}): Promise<LogRow[]> {
  return (await api.get<{ rows: LogRow[] }>('/api/admin/admissions-ops/agent/log', { params: filters })).data.rows;
}
