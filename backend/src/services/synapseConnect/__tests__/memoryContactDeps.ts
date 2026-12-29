import type { BridgeInput, BridgeResult } from '../connectLeadBridge';
import type { ContactDeps, ContactRow, Duplicates } from '../contactService';
import { matchWhere, phoneDigits } from '../contactStore';

/** In-memory ContactDeps for unit and route tests (SC5.4). Mirrors the two unique indexes and the bridge's email match. */
export const SOURCE_A = { id: '0f1e0000-0000-4000-8000-0000000000a5', slug: 'chamber-lunch-2027-02', lead_source_id: null };

export function memoryContactDeps(over: Partial<ContactDeps> = {}) {
  const contacts: ContactRow[] = [];
  const leads: Array<{ id: number; name: string | null; email: string | null; company: string | null; phone: string | null }> = [];
  const bridgeCalls: BridgeInput[] = [];
  /** Contact ids whose follow-up approval an edit withdrew (the store does it in the same statement as the edit). */
  const revoked: string[] = [];
  let n = 0;
  const key = (c: Pick<ContactRow, 'email' | 'phone' | 'name' | 'company'>, k: Parameters<typeof matchWhere>[0], o: { email: string | null; phone: string | null; name: string | null; company: string | null }) => {
    const v = matchWhere(k, c).values;
    if (k === 'email') return (o.email ?? '').toLowerCase() === v.email;
    if (k === 'phone') return phoneDigits(o.phone) === v.phone;
    return (o.name ?? '').trim().toLowerCase() === v.name && (o.company ?? '').trim().toLowerCase() === v.company;
  };
  const pick = (r: { id: number | string; name: string | null; email: string | null; company: string | null }) => ({ id: r.id, name: r.name, email: r.email, company: r.company });
  const deps: ContactDeps = {
    activeSource: async () => SOURCE_A,
    sourceById: async (id) => ({ ...SOURCE_A, id }),
    insertIfNew: async (r) => {
      if (contacts.some((c) => c.capture_id === r.capture_id)) return;
      if (r.email && contacts.some((c) => c.field_lead_source_id === r.field_lead_source_id && (c.email ?? '').toLowerCase() === r.email!.toLowerCase())) return;
      n += 1;
      contacts.push({ ...r, id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, status: 'captured', lead_id: null, lead_refused_reason: null, duplicate_of: null, created_at: new Date(n * 1000) } as ContactRow);
    },
    byCaptureId: async (id) => contacts.find((c) => c.capture_id === id) ?? null,
    bySourceEmail: async (s, e) => contacts.find((c) => c.field_lead_source_id === s && (c.email ?? '').toLowerCase() === e.toLowerCase()) ?? null,
    byId: async (id) => { const c = contacts.find((x) => x.id === id); return c ? { ...c } : null; },
    update: async (id, values, opts) => {
      const c = contacts.find((x) => x.id === id);
      if (!c) return true;
      const email = values.email !== undefined ? values.email : c.email;
      if (email && contacts.some((o) => o.id !== id && o.field_lead_source_id === c.field_lead_source_id && (o.email ?? '').toLowerCase() === email.toLowerCase())) return false;
      Object.assign(c, values);
      if (opts?.revokeApproval) { revoked.push(id); return 'withdrawn'; }
      return true;
    },
    leadMatches: async (k, c) => leads.filter((l) => key(c, k, l)).map(pick) as Duplicates['leads'],
    contactMatches: async (k, c) => contacts.filter((o) => o.id !== c.id && !o.duplicate_of && key(c, k, o)).map(pick) as Duplicates['contacts'],
    bridge: async (input): Promise<BridgeResult> => {
      bridgeCalls.push(input);
      const found = leads.find((l) => (l.email ?? '') === input.email);
      if (found) return { outcome: 'attached', leadId: found.id, matchedBy: 'email' };
      leads.push({ id: leads.length + 1, name: input.name, email: input.email, company: input.company ?? null, phone: input.phone ?? null });
      return { outcome: 'created', leadId: leads.length };
    },
    newCorrelationId: () => `7c0e0000-0000-4000-8000-${String(n + 1).padStart(12, '0')}`,
    ...over,
  };
  return { deps, contacts, leads, bridgeCalls, revoked };
}
