/**
 * Fixture adapters for all eight systems (AO3.1). Invented people from the kit demo (sample-* refs, example.test
 * emails); each system knows only its own slice, as in real life: academics and placement from app.colaberry, the
 * contract from TFC, money from PaySimple, the lead from GHL, tickets from Zendesk. A fixture always reports health
 * 'not_connected' and lastSyncedAt null, so nothing built on it can pass for live data. Real adapters (AO3.2) replace
 * these one system at a time behind the same interface.
 */
import type { PersonQuery, SourceAdapter, SourceEvent, SourcePersonRef, StatusFact, SystemId } from './sourceTypes';

const AS_OF = '2026-11-27T15:00:00.000Z';
interface SamplePerson { key: string; name: string; email: string; phone: string }
const PEOPLE: SamplePerson[] = [
  { key: 'renee-okafor', name: 'Renee Okafor', email: 'renee.okafor@example.test', phone: '+15550100101' },
  { key: 'marcus-bell', name: 'Marcus Bell', email: 'marcus.bell@example.test', phone: '+15550100102' },
  { key: 'dana-whitfield', name: 'Dana Whitfield', email: 'dana.whitfield@example.test', phone: '+15550100103' },
];

type Slice = { facts: Array<Omit<StatusFact, 'system' | 'as_of'>>; events: Array<Omit<SourceEvent, 'system'>> };
type Spec = { id: SystemId; name: string; recordFor: string; slices: Partial<Record<string, Slice>> };

const SPECS: Spec[] = [
  { id: 'ghl', name: 'GHL', recordFor: 'Lead and opportunity status', slices: {
    'renee-okafor': { facts: [{ kind: 'lead', value: 'Won', detail: 'IPBC opportunity' }], events: [{ at: '2026-08-02T16:00:00.000Z', kind: 'opportunity', summary: 'Opportunity marked Won', ref: null }] },
    'marcus-bell': { facts: [{ kind: 'lead', value: 'Won', detail: 'AI annual membership' }], events: [] },
    'dana-whitfield': { facts: [{ kind: 'lead', value: 'Won', detail: 'AI monthly membership' }], events: [] },
  } },
  { id: 'app_colaberry', name: 'app.colaberry', recordFor: 'Registration, enrollment and academic progress', slices: {
    'renee-okafor': { facts: [{ kind: 'academic', value: 'Active', detail: 'IPBC, attending' }, { kind: 'placement', value: 'Not placed', detail: null }],
      events: [{ at: '2026-11-25T14:00:00.000Z', kind: 'attendance', summary: 'Attended IPBC session', ref: null }] },
    'marcus-bell': { facts: [{ kind: 'academic', value: 'Not activated', detail: 'No cohort assigned' }, { kind: 'placement', value: 'Not started', detail: null }], events: [] },
    'dana-whitfield': { facts: [{ kind: 'academic', value: 'Active', detail: 'November AI cohort' }, { kind: 'placement', value: 'Not started', detail: null }], events: [] },
  } },
  { id: 'retool', name: 'Retool', recordFor: 'Internal administration', slices: {} },
  { id: 'tfc', name: 'TFC portal', recordFor: 'TFC contract status', slices: {
    'renee-okafor': { facts: [{ kind: 'contract', value: 'Cancelled by TFC', detail: 'Reason on record: nonpayment. Charge-off not confirmed.' }],
      events: [{ at: '2026-10-30T15:00:00.000Z', kind: 'contract', summary: 'Contract cancelled by TFC', ref: null }] },
  } },
  { id: 'paysimple', name: 'PaySimple', recordFor: 'Transactions and recurring payments', slices: {
    'marcus-bell': { facts: [{ kind: 'financial', value: 'Paid', detail: 'Annual membership' }], events: [{ at: '2026-11-24T16:30:00.000Z', kind: 'payment', summary: 'Annual membership payment cleared', ref: null }] },
    'dana-whitfield': { facts: [{ kind: 'financial', value: 'Payment failing', detail: 'Monthly payment failed twice' }], events: [{ at: '2026-11-26T12:00:00.000Z', kind: 'payment', summary: 'Recurring payment failed', ref: null }] },
  } },
  { id: 'gmail', name: 'Gmail', recordFor: 'Email', slices: {
    'renee-okafor': { facts: [], events: [{ at: '2026-11-12T18:20:00.000Z', kind: 'email', summary: 'Asked whether she can keep attending IPBC (unanswered)', ref: null }] },
  } },
  { id: 'zendesk', name: 'Zendesk', recordFor: 'Support tickets', slices: {
    'renee-okafor': { facts: [], events: [{ at: '2026-11-18T17:00:00.000Z', kind: 'ticket', summary: 'Ticket opened: TFC notices', ref: null }] },
  } },
  { id: 'sheets', name: 'Google Sheets', recordFor: 'Supplementary tracking', slices: {} },
];

function matches(p: SamplePerson, systemId: string, q: PersonQuery): boolean {
  if ('email' in q) return p.email === q.email.trim().toLowerCase();
  if ('phone' in q) return p.phone.replace(/\D/g, '') === q.phone.replace(/\D/g, '');
  return systemId === q.systemId;
}

function makeFixture(spec: Spec): SourceAdapter {
  const idFor = (p: SamplePerson) => `${spec.id}-${p.key}`;
  const known = PEOPLE.filter((p) => spec.slices[p.key]);
  const byId = new Map(known.map((p) => [idFor(p), p]));
  return {
    id: spec.id, name: spec.name, recordFor: spec.recordFor, connection: 'fixture',
    health: async () => ({ status: 'not_connected', error_class: null }),
    lastSyncedAt: async () => null,
    findPerson: async (q) => known.filter((p) => matches(p, idFor(p), q))
      .map((p): SourcePersonRef => ({ system: spec.id, system_id: idFor(p), email: p.email, phone: p.phone, display_name: p.name })),
    searchName: async (name) => known.filter((p) => name.trim().length >= 2 && p.name.toLowerCase().includes(name.trim().toLowerCase()))
      .map((p): SourcePersonRef => ({ system: spec.id, system_id: idFor(p), email: p.email, phone: p.phone, display_name: p.name })),
    statusFacts: async (systemId) => {
      const p = byId.get(systemId);
      return p ? spec.slices[p.key]!.facts.map((f) => ({ ...f, system: spec.id, as_of: AS_OF })) : [];
    },
    history: async (systemId) => {
      const p = byId.get(systemId);
      return p ? spec.slices[p.key]!.events.map((e) => ({ ...e, system: spec.id })) : [];
    },
  };
}

export const FIXTURE_ADAPTERS: readonly SourceAdapter[] = SPECS.map(makeFixture);
