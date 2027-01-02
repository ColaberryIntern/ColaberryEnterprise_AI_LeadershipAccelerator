import { moveCommission, recordCustomer } from '../partnerLedger';
import { ensurePartnerSource } from '../partnerSources';
import { partnerDetail } from '../partnerView';
import { PARTNER_A, PARTNER_B, partnerWorld } from './memoryPartnerWorld';

/**
 * SP2.2: a customer recorded on a partner code, the 10% x up to 12 months ledger, and Ali's approve / paid moves.
 * Synthetic customers only. Nothing here ever pays: a month starts pending and only moves on an explicit call.
 */
async function setup() {
  const w = partnerWorld();
  const { source } = await ensurePartnerSource(PARTNER_A, 'insurance', w.deps);
  const body = (over: Record<string, unknown> = {}) => ({
    source_id: source.id, customer_name: 'Sample Agency', contact_email: 'owner@example.com', monthly_fee_cents: 49_900, months_billed: 1, ...over,
  });
  return { ...w, source, body };
}

describe('recordCustomer', () => {
  it('records the customer on the partner and one pending month at 10% of the fee', async () => {
    const { deps, body, ledger, source } = await setup();
    const r = await recordCustomer(body(), deps);
    expect(r).toMatchObject({ created: true, added: 1 });
    expect(r.customer).toMatchObject({ profile_id: PARTNER_A, source_id: source.id, pack_slug: 'insurance', source_slug: source.slug, monthly_fee_cents: 49_900 });
    expect(ledger.commissions).toEqual([expect.objectContaining({ profile_id: PARTNER_A, amount_cents: 4_990, monthly_fee_cents: 49_900, payment_status: 'pending' })]);
  });

  it('is idempotent: the same body twice changes nothing', async () => {
    const { deps, body, ledger } = await setup();
    await recordCustomer(body({ months_billed: 3 }), deps);
    const again = await recordCustomer(body({ months_billed: 3, contact_email: 'OWNER@example.com' }), deps);
    expect(again).toMatchObject({ created: false, added: 0 });
    expect(ledger.customers).toHaveLength(1);
    expect(ledger.commissions).toHaveLength(3);
  });

  it('two concurrent records of the same customer end with one customer and the right months', async () => {
    const { deps, body, ledger } = await setup();
    await Promise.all([recordCustomer(body({ months_billed: 2 }), deps), recordCustomer(body({ months_billed: 2 }), deps)]);
    expect(ledger.customers).toHaveLength(1);
    expect(ledger.commissions).toHaveLength(2);
  });

  it('tops months up as they are billed, caps at 12, and never deletes', async () => {
    const { deps, body, ledger } = await setup();
    await recordCustomer(body({ months_billed: 2 }), deps);
    expect((await recordCustomer(body({ months_billed: 5 }), deps)).added).toBe(3);
    expect((await recordCustomer(body({ months_billed: 1 }), deps)).added).toBe(0);
    expect((await recordCustomer(body({ months_billed: 40 }), deps)).added).toBe(7);
    expect(ledger.commissions).toHaveLength(12);
    expect((await recordCustomer(body({ months_billed: 13 }), deps)).added).toBe(0);
  });

  it('a different fee, or the same customer claimed by another partner on the pack, is a Conflict', async () => {
    const { deps, body, ledger } = await setup();
    await recordCustomer(body(), deps);
    await expect(recordCustomer(body({ monthly_fee_cents: 59_900 }), deps)).rejects.toMatchObject({ errorClass: 'Conflict' });
    const other = await ensurePartnerSource(PARTNER_B, 'insurance', deps);
    await expect(recordCustomer(body({ source_id: other.source.id }), deps)).rejects.toMatchObject({ errorClass: 'Conflict' });
    expect(ledger.customers).toHaveLength(1);
  });

  it('refuses a malformed body, and a source that is not a partner code', async () => {
    const { deps, body, sources } = await setup();
    await expect(recordCustomer({ ...body(), monthly_fee_cents: -1 }, deps)).rejects.toMatchObject({ errorClass: 'ValidationError' });
    await expect(recordCustomer({}, deps)).rejects.toMatchObject({ errorClass: 'ValidationError' });
    const card = sources.rows.find((r) => r.is_default)!;
    await expect(recordCustomer(body({ source_id: card.id }), deps)).rejects.toMatchObject({ errorClass: 'NotFound' });
    await expect(recordCustomer(body({ source_id: '00000000-0000-4000-8000-0000000000ff' }), deps)).rejects.toMatchObject({ errorClass: 'NotFound' });
  });

  it('a failure mid-record leaves nothing half written, and a retry records it whole', async () => {
    const { deps, body, ledger } = await setup();
    ledger.failNextAdd = true;
    await expect(recordCustomer(body({ months_billed: 2 }), deps)).rejects.toThrow(/connection terminated/);
    expect([ledger.customers.length, ledger.commissions.length]).toEqual([0, 0]);
    expect(await recordCustomer(body({ months_billed: 2 }), deps)).toMatchObject({ created: true, added: 2 });
  });
});

