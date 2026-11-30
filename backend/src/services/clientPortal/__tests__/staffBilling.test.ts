/**
 * EP3.1 staff billing, service level (database mocked): creates are keyed and visibility follows status (a draft is
 * never written visible); status sets its own date in the same write (signed -> signed_on, sent -> sent_on, paid ->
 * paid_on) and leaving a status clears it; a paid invoice keeps its amount (409); a duplicate invoice number is 409;
 * every read and write is company-scoped; the money schema takes integer cents only.
 */
import { UniqueConstraintError } from 'sequelize';

const mockQuery = jest.fn();
const mockStaffRead = jest.fn();
const mockContractFindOne = jest.fn();
const mockInvoiceFindOne = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
jest.mock('../../../models', () => ({
  ClientContract: { name: 'ClientContract', findOne: (...a: unknown[]) => mockContractFindOne(...a) },
  ClientInvoice: { name: 'ClientInvoice', findOne: (...a: unknown[]) => mockInvoiceFindOne(...a) },
}));
jest.mock('../clientPortalReads', () => ({ staffRead: (...a: unknown[]) => mockStaffRead(...a) }));

/* eslint-disable import/first */
import { createContract, updateContract, createInvoice, updateInvoice, staffBilling, contractCreate, invoiceCreate, invoicePatch } from '../staffBilling';
import { BillingRefused, todayYmd, visibleFor } from '../billingShared';
/* eslint-enable import/first */

const ORG = 'org-a';
const row = (v: Record<string, unknown>) => { const r = { ...v, get: (k: string) => r[k as keyof typeof r] as unknown, update: jest.fn(async (c: Record<string, unknown>) => { Object.assign(r, c); }) }; return r; };
const refusal = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as BillingRefused; } throw new Error('expected a refusal'); };
const lastReplacements = () => mockQuery.mock.calls[mockQuery.mock.calls.length - 1][1].replacements;

beforeEach(() => { jest.clearAllMocks(); mockQuery.mockResolvedValue([{ id: 'x1' }]); });

describe('EP3.1 visibility follows status', () => {
  it('only a draft is internal', () => {
    expect(['draft', 'planned', 'sent', 'paid', 'signed'].map(visibleFor)).toEqual([false, true, true, true, true]);
  });

  it('a draft invoice is written internal; a sent one visible with sent_on; keyed', async () => {
    await createInvoice(ORG, invoiceCreate.parse({ number: 'INV-1', description: 'Signing', amountCents: 1500000, clientKey: 'i-1' }));
    expect(mockQuery.mock.calls[0][0]).toMatch(/ON CONFLICT \(org_id, client_key\) WHERE client_key IS NOT NULL DO NOTHING/);
    expect(lastReplacements()).toMatchObject({ orgId: ORG, clientKey: 'i-1', status: 'draft', client_visible: false, sent_on: null, paid_on: null, amount_cents: 1500000 });
    await createInvoice(ORG, invoiceCreate.parse({ number: 'INV-2', description: 'Test', amountCents: 100, status: 'sent', clientKey: 'i-2' }));
    expect(lastReplacements()).toMatchObject({ status: 'sent', client_visible: true, sent_on: todayYmd(), paid_on: null });
  });

  it('the same key returns the first; a duplicate invoice number is 409', async () => {
    mockQuery.mockResolvedValueOnce([]);
    mockInvoiceFindOne.mockResolvedValueOnce(row({ id: 'first' }));
    expect(await createInvoice(ORG, invoiceCreate.parse({ number: 'INV-1', description: 'x', amountCents: 1, clientKey: 'i-1' }))).toEqual({ id: 'first', created: false });
    expect(mockInvoiceFindOne.mock.calls[0][0]).toEqual({ where: { org_id: ORG, client_key: 'i-1' } });
    mockQuery.mockRejectedValueOnce(new UniqueConstraintError({}));
    expect((await refusal(createInvoice(ORG, invoiceCreate.parse({ number: 'INV-1', description: 'x', amountCents: 1, clientKey: 'i-9' })))).status).toBe(409);
  });

  it('a signed contract is visible with signed_on; a draft one internal without it', async () => {
    await createContract(ORG, contractCreate.parse({ title: 'Pilot', status: 'signed', signedOn: '2026-11-21', clientKey: 'c-1' }));
    expect(lastReplacements()).toMatchObject({ status: 'signed', client_visible: true, signed_on: '2026-11-21' });
    await createContract(ORG, contractCreate.parse({ title: 'Pilot', clientKey: 'c-2' }));
    expect(lastReplacements()).toMatchObject({ status: 'draft', client_visible: false, signed_on: null });
  });
});

