/**
 * Staff side of Contract and billing (EP3.1, M0 Q5: staff enter billing): /api/admin/enterprise-clients/:id/portal/billing.
 * Contracts (draft / sent / signed) and invoices (draft / planned / sent / paid, integer cents). Creates are keyed (a
 * double click makes one); visibility follows status (a draft is never shown); dates follow status in the same write
 * (signed sets signed_on, sent sets sent_on, paid sets paid_on; leaving a status clears its date). A paid invoice's
 * amount cannot change, and an invoice number is unique per client (409).
 */
import { z } from 'zod';
import { QueryTypes, UniqueConstraintError, type Model } from 'sequelize';
import { sequelize } from '../../config/database';
import { ClientContract, ClientInvoice } from '../../models';
import { CONTRACT_STATUSES, INVOICE_STATUSES } from '../../db/clientPortalTableSpecs';
import { staffRead } from './clientPortalReads';
import { ymd } from './staffMilestones';
import { BillingRefused, visibleFor, todayYmd, cents, ymdOrNull } from './billingShared';

const text = (max: number) => z.string().trim().min(1).max(max);
const money = z.number().int().min(0).max(100_000_000_00); // up to $100M, in cents
export const contractCreate = z.object({ title: text(200), term: z.string().trim().max(200).nullable().optional(), status: z.enum(CONTRACT_STATUSES).default('draft'), signedOn: ymd.optional(), clientKey: text(64) }).strict();
export const contractPatch = z.object({ title: text(200).optional(), term: z.string().trim().max(200).nullable().optional(), status: z.enum(CONTRACT_STATUSES).optional(), signedOn: ymd.optional() })
  .strict().refine((p) => Object.keys(p).length > 0, 'Nothing to change');
export const invoiceCreate = z.object({ number: text(40), description: text(200), amountCents: money, dueOn: ymd.nullable().optional(), status: z.enum(INVOICE_STATUSES).default('draft'), sentOn: ymd.optional(), clientKey: text(64) }).strict();
export const invoicePatch = z.object({ description: text(200).optional(), amountCents: money.optional(), dueOn: ymd.nullable().optional(), status: z.enum(INVOICE_STATUSES).optional(), sentOn: ymd.optional(), paidOn: ymd.optional() })
  .strict().refine((p) => Object.keys(p).length > 0, 'Nothing to change');

const v = (m: Model, k: string) => m.get(k) as never;
const contractView = (c: Model) => ({ id: v(c, 'id') as string, title: v(c, 'title') as string, term: v(c, 'term') as string | null, status: v(c, 'status') as string, signedOn: ymdOrNull(c.get('signed_on')), clientVisible: v(c, 'client_visible') as boolean });
const invoiceView = (i: Model) => ({
  id: v(i, 'id') as string, number: v(i, 'number') as string, description: v(i, 'description') as string, amountCents: cents(i.get('amount_cents')), status: v(i, 'status') as string,
  dueOn: ymdOrNull(i.get('due_on')), sentOn: ymdOrNull(i.get('sent_on')), paidOn: ymdOrNull(i.get('paid_on')), clientVisible: v(i, 'client_visible') as boolean,
});

export async function staffBilling(orgId: string): Promise<{ contracts: ReturnType<typeof contractView>[]; invoices: ReturnType<typeof invoiceView>[] }> {
  const [contracts, invoices] = await Promise.all([
    staffRead(ClientContract, orgId, {}, { order: [['created_at', 'DESC']] }),
    staffRead(ClientInvoice, orgId, {}, { order: [['due_on', 'ASC NULLS LAST'], ['created_at', 'ASC']] }),
  ]);
  return { contracts: contracts.map(contractView), invoices: invoices.map(invoiceView) };
}

/** Status-driven fields for a contract: visibility, and signed_on exactly when signed. */
function contractStatusFields(status: string, signedOn: string | undefined): Record<string, unknown> {
  return { status, client_visible: visibleFor(status), signed_on: status === 'signed' ? signedOn ?? todayYmd() : null };
}

/**
 * Status-driven fields for an invoice: visibility, sent_on when it first leaves planned/draft (staff may give the real
 * date: an invoice entered late was not sent today), paid_on exactly when paid. A paid date before the sent date is
 * refused (400, EP3.3 verifier finding), whichever of the two is being changed.
 */
