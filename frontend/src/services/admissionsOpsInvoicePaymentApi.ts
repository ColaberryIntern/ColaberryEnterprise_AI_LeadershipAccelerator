import api from '../utils/api';

/** Apply one PaySimple invoice payment to one student. Mirrors POST
 *  /api/admin/admissions-ops/students/:ref/invoice-payment in backend/src/routes/admin/admissionsOpsPaymentsRoutes.ts.
 *  confirm=false previews and changes nothing; confirm=true turns the membership on. */
export type InvoicePlan = 'annual' | 'monthly';
export interface InvoicePaymentResult {
  outcome: 'preview' | 'applied' | 'already_applied' | 'refused' | 'gateway_unavailable';
  reason: string | null;
  message: string;
  payment: { id: string; amount_cents: number; status: string; paid_at: string | null } | null;
  price_cents: number | null;
  credit_cents: number | null;
  member_until: string | null;
}

export async function postInvoicePayment(ref: string, body: { payment_id: string; plan: InvoicePlan; confirm: boolean }): Promise<InvoicePaymentResult> {
  return (await api.post<InvoicePaymentResult>(`/api/admin/admissions-ops/students/${encodeURIComponent(ref)}/invoice-payment`, body)).data;
}
