import { sequelizeLeadSourceStore } from '../../synapseConnect/leadSourceStore';
import { sequelizePackStore } from '../packStore';
import { sequelizeLedgerStore, type CommissionRecord, type CustomerRecord, type LedgerStore } from './partnerLedgerStore';
import { PartnerError, PROFILE_ID } from './partnerRules';
import { partnerLinks, type PartnerLink, type PartnerSourceDeps } from './partnerSources';
import {
  sequelizeFunnelStore, sequelizePartnerSourceStore, sequelizeProfileStore, type FunnelStore, type PartnerProfile,
} from './partnerStores';

/**
 * What a partner's page shows (SP2.2), built once for both readers: the admin detail (Ali) and the partner's own
 * "Solution Pack links" panel on the referral dashboard. Per code: link, QR, visits, demos tried, leads, customers and
 * commission owed. Owed = pending + approved (not yet paid). Money in cents.
 *
 * The self view drops every customer's contact email (forSelf): the partner sees who they brought by business name.
 */
export interface PartnerDeps extends PartnerSourceDeps { ledger: LedgerStore; funnel: FunnelStore }

export const defaultPartnerDeps: PartnerDeps = {
  sources: sequelizeLeadSourceStore, partnerSources: sequelizePartnerSourceStore, packs: sequelizePackStore,
  profiles: sequelizeProfileStore, ledger: sequelizeLedgerStore, funnel: sequelizeFunnelStore,
};

export interface LinkView extends PartnerLink {
  visits: number; demos_tried: number; leads: number; customers: number; commission_owed_cents: number; commission_paid_cents: number;
}
export interface CustomerView {
  referral_id: string; customer_name: string; contact_email: string | null; pack_slug: string; source_slug: string;
  monthly_fee_cents: number; months_recorded: number;
}
export interface CommissionView {
  id: string; referral_id: string; month: number; customer_name: string; pack_slug: string; amount_cents: number;
  payment_status: string; approved_at: string | null; paid_at: string | null;
}
export interface PartnerDetail {
  partner: { id: string; name: string; email: string | null; status: string };
  links: LinkView[];
  customers: CustomerView[];
  commissions: CommissionView[];
  totals: { pending_cents: number; approved_cents: number; paid_cents: number; owed_cents: number };
}

const unpaid = (c: CommissionRecord): boolean => c.payment_status !== 'paid';
const sum = (xs: CommissionRecord[], keep: (c: CommissionRecord) => boolean): number => xs.filter(keep).reduce((t, c) => t + c.amount_cents, 0);
const iso = (d: Date | null): string | null => (d ? new Date(d).toISOString() : null);

function commissionViews(customers: CustomerRecord[], commissions: CommissionRecord[]): CommissionView[] {
  const byReferral = new Map(customers.map((c) => [c.referral_id, c]));
  const month = new Map<string, number>();
  const out: CommissionView[] = [];
  for (const c of commissions) {
    const cust = byReferral.get(c.referral_id);
    if (!cust) continue;
    const n = (month.get(c.referral_id) ?? 0) + 1;
    month.set(c.referral_id, n);
    out.push({ id: c.id, referral_id: c.referral_id, month: n, customer_name: cust.customer_name, pack_slug: cust.pack_slug,
      amount_cents: c.amount_cents, payment_status: c.payment_status, approved_at: iso(c.approved_at), paid_at: iso(c.paid_at) });
  }
  return out;
}

export async function partnerDetail(profileId: string, deps: PartnerDeps, forSelf = false): Promise<PartnerDetail> {
  if (!PROFILE_ID.safeParse(profileId).success) throw new PartnerError('ValidationError', 'bad partner id');
  const profile = await deps.profiles.findById(profileId);
  if (!profile) throw new PartnerError('NotFound', 'no referral partner with that id');
  const [links, customers] = await Promise.all([partnerLinks(profileId, deps), deps.ledger.customersOfProfile(profileId)]);
  const [funnel, commissions] = await Promise.all([
    deps.funnel.bySource(links.map((l) => l.source_id)), deps.ledger.commissionsOf(customers.map((c) => c.referral_id)),
  ]);
  const linkViews: LinkView[] = links.map((l) => {
    const own = new Set(customers.filter((c) => c.source_id === l.source_id).map((c) => c.referral_id));
    const mine = commissions.filter((c) => own.has(c.referral_id));
    const f = funnel.get(l.source_id) ?? { visits: 0, demos_tried: 0, leads: 0 };
    return { ...l, ...f, customers: own.size, commission_owed_cents: sum(mine, unpaid), commission_paid_cents: sum(mine, (c) => !unpaid(c)) };
  });
  const customerViews: CustomerView[] = customers.map((c) => ({
    referral_id: c.referral_id, customer_name: c.customer_name, contact_email: forSelf ? null : c.contact_email, pack_slug: c.pack_slug,
    source_slug: c.source_slug, monthly_fee_cents: c.monthly_fee_cents, months_recorded: commissions.filter((k) => k.referral_id === c.referral_id).length,
  }));
  return {
    partner: { id: profile.id, name: profile.name, email: forSelf ? null : profile.email, status: profile.status },
    links: linkViews,
    customers: customerViews,
    commissions: commissionViews(customers, commissions),
    totals: {
      pending_cents: sum(commissions, (c) => c.payment_status === 'pending'),
      approved_cents: sum(commissions, (c) => c.payment_status === 'approved'),
      paid_cents: sum(commissions, (c) => c.payment_status === 'paid'),
      owed_cents: sum(commissions, unpaid),
    },
  };
}

export interface PartnerListRow extends PartnerProfile { codes: number }

/** Partners (referral profiles) for the admin list, with how many pack codes each has. */
export async function listPartners(q: string | null, deps: Pick<PartnerDeps, 'profiles' | 'partnerSources'>, limit = 200): Promise<PartnerListRow[]> {
  const [profiles, codes] = await Promise.all([deps.profiles.list(q, limit), deps.partnerSources.listAll(2000)]);
  const count = new Map<string, number>();
  for (const s of codes) if (s.referral_profile_id) count.set(s.referral_profile_id, (count.get(s.referral_profile_id) ?? 0) + 1);
  return profiles.map((p) => ({ ...p, codes: count.get(p.id) ?? 0 }));
}
