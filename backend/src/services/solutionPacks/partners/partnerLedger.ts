import type { LeadSourceStore } from '../../synapseConnect/leadSourceStore';
import type { PackStore } from '../packStore';
import type { CommissionRecord, CustomerRecord, LedgerStore } from './partnerLedgerStore';
import {
  CUSTOMER_INPUT, monthlyCommissionCents, monthsToAdd, nextStatus, PartnerError, type CustomerInput,
} from './partnerRules';

/**
 * Record a customer a partner's code brought in, and move a commission month through approve and paid (SP2.2).
 *
 * recordCustomer: the source must be a partner code (referral_profile_id and solution_pack_id set). Under the
 * (pack, email) lock it finds or creates the customer, then tops its commission months up to months_billed (max 12).
 * Re-sending the same body changes nothing (created false, added 0). A later call with a higher months_billed adds
 * only the missing months; a lower one never deletes. The same email on the same pack for ANOTHER partner, or with a
 * different monthly fee, is a Conflict: a fee change is a new agreement, never a silent rewrite of the ledger.
 *
 * Nothing here pays anyone. A month is created 'pending'; Ali approves it, then marks it paid (moveCommission).
 */
export interface LedgerDeps {
  ledger: LedgerStore;
  sources: Pick<LeadSourceStore, 'findById'>;
  packs: Pick<PackStore, 'findById'>;
  now?: () => Date;
}

export interface RecordResult { customer: CustomerRecord; created: boolean; added: number; commissions: CommissionRecord[] }

export async function recordCustomer(raw: unknown, deps: LedgerDeps): Promise<RecordResult> {
  const parsed = CUSTOMER_INPUT.safeParse(raw);
  if (!parsed.success) throw new PartnerError('ValidationError', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  const input: CustomerInput = parsed.data;
  const source = await deps.sources.findById(input.source_id);
  if (!source || !source.referral_profile_id || !source.solution_pack_id) throw new PartnerError('NotFound', 'that source is not a partner code');
  const pack = await deps.packs.findById(source.solution_pack_id);
  if (!pack) throw new PartnerError('NotFound', 'the partner code\'s pack no longer exists');
  const profileId = source.referral_profile_id;
  const perMonth = monthlyCommissionCents(input.monthly_fee_cents);

  return deps.ledger.withLock(`sp_partner_customer:${pack.slug}:${input.contact_email}`, async (tx) => {
    let customer = await tx.findCustomer(pack.slug, input.contact_email);
    let created = false;
    if (customer) {
      if (customer.profile_id !== profileId) throw new PartnerError('Conflict', 'this customer is already recorded for another partner on this pack');
      if (customer.monthly_fee_cents !== input.monthly_fee_cents) throw new PartnerError('Conflict', 'this customer is recorded with a different monthly fee');
    } else {
      customer = await tx.createCustomer({
        profile_id: profileId, source_id: source.id, source_slug: source.slug, pack_slug: pack.slug,
        customer_name: input.customer_name, contact_name: input.contact_name ?? input.customer_name,
        contact_email: input.contact_email, monthly_fee_cents: input.monthly_fee_cents,
      });
      created = true;
    }
    const existing = await tx.commissionsOf([customer.referral_id]);
    const add = monthsToAdd(input.months_billed, existing.length);
    const fresh: CommissionRecord[] = [];
    for (let i = 0; i < add; i++) {
      fresh.push(await tx.addCommission({ referral_id: customer.referral_id, profile_id: profileId, monthly_fee_cents: input.monthly_fee_cents, amount_cents: perMonth }));
    }
    return { customer, created, added: fresh.length, commissions: [...existing, ...fresh] };
  });
}

/** Approve (pending to approved) or mark paid (approved to paid). Repeats are no-ops; other moves are refused. */
export async function moveCommission(id: string, action: 'approve' | 'paid', deps: Pick<LedgerDeps, 'ledger' | 'now'>): Promise<{ commission: CommissionRecord; changed: boolean }> {
  const found = await deps.ledger.findCommission(id);
  if (!found) throw new PartnerError('NotFound', 'no commission with that id');
  if (!found.pack_customer) throw new PartnerError('NotPackCommission', 'that commission is not a Solution Pack partner commission');
  const { to, changed } = nextStatus(found.commission.payment_status, action);
  if (!changed) return { commission: found.commission, changed: false };
  const moved = await deps.ledger.setStatus(id, found.commission.payment_status as 'pending' | 'approved', to, (deps.now ?? (() => new Date()))());
  if (moved) return { commission: moved, changed: true };
  // Another click moved it first: answer the state it is in now, if that is where this action leads.
  const again = await deps.ledger.findCommission(id);
  if (again && again.commission.payment_status === to) return { commission: again.commission, changed: false };
  throw new PartnerError('InvalidTransition', 'the commission changed while this was being saved; reload and try again');
}