function invoiceStatusFields(status: string, dates: { sentOn?: string; paidOn?: string }, current?: Model): Record<string, unknown> {
  const before = (k: string) => (current ? ymdOrNull(current.get(k)) : null);
  const sent_on = status === 'sent' || status === 'paid' ? dates.sentOn ?? before('sent_on') ?? todayYmd() : null;
  const paid_on = status === 'paid' ? dates.paidOn ?? before('paid_on') ?? todayYmd() : null;
  if (sent_on && paid_on && paid_on < sent_on) throw new BillingRefused(`The paid date (${paid_on}) can't be before the sent date (${sent_on})`, 400);
  return { status, client_visible: visibleFor(status), sent_on, paid_on };
}

async function keyedInsert(table: 'client_contracts' | 'client_invoices', orgId: string, clientKey: string, cols: Record<string, unknown>): Promise<{ id: string; created: boolean }> {
  const names = Object.keys(cols);
  try {
    const rows = await sequelize.query<{ id: string }>(
      `INSERT INTO ${table} (org_id, client_key, ${names.join(', ')}) VALUES (:orgId, :clientKey, ${names.map((n) => `:${n}`).join(', ')})
       ON CONFLICT (org_id, client_key) WHERE client_key IS NOT NULL DO NOTHING RETURNING id`,
      { type: QueryTypes.SELECT, replacements: { orgId, clientKey, ...cols } },
    );
    if (rows.length) return { id: rows[0].id, created: true };
  } catch (err) {
    if (err instanceof UniqueConstraintError) throw new BillingRefused('That invoice number is already used for this client', 409);
    throw err;
  }
  const model = table === 'client_contracts' ? ClientContract : ClientInvoice;
  const first = await model.findOne({ where: { org_id: orgId, client_key: clientKey } });
  if (!first) throw new BillingRefused('Not found', 404);
  return { id: v(first, 'id'), created: false };
}

export async function createContract(orgId: string, input: z.infer<typeof contractCreate>): Promise<{ id: string; created: boolean }> {
  return keyedInsert('client_contracts', orgId, input.clientKey, { title: input.title, term: input.term ?? null, ...contractStatusFields(input.status, input.signedOn) });
}

export async function updateContract(orgId: string, id: string, patch: z.infer<typeof contractPatch>): Promise<ReturnType<typeof contractView>> {
  const row = await ClientContract.findOne({ where: { id, org_id: orgId } });
  if (!row) throw new BillingRefused('Contract not found', 404);
  const changes: Record<string, unknown> = { updated_at: new Date() };
  if (patch.title !== undefined) changes.title = patch.title;
  if (patch.term !== undefined) changes.term = patch.term;
  const status = patch.status ?? (v(row, 'status') as string);
  if (patch.status !== undefined || patch.signedOn !== undefined) Object.assign(changes, contractStatusFields(status, patch.signedOn ?? ymdOrNull(row.get('signed_on')) ?? undefined));
  await row.update(changes);
  return contractView(row);
}

export async function createInvoice(orgId: string, input: z.infer<typeof invoiceCreate>): Promise<{ id: string; created: boolean }> {
  return keyedInsert('client_invoices', orgId, input.clientKey, {
    number: input.number, description: input.description, amount_cents: input.amountCents, due_on: input.dueOn ?? null, ...invoiceStatusFields(input.status, { sentOn: input.sentOn }),
  });
}

export async function updateInvoice(orgId: string, id: string, patch: z.infer<typeof invoicePatch>): Promise<ReturnType<typeof invoiceView>> {
  const row = await ClientInvoice.findOne({ where: { id, org_id: orgId } });
  if (!row) throw new BillingRefused('Invoice not found', 404);
  if (patch.amountCents !== undefined && v(row, 'status') === 'paid' && cents(row.get('amount_cents')) !== patch.amountCents) {
    throw new BillingRefused('A paid invoice keeps its amount', 409);
  }
  const changes: Record<string, unknown> = { updated_at: new Date() };
  if (patch.description !== undefined) changes.description = patch.description;
  if (patch.amountCents !== undefined) changes.amount_cents = patch.amountCents;
  if (patch.dueOn !== undefined) changes.due_on = patch.dueOn;
  if (patch.status !== undefined || patch.paidOn !== undefined || patch.sentOn !== undefined) {
    Object.assign(changes, invoiceStatusFields(patch.status ?? (v(row, 'status') as string), { sentOn: patch.sentOn, paidOn: patch.paidOn }, row));
  }
  await row.update(changes);
  return invoiceView(row);
}