describe('moveCommission', () => {
  const now = () => new Date('2027-01-15T15:00:00Z');

  it('approve then paid, each stamped; repeats are no-ops', async () => {
    const { deps, body, ledger } = await setup();
    await recordCustomer(body(), deps);
    const id = ledger.commissions[0].id;
    expect(await moveCommission(id, 'approve', { ...deps, now })).toMatchObject({ changed: true, commission: { payment_status: 'approved', approved_at: now() } });
    expect((await moveCommission(id, 'approve', { ...deps, now })).changed).toBe(false);
    expect(await moveCommission(id, 'paid', { ...deps, now })).toMatchObject({ changed: true, commission: { payment_status: 'paid', paid_at: now() } });
    expect((await moveCommission(id, 'paid', { ...deps, now })).changed).toBe(false);
  });

  it('never pays a pending month; an unknown id is NotFound', async () => {
    const { deps, body, ledger } = await setup();
    await recordCustomer(body(), deps);
    await expect(moveCommission(ledger.commissions[0].id, 'paid', deps)).rejects.toMatchObject({ errorClass: 'InvalidTransition' });
    expect(ledger.commissions[0].payment_status).toBe('pending');
    await expect(moveCommission('00000000-0000-4000-8000-0000000000aa', 'approve', deps)).rejects.toMatchObject({ errorClass: 'NotFound' });
  });

  it('refuses a commission that is not a Solution Pack partner commission', async () => {
    const { deps, ledger } = await setup();
    ledger.commissions.push({ id: 'legacy-1', referral_id: 'legacy-ref', profile_id: PARTNER_A, amount_cents: 25_000, monthly_fee_cents: 0,
      payment_status: 'pending', approved_at: null, paid_at: null, created_at: new Date(0) });
    await expect(moveCommission('legacy-1', 'approve', deps)).rejects.toMatchObject({ errorClass: 'NotPackCommission' });
  });

  it('two approve clicks at once: one changes it, the other answers the approved state', async () => {
    const { deps, body, ledger } = await setup();
    await recordCustomer(body(), deps);
    const id = ledger.commissions[0].id;
    const results = await Promise.all([moveCommission(id, 'approve', deps), moveCommission(id, 'approve', deps)]);
    expect(results.filter((r) => r.changed)).toHaveLength(1);
    expect(results.every((r) => r.commission.payment_status === 'approved')).toBe(true);
  });
});

describe('partnerDetail', () => {
  it('per code: funnel counts, customers and commission owed; totals split pending, approved and paid', async () => {
    const { deps, body, ledger, funnel, source } = await setup();
    funnel.counts[source.id] = { visits: 9, demos_tried: 4, leads: 2 };
    await recordCustomer(body({ months_billed: 3 }), deps);
    await moveCommission(ledger.commissions[0].id, 'approve', deps);
    await moveCommission(ledger.commissions[0].id, 'paid', deps);
    await moveCommission(ledger.commissions[1].id, 'approve', deps);
    const d = await partnerDetail(PARTNER_A, deps);
    expect(d.links[0]).toMatchObject({ visits: 9, demos_tried: 4, leads: 2, customers: 1, commission_owed_cents: 9_980, commission_paid_cents: 4_990 });
    expect(d.totals).toEqual({ pending_cents: 4_990, approved_cents: 4_990, paid_cents: 4_990, owed_cents: 9_980 });
    expect(d.commissions.map((c) => c.month)).toEqual([1, 2, 3]);
    expect(d.customers[0]).toMatchObject({ contact_email: 'owner@example.com', months_recorded: 3 });
  });

  it('the self view drops customer and partner emails; an empty partner is all zeros', async () => {
    const { deps, body } = await setup();
    await recordCustomer(body(), deps);
    const self = await partnerDetail(PARTNER_A, deps, true);
    expect(JSON.stringify(self)).not.toContain('@example.com');
    const empty = await partnerDetail(PARTNER_B, deps, true);
    expect(empty).toMatchObject({ links: [], customers: [], commissions: [], totals: { owed_cents: 0 } });
  });
});
