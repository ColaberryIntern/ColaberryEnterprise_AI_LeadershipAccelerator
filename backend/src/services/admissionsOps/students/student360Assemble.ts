/**
 * Student 360's pure core (AO4.2). Given how each system was read for one student, build the four status cards, one
 * history, and the "verified / not known" lines. Deterministic: same reads in, same payload out; no I/O, no clock.
 *
 *   A status card is built ONLY from facts of its own kind. Nothing here reads another card, so a cancelled contract
 *   beside an active academic status shows both exactly as their systems state them.
 *   A card with no facts says WHY, from the read of the system that should have answered it:
 *     that system did not answer            -> down (with the last good sync), never empty
 *     that system is not connected          -> not_connected
 *     no record of it is linked to the student -> not_linked
 *     it was read and holds nothing          -> not_recorded
 *     the programme has no such status       -> not_applicable (sample only, where the roster says so)
 */
import type { SourceEvent, StatusFact, SystemId } from '../sources/sourceTypes';
import { STATUS_KINDS, type CardState, type LeadLine, type ReadState, type StatusCard, type StatusKind } from './student360Schema';

export interface SystemRead {
  system: SystemId;
  name: string;
  state: ReadState;
  error_class: string | null;
  record_ids: string[];
  /** How the linked record was matched, for the verified line ("matched on email"). null for the system of record. */
  match: string | null;
  facts: StatusFact[];
  events: SourceEvent[];
  synced_at: string | null;
}

/** Which system is expected to state each status. A fact from any other system still shows, naming that system. */
export const OWNER: Record<StatusKind, SystemId> = { academic: 'app_colaberry', contract: 'tfc', financial: 'paysimple', placement: 'app_colaberry' };
/** A source's time as offset ISO, or null when it is not a time at all (a source's own format is not our contract). */
export function isoOrNull(t: string | null | undefined): string | null {
  if (!t) return null;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const NOUN: Record<StatusKind, string> = { academic: 'academic status', contract: 'contract status', financial: 'payment status', placement: 'placement status' };

function emptyCard(kind: StatusKind, owner: SystemRead | undefined, notApplicable: boolean): StatusCard {
  const base = { kind, facts: [], source: owner?.system ?? OWNER[kind], synced_at: owner?.synced_at ?? null };
  const name = owner?.name ?? OWNER[kind];
  if (notApplicable) return { ...base, source: null, synced_at: null, state: 'not_applicable', note: `No system records a ${NOUN[kind]} for this programme.` };
  const say = (state: CardState, note: string): StatusCard => ({ ...base, state, note });
  switch (owner?.state) {
    case 'down': return say('down', `${name} did not answer (${owner.error_class ?? 'UpstreamUnavailable'}), so the ${NOUN[kind]} is not known right now.`);
    case 'not_linked': return say('not_linked', `No ${name} record is linked to this student yet, so the ${NOUN[kind]} is not known.`);
    case 'ok': case 'sample': return say('not_recorded', `${name} was read and records no ${NOUN[kind]}.`);
    default: return say('not_connected', `${name} is not connected, so the ${NOUN[kind]} is not known.`);
  }
}

export function buildCard(kind: StatusKind, reads: SystemRead[], notApplicable = false): StatusCard {
  const byId = new Map(reads.map((r) => [r.system, r]));
  const facts = reads.flatMap((r) => r.facts.filter((f) => f.kind === kind).map((f) => ({ system: f.system, value: f.value, detail: f.detail, as_of: isoOrNull(f.as_of) })));
  const owner = byId.get(OWNER[kind]);
  if (!facts.length) return emptyCard(kind, owner, notApplicable);
  const from = byId.get(facts[0].system);
  const ownerDown = owner?.state === 'down' && owner.system !== facts[0].system;
  return {
    kind, facts, source: facts[0].system, synced_at: from?.synced_at ?? null,
    state: from?.state === 'sample' ? 'sample' : 'known',
    note: ownerDown ? `${owner.name} did not answer, so this may not be the whole picture.` : null,
  };
}

export function buildCards(reads: SystemRead[], notApplicable: StatusKind[] = []): Record<StatusKind, StatusCard> {
  return Object.fromEntries(STATUS_KINDS.map((k) => [k, buildCard(k, reads, notApplicable.includes(k))])) as Record<StatusKind, StatusCard>;
}

/** AO10.1: the lead line from GHL's lead fact, pulled at `pulledAt` (the caller's clock; this module has none). With
 *  no lead fact it says why, from GHL's read, exactly as an empty card does. */
export function buildLead(reads: SystemRead[], pulledAt: string): LeadLine {
  const fact = reads.flatMap((r) => r.facts.filter((f) => f.kind === 'lead').map((f) => ({ f, r })))[0];
  if (fact) return { state: fact.r.state === 'sample' ? 'sample' : 'known', system: fact.f.system, value: fact.f.value, detail: fact.f.detail, changed_at: isoOrNull(fact.f.as_of), pulled_at: pulledAt, note: null };
  const ghl = reads.find((r) => r.system === 'ghl');
  const none = (state: CardState, note: string): LeadLine => ({ state, system: 'ghl', value: null, detail: null, changed_at: null, pulled_at: null, note });
  switch (ghl?.state) {
    case 'down': return none('down', `GHL did not answer (${ghl.error_class ?? 'UpstreamUnavailable'}), so the lead stage is not known right now.`);
    case 'not_linked': return none('not_linked', 'No GHL record is linked to this student yet, so the lead stage is not known.');
    case 'ok': case 'sample': return none('not_recorded', 'GHL was read and records no lead for this student.');
    default: return none('not_connected', 'GHL is not connected, so the lead stage is not known.');
  }
}

/** Every system's events as one list, newest first; ties broken by system so the order never wobbles. */
export function mergeHistory(reads: SystemRead[]): Array<{ system: SystemId; at: string; kind: string; summary: string }> {
  // An event whose time cannot be read is left out rather than placed at a made-up time.
  return reads.flatMap((r) => r.events.flatMap((e) => { const at = isoOrNull(e.at); return at ? [{ system: e.system, at, kind: e.kind, summary: e.summary }] : []; }))
    .sort((a, b) => b.at.localeCompare(a.at) || a.system.localeCompare(b.system));
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** One line per system: what was read and confirmed, or why it is not known. Every one of the systems appears once. */
export function verifiedAndUnknown(reads: SystemRead[]): {
  verified: Array<{ system: SystemId; text: string }>;
  not_known: Array<{ system: SystemId; state: ReadState; text: string }>;
} {
  const verified: Array<{ system: SystemId; text: string }> = [];
  const notKnown: Array<{ system: SystemId; state: ReadState; text: string }> = [];
  for (const r of reads) {
    if (r.state === 'ok' || r.state === 'sample') {
      const how = r.match ? `, ${r.match}` : '';
      const prefix = r.state === 'sample' ? 'Sample: ' : '';
      verified.push({ system: r.system, text: `${prefix}${r.name} record ${r.record_ids.join(', ')}${how}: ${plural(r.facts.length, 'status')}, ${plural(r.events.length, 'event')}.` });
      continue;
    }
    const text = r.state === 'down' ? `${r.name} did not answer (${r.error_class ?? 'UpstreamUnavailable'}). Nothing from it is shown as current.`
      : r.state === 'not_linked' ? `${r.name} is connected, but no record there is linked to this student.`
        : `${r.name} is not connected, so nothing it holds about this student is known.`;
    notKnown.push({ system: r.system, state: r.state, text });
  }
  return { verified, not_known: notKnown };
}
