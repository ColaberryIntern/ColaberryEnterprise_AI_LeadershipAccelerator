import api from '../utils/api';

/** The Ask AURA workspace (AO9.2). Mirrors backend routes/admin/admissionsOpsWorkspaceRoutes.ts (WorkspaceOut).
 *  Read-only: built from the agent audit log for the signed-in person. */
export interface WorkspaceRequest { text: string; action: string; screen: string; level: number | null; available: boolean }
export interface TrailStep { n: number; at: string; screen: string | null; action: string | null; label: string; intent: string; outcome: string; reason: string | null; mode: string; records: number }
export interface InvestigationStep { n: number; label: string; state: 'checked' | 'not_checked'; systems: string[]; note: string | null }
export interface DoneToday { action: string; label: string; first_at: string; n: number; outcome: string }
export interface Workspace {
  library: Array<{ area: string; requests: WorkspaceRequest[] }>;
  trail: TrailStep[]; investigation: InvestigationStep[]; today: DoneToday[];
  levels: Array<{ level: number; name: string; what: string }>; run_started: string | null;
}
export async function getWorkspace(): Promise<Workspace> { return (await api.get<Workspace>('/api/admin/admissions-ops/agent/workspace')).data; }
