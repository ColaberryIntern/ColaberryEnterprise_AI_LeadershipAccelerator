import api from '../utils/api';
import type { SystemId } from './admissionsOpsApi';

/** The Academics screen (AO6.2). Mirrors backend routes/admin/admissionsOpsAcademicsRoutes.ts. Its own module so screens
 *  and tests that mock admissionsOpsApi are not affected. */
export interface AcademicsPayload {
  generated_at: string; source: SystemId; pulled_at: string;
  cohorts: Array<{ id: string; name: string; program: string | null; start_date: string; first_session: string; last_session: string; students: number;
    sessions_held: boolean; average_completion: number | null; attendance: number | null; not_started: number | null; at_risk: number }>;
  nudges: Array<{ enrollment_id: string; name: string; cohort: string; changed: string; step: string; last_activity: string | null; link: string }>;
  status_mix: Array<{ status: string; n: number; share: number }>;
  membership: { members: number; anniversaries_this_month: number; next_30_days: Array<{ enrollment_id: string; name: string; plan: 'annual' | 'monthly'; converted_on: string; anniversary: string }>; note: string };
  completion: { finished_all_cards: number; certificates_issued: null };
  not_read: Array<{ what: string; why: string }>;
}

export async function getAcademics(): Promise<AcademicsPayload> {
  return (await api.get<AcademicsPayload>('/api/admin/admissions-ops/academics')).data;
}
