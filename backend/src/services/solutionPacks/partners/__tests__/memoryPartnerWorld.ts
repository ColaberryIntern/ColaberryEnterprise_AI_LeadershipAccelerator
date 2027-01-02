import { memoryStore } from '../../../synapseConnect/__tests__/memoryLeadSourceStore';
import { livePack, memoryPackStore } from '../../__tests__/memoryPackWorld';
import type { CommissionRecord, CustomerRecord, LedgerStore, LedgerTx } from '../partnerLedgerStore';
import type { FunnelStore, PartnerProfile, PartnerSourceStore, ProfileStore, SourceFunnel } from '../partnerStores';
import type { PartnerDeps } from '../partnerView';

/**
 * In-memory stores for the SP2.2 partner tests. Synthetic people only (example.com addresses). The ledger serializes
 * withLock calls per key the way the advisory lock does, and its conditional setStatus mirrors the UPDATE ... WHERE.
 */
export const PARTNER_A = 'a1b2c3d4-0000-4000-8000-000000000001';
export const PARTNER_B = 'b2c3d4e5-0000-4000-8000-000000000002';
export const NOBODY = 'c3d4e5f6-0000-4000-8000-000000000003';

export function memoryProfiles(rows: PartnerProfile[] = [
  { id: PARTNER_A, name: 'Pat Example', email: 'pat@example.com', status: 'active' },
  { id: PARTNER_B, name: 'Sam Sample', email: 'sam@example.com', status: 'active' },
]): ProfileStore & { rows: PartnerProfile[] } {
  return {
    rows,
    async list(q, limit) { return rows.filter((r) => !q || `${r.name} ${r.email}`.toLowerCase().includes(q.toLowerCase())).slice(0, limit); },
    async findById(id) { return rows.find((r) => r.id === id) ?? null; },
  };
}

export function memoryLedger(): LedgerStore & { customers: CustomerRecord[]; commissions: CommissionRecord[]; failNextAdd: boolean } {
  const customers: CustomerRecord[] = [];
  const commissions: CommissionRecord[] = [];
  const locks = new Map<string, Promise<unknown>>();
  let n = 0;
  const id = (p: string) => `${p}0000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const of = (ids: readonly string[]) => commissions.filter((c) => ids.includes(c.referral_id));
  const store = {
    customers, commissions, failNextAdd: false,
    async withLock<T>(key: string, fn: (tx: LedgerTx) => Promise<T>): Promise<T> {
      const prev = locks.get(key) ?? Promise.resolve();
      const run = prev.then(async () => {
        // A transaction: writes land only if fn resolves.
        const staged = { customers: [] as CustomerRecord[], commissions: [] as CommissionRecord[] };
        const tx: LedgerTx = {
          async findCustomer(pack, email) { return [...customers, ...staged.customers].find((c) => c.pack_slug === pack && c.contact_email === email) ?? null; },
          async createCustomer(c) {
            const { contact_name: _n, ...rest } = c;
            const row = { ...rest, referral_id: id('cafe'), created_at: new Date(2000 + n) };
            staged.customers.push(row);
            return row;
          },
          async commissionsOf(ids) { return [...of(ids), ...staged.commissions.filter((c) => ids.includes(c.referral_id))]; },
          async addCommission(c) {
            if (store.failNextAdd) { store.failNextAdd = false; throw Object.assign(new Error('connection terminated'), { name: 'SequelizeConnectionError' }); }
            const row: CommissionRecord = { ...c, id: id('c0de'), payment_status: 'pending', approved_at: null, paid_at: null, created_at: new Date(3000 + n) };
            staged.commissions.push(row);
            return row;
          },
        };
        const out = await fn(tx);
        customers.push(...staged.customers);
        commissions.push(...staged.commissions);
        return out;
      });
      locks.set(key, run.catch(() => undefined));
      return run;
    },
    async customersOfProfile(profileId: string) { return customers.filter((c) => c.profile_id === profileId); },
    async commissionsOf(ids: readonly string[]) { return of(ids); },
    async findCommission(cid: string) {
      const c = commissions.find((k) => k.id === cid);
      return c ? { commission: { ...c }, pack_customer: customers.some((k) => k.referral_id === c.referral_id) } : null;
    },
    async setStatus(cid: string, from: string, to: string, at: Date) {
      const c = commissions.find((k) => k.id === cid && k.payment_status === from);
      if (!c) return null;
      c.payment_status = to;
      if (to === 'approved') c.approved_at = at; else c.paid_at = at;
      return { ...c };
    },
  };
  return store;
}

export function memoryFunnel(counts: Record<string, SourceFunnel> = {}): FunnelStore & { counts: Record<string, SourceFunnel> } {
  return { counts, async bySource(ids) { return new Map(ids.filter((i) => counts[i]).map((i) => [i, counts[i]])); } };
}

export function partnerWorld() {
  const sources = memoryStore();
  const packs = memoryPackStore([livePack(), livePack({ slug: 'dental', industry: 'Dental offices' })]);
  const partnerSources: PartnerSourceStore = {
    async listByProfile(pid) { return sources.rows.filter((r) => r.referral_profile_id === pid); },
    async listAll(limit) { return sources.rows.filter((r) => r.referral_profile_id).slice(0, limit); },
  };
  let c = 0;
  const deps: PartnerDeps = {
    sources, packs, partnerSources, profiles: memoryProfiles(), ledger: memoryLedger(), funnel: memoryFunnel(),
    code: () => `pc${String(++c).padStart(4, '0')}`, base: 'https://enterprise.colaberry.ai',
  };
  return { sources, packs, deps, ledger: deps.ledger as ReturnType<typeof memoryLedger>, funnel: deps.funnel as ReturnType<typeof memoryFunnel> };
}
