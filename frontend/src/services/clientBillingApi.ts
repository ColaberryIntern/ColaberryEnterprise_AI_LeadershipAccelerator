import portalApi from '../utils/portalApi';

/** EP3.1 Contract and billing, client side (read only: staff enter billing). Money arrives as integer cents. */
export interface ClientInvoiceView { number: string; description: string; amountCents: number; status: 'planned' | 'sent' | 'paid'; dueOn: string | null; sentOn: string | null; paidOn: string | null; overdue: boolean }
export interface ClientBilling {
  contract: { title: string; term: string | null; status: 'signed' | 'unsigned'; signedOn: string | null } | null;
  invoices: ClientInvoiceView[];
  totals: { invoicedCents: number; paidCents: number; outstandingCents: number; overdueCount: number };
}

const EMPTY: ClientBilling['totals'] = { invoicedCents: 0, paidCents: 0, outstandingCents: 0, overdueCount: 0 };

export async function getBilling(): Promise<ClientBilling> {
  const { data } = await portalApi.get<ClientBilling>('/api/portal/client/billing');
  return { contract: data?.contract ?? null, invoices: Array.isArray(data?.invoices) ? data.invoices : [], totals: data?.totals ?? EMPTY };
}

/** "$15,000" for whole dollars, "$15,000.50" otherwise. */
export function fmtMoney(cents: number): string {
  const whole = cents % 100 === 0;
  return (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
}
