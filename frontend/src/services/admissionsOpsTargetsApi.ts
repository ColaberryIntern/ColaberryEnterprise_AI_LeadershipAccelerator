import api from '../utils/api';

/** Enrollment targets (AO5.2). Mirrors backend/src/routes/admin/admissionsOpsTargetsRoutes.ts. Its own module so screens
 *  and tests that mock admissionsOpsApi are not affected. */
export interface TargetRow { id: string; label: string; target: number; starts_on: string; ends_on: string; assumed_rate: number; set_by: string; set_at: string; note: string | null }
export interface TargetsPayload { current: TargetRow | null; history: TargetRow[]; may_edit: boolean }
export interface TargetInput { label: string; target: number; starts_on: string; ends_on: string; assumed_rate: number; note?: string }

export async function getTargets(): Promise<TargetsPayload> {
  return (await api.get<TargetsPayload>('/api/admin/admissions-ops/targets')).data;
}
export async function saveTarget(input: TargetInput): Promise<TargetRow> {
  return (await api.post<TargetRow>('/api/admin/admissions-ops/targets', input)).data;
}