describe('EP3.1 status changes', () => {
  it('paid sets paid_on (given or today) and keeps sent_on; back to draft hides it and clears the dates', async () => {
    const inv = row({ id: 'i1', status: 'sent', amount_cents: '1500000', sent_on: '2026-11-21', paid_on: null, client_visible: true });
    mockInvoiceFindOne.mockResolvedValue(inv);
    const paid = await updateInvoice(ORG, 'i1', invoicePatch.parse({ status: 'paid', paidOn: '2026-11-30' }));
    expect(paid).toMatchObject({ status: 'paid', paidOn: '2026-11-30', sentOn: '2026-11-21', clientVisible: true, amountCents: 1500000 });
    expect(mockInvoiceFindOne.mock.calls[0][0]).toEqual({ where: { id: 'i1', org_id: ORG } });
    const draft = await updateInvoice(ORG, 'i1', invoicePatch.parse({ status: 'draft' }));
    expect(draft).toMatchObject({ status: 'draft', clientVisible: false, sentOn: null, paidOn: null });
  });

  it('a paid invoice keeps its amount; an unknown invoice is 404', async () => {
    mockInvoiceFindOne.mockResolvedValueOnce(row({ id: 'i1', status: 'paid', amount_cents: '1500000', sent_on: '2026-11-21', paid_on: '2026-11-30' }));
    expect((await refusal(updateInvoice(ORG, 'i1', invoicePatch.parse({ amountCents: 1 })))).status).toBe(409);
    mockInvoiceFindOne.mockResolvedValueOnce(null);
    expect((await refusal(updateInvoice(ORG, 'x', invoicePatch.parse({ status: 'sent' })))).status).toBe(404);
  });

  it('follow-up: an invoice entered late keeps its real sent date, on create and on edit', async () => {
    await createInvoice(ORG, invoiceCreate.parse({ number: 'INV-3', description: 'Kickoff', amountCents: 100, status: 'sent', sentOn: '2026-11-03', clientKey: 'i-3' }));
    expect(lastReplacements()).toMatchObject({ status: 'sent', sent_on: '2026-11-03', paid_on: null });
    const inv = row({ id: 'i1', status: 'sent', amount_cents: '100', sent_on: '2026-11-30', paid_on: null, client_visible: true });
    mockInvoiceFindOne.mockResolvedValue(inv);
    expect(await updateInvoice(ORG, 'i1', invoicePatch.parse({ sentOn: '2026-11-03' }))).toMatchObject({ status: 'sent', sentOn: '2026-11-03' });
    // and then a payment received before today but after it was sent is accepted
    expect(await updateInvoice(ORG, 'i1', invoicePatch.parse({ status: 'paid', paidOn: '2026-11-29' }))).toMatchObject({ status: 'paid', sentOn: '2026-11-03', paidOn: '2026-11-29' });
    // a draft ignores a sent date (it has not left Colaberry)
    await createInvoice(ORG, invoiceCreate.parse({ number: 'INV-4', description: 'x', amountCents: 1, sentOn: '2026-11-03', clientKey: 'i-4' }));
    expect(lastReplacements()).toMatchObject({ status: 'draft', sent_on: null });
  });

  it('follow-up (EP3.3 verifier): a paid date before the sent date is refused 400, from either side, and nothing is written', async () => {
    const inv = row({ id: 'i1', status: 'sent', amount_cents: '100', sent_on: '2026-11-30', paid_on: null, client_visible: true });
    mockInvoiceFindOne.mockResolvedValue(inv);
    const early = await refusal(updateInvoice(ORG, 'i1', invoicePatch.parse({ status: 'paid', paidOn: '2026-11-29' })));
    expect([early.status, early.message]).toEqual([400, "The paid date (2026-11-29) can't be before the sent date (2026-11-30)"]);
    expect(inv.update).not.toHaveBeenCalled();
    const paid = row({ id: 'i2', status: 'paid', amount_cents: '100', sent_on: '2026-11-03', paid_on: '2026-11-10', client_visible: true });
    mockInvoiceFindOne.mockResolvedValue(paid);
    expect((await refusal(updateInvoice(ORG, 'i2', invoicePatch.parse({ sentOn: '2026-11-11' })))).status).toBe(400);
    expect((await refusal(updateInvoice(ORG, 'i2', invoicePatch.parse({ paidOn: '2026-11-02' })))).status).toBe(400);
    // the same day is fine (boundary)
    expect(await updateInvoice(ORG, 'i2', invoicePatch.parse({ paidOn: '2026-11-03' }))).toMatchObject({ paidOn: '2026-11-03' });
  });

  it('signing a sent contract sets signed_on; un-signing clears it', async () => {
    const c = row({ id: 'c1', title: 'Pilot', term: null, status: 'sent', signed_on: null, client_visible: true });
    mockContractFindOne.mockResolvedValue(c);
    expect(await updateContract(ORG, 'c1', { status: 'signed', signedOn: '2026-11-21' })).toMatchObject({ status: 'signed', signedOn: '2026-11-21', clientVisible: true });
    expect(await updateContract(ORG, 'c1', { status: 'sent' })).toMatchObject({ status: 'sent', signedOn: null });
    mockContractFindOne.mockResolvedValueOnce(null);
    expect((await refusal(updateContract(ORG, 'x', { title: 'y' }))).status).toBe(404);
  });
});

describe('EP3.1 boundaries', () => {
  it('money is integer cents, non-negative, bounded; keys are required; no extra fields', () => {
    expect(invoiceCreate.safeParse({ number: 'A', description: 'x', amountCents: 10.5, clientKey: 'k' }).success).toBe(false);
    expect(invoiceCreate.safeParse({ number: 'A', description: 'x', amountCents: -1, clientKey: 'k' }).success).toBe(false);
    expect(invoiceCreate.safeParse({ number: 'A', description: 'x', amountCents: 1e13, clientKey: 'k' }).success).toBe(false);
    expect(invoiceCreate.safeParse({ number: 'A', description: 'x', amountCents: 1 }).success).toBe(false);
    expect(invoiceCreate.safeParse({ number: 'A', description: 'x', amountCents: 1, clientKey: 'k', clientVisible: true }).success).toBe(false);
    expect(invoicePatch.safeParse({}).success).toBe(false);
  });

  it('the staff view is company-scoped and carries integer cents', async () => {
    mockStaffRead.mockResolvedValueOnce([]).mockResolvedValueOnce([row({ id: 'i1', number: 'INV-1', description: 'x', amount_cents: '2500', status: 'draft', due_on: null, sent_on: null, paid_on: null, client_visible: false })]);
    const out = await staffBilling(ORG);
    expect(mockStaffRead.mock.calls.every((c) => c[1] === ORG)).toBe(true);
    expect(out.invoices[0].amountCents).toBe(2500);
  });
});
