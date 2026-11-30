import api from '../utils/api';

/** The Support screen (AO7.1). Mirrors backend routes/admin/admissionsOpsSupportRoutes.ts. Its own module so screens
 *  and tests that mock admissionsOpsApi are not affected. Read only. */
export type StepState = 'passed' | 'failed' | 'could_not_check' | 'not_reached';
export interface AccessStep { step: 'payment' | 'enrollment' | 'activation'; label: string; source: 'paysimple' | 'app_colaberry'; state: StepState; detail: string }
export interface AccessCheck { enrollment_id: string; steps: AccessStep[]; first_failed: AccessStep['step'] | null; result: 'all_passed' | 'failed' | 'could_not_check'; resolution: string }
export interface SupportStudent { enrollment_id: string; name: string; link: string }
/** AO10.3: Zendesk's own block. Tickets and total only when connected; down carries the reason (unread). */
export interface ZendeskTicket { id: number; subject: string; status: string; updated_at: string; requester: string; url: string; student: { enrollment_id: string; link: string } | null }
export interface ZendeskBlock { state: 'connected' | 'not_connected' | 'down'; needs: string; pulled_at: string | null; unread: string | null; total: number | null; tickets: ZendeskTicket[] }
export interface SupportPayload {
  generated_at: string;
  zendesk: ZendeskBlock;
  tickets: Array<{ id: string; number: number; title: string; type: string; status: string; priority: string; open_days: number; assigned: string; student: SupportStudent | null; check: AccessCheck | null }>;
  by_type: Array<{ type: string; n: number; share: number }>;
  paid_without_access: { count: number; window_days: number; students: Array<SupportStudent & { open_tickets: number; check: AccessCheck }> };
  procedure: Array<{ step: string; does: string }>;
  rule: string;
}

export async function getSupport(): Promise<SupportPayload> {
  return (await api.get<SupportPayload>('/api/admin/admissions-ops/support')).data;
}
