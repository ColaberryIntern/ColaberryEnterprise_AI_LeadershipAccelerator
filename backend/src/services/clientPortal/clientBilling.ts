/**
 * The client's Contract and billing screen (EP3.1): what is signed, what is invoiced, what is paid. Reads only through
 * the wall, and drafts are excluded twice: they are never client_visible (database CHECK), and this view also drops any
 * draft status. Money leaves as integer cents. "Overdue" is a sent invoice whose due day has passed (Central time).
 */
import type { Model } from 'sequelize';
import { ClientContract, ClientInvoice } from '../../models';
import { clientRead } from './clientPortalReads';
import { cents, todayYmd, ymdOrNull } from './billingShared';

export interface ClientInvoiceView { number: string; description: string; amountCents: number; status: 'planned' | 'sent' | 'paid'; dueOn: string | null; sentOn: string | null; paidOn: string | null; overdue: boolean }
export interface ClientBilling {
  contract: { title: string; term: string | null; status: 'signed' | 'unsigned'; signedOn: string | null } | null;
  invoices: ClientInvoiceView[];
  totals: { invoicedCents: number; paidCents: number; outstandingCents: number; overdueCount: number };
}

const v = (m: Model, k: string) => m.get(k) as never;

export async function clientBilling(orgId: string, now = new Date()): Promise<ClientBilling> {
  const [contracts, rows] = await Promise.all([
    clientRead(ClientContract, orgId, {}, { order: [['created_at', 'DESC']] }),
    clientRead(ClientInvoice, orgId, {}, { order: [['due_on', 'ASC NULLS LAST'], ['created_at', 'ASC']] }),
  ]);
  const today = todayYmd(now);
  const invoices: ClientInvoiceView[] = rows.filter((i) => v(i, 'status') !== 'draft').map((i) => {
    const status = v(i, 'status') as ClientInvoiceView['status'];
    const dueOn = ymdOrNull(i.get('due_on'));
    return {
      number: v(i, 'number'), description: v(i, 'description'), amountCents: cents(i.get('amount_cents')), status,
      dueOn, sentOn: ymdOrNull(i.get('sent_on')), paidOn: ymdOrNull(i.get('paid_on')), overdue: status === 'sent' && dueOn !== null && dueOn < today,
    };
  });
  const sum = (xs: ClientInvoiceView[]) => xs.reduce((n, x) => n + x.amountCents, 0);
  const c = contracts.find((x) => v(x, 'status') !== 'draft');
  return {
    contract: c ? { title: v(c, 'title'), term: v(c, 'term'), status: v(c, 'status') === 'signed' ? 'signed' : 'unsigned', signedOn: ymdOrNull(c.get('signed_on')) } : null,
    invoices,
    totals: {
      invoicedCents: sum(invoices.filter((i) => i.status !== 'planned')),
      paidCents: sum(invoices.filter((i) => i.status === 'paid')),
      outstandingCents: sum(invoices.filter((i) => i.status === 'sent')),
      overdueCount: invoices.filter((i) => i.overdue).length,
    },
  };
}
