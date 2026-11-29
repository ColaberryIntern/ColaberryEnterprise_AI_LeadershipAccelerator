import api from '../utils/api';

/** The Payments screen (AO6.3). Mirrors backend routes/admin/admissionsOpsPaymentsRoutes.ts. No card or bank detail is
 *  ever in this contract. Its own module so screens and tests that mock admissionsOpsApi are not affected. */
export interface PaymentsSide { system: string; label: string; value: number | null; state: 'ok' | 'down' | 'not_read'; note: string | null }
export interface PaymentsCheck {
  id: string; label: string; left: PaymentsSide; right: PaymentsSide; result: 'matches' | 'mismatch' | 'needs' | 'could_not_check';
  detail: string; exceptions: Array<{ label: string; ref: string | null }>; pulled_at: string;
}
export interface PaymentsPayload {
  generated_at: string;
  checks: PaymentsCheck[];
  failures: Array<{ enrollment_id: string; name: string; plan: string; what_happened: string; last_attempt: string; step: string; link: string }>;
  plan_mix: { total: number; source: string; pulled_at: string; plans: Array<{ plan: string; label: string; n: number; share: number }> };
  waiting_on_approval: Array<{ id: string; kind: string; summary: string; level: number; created_at: string }>;
  rule: string;
}

export async function getPayments(): Promise<PaymentsPayload> {
  return (await api.get<PaymentsPayload>('/api/admin/admissions-ops/payments')).data;
}
