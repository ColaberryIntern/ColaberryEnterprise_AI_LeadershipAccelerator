import api from '../utils/api';

// CC-20261203-q7dn. Mirrors backend/src/services/agentDomain/domainToolRunService.ts and
// routes/admin/domainToolRunRoutes.ts. Kept by hand, as the other agent-detail clients are.

export type ToolRunByKind = 'human' | 'machine';
export type ToolRunReviewVerdict = 'matches' | 'does_not_match';

export interface DomainToolStatus {
  tool_name: string;
  description: string;
  granted: boolean;
  agent_enabled: boolean;
  runnable: boolean;
  why_not: string | null;
  /** Whether the signed-in person may sign off a run (only Ali or Kes, per Ali on 2026-12-03). */
  can_sign_off: boolean;
  /** Who may sign off a run. */
  sign_off_by: string[];
  /** Arguments the tool cannot run without, e.g. ['timer'] (CC-20261210-b9e0). Absent from older servers. */
  required_inputs?: string[];
}

export interface ToolRunView {
  id: string | null;
  tool_name: string;
  run_by: { kind: ToolRunByKind; identity: string; label: string };
  surface: string;
  ok: boolean;
  duration_ms: number;
  result: unknown;
  created_at: string;
  review: { verdict: ToolRunReviewVerdict; note: string | null; by: string; at: string } | null;
  recorded: boolean;
}

/** The shape read_curriculum_health_snapshots answers with (its handler's Result). */
export interface HealthFinding { severity: string; category: string; message: string; count?: number }
export interface HealthSnapshotsResult {
  status: 'ok';
  checked_at: string;
  latest: { scanned_at: string; health_score: number; status: string; component_scores: Record<string, number>; findings: HealthFinding[]; findings_total: number };
  freshness: { age_minutes: number; schedule_minutes: number; stale_after_minutes: number; overdue: boolean };
  last_status_change: { at: string; from: string; to: string } | null;
  last_status_change_note: string | null;
  gaps: Array<{ after: string; before: string; minutes: number }>;
  scans_examined: number;
  note: string | null;
  judgment: string;
}

/** The shape read_timer_registry_entry answers with (its handler's TimerRecord). CC-20261210-b9e0. */
export interface TimerRegistryResult {
  status: 'ok';
  checked_at: string;
  timer_name: string;
  agent_name: string | null;
  registry_schedule: string | null;
  enabled: boolean | null;
  trigger_type: string | null;
  override_schedule: string;
  override_enabled: boolean | null;
  /** The override row's name when it is filed under the scheduler's name. Absent from older servers. */
  override_filed_as?: string | null;
  schedules_differ: boolean;
  read_rows: { ai_agents_id: string | null; cron_schedule_configs_id: string | null };
  note: string | null;
  judgment: string;
}

const base = (agentId: string) => `/api/admin/agents/${encodeURIComponent(agentId)}/domain-tools`;

export async function listDomainTools(agentId: string): Promise<DomainToolStatus[]> {
  return (await api.get<{ tools: DomainToolStatus[] }>(base(agentId))).data.tools;
}

export async function runDomainTool(agentId: string, tool: string, args?: Record<string, string>): Promise<ToolRunView> {
  return (await api.post<{ run: ToolRunView }>(`${base(agentId)}/${encodeURIComponent(tool)}/runs`, args ? { args } : {})).data.run;
}

export async function listDomainToolRuns(agentId: string, tool: string): Promise<ToolRunView[]> {
  return (await api.get<{ runs: ToolRunView[] }>(`${base(agentId)}/${encodeURIComponent(tool)}/runs`)).data.runs;
}

export async function reviewDomainToolRun(agentId: string, runId: string, verdict: ToolRunReviewVerdict, note?: string): Promise<ToolRunView> {
  return (await api.post<{ run: ToolRunView }>(`${base(agentId)}/runs/${encodeURIComponent(runId)}/review`, note ? { verdict, note } : { verdict })).data.run;
}
