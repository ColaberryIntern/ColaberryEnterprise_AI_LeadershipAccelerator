/**
 * Student 360 (AO4.2): read one student from every system and hand the reads to the pure assembler. Read only.
 *
 *   A real student (a platform enrollment id):
 *     app.colaberry is read with the student's own id. Every other system is read ONLY through a CONFIRMED identity
 *     link (AO3.3), whose id came from that system's own findPerson, so PaySimple's statusFacts is never called with
 *     an id PaySimple did not hand us. A fixture (not connected) system is never read: it is listed as not connected.
 *     A system that throws is "down" with its error class and last good sync, never an empty card.
 *     Unknown student -> null (404). If app.colaberry itself is down, the page still renders from the links, with
 *     app.colaberry shown as down.
 *   A sample student (sample-*): built from the Students sample row, labelled sample everywhere, so the two screens
 *   show the same figures.
 *
 * Failure modes handled: a source timeout/outage/auth error (down), no link (not_linked), freshness unavailable
 * (sync times null). Not handled here: our own database failing on the link read, which surfaces as a 500.
 */
import AdmissionsOpsIdentityLink from '../../../models/AdmissionsOpsIdentityLink';
import { readSystems } from '../sources/freshnessService';
import { allSources, type GuardedSource } from '../sources/sourceRegistry';
import { SourceError, type SourcePersonRef, type SystemId } from '../sources/sourceTypes';
import { buildStudentsSample } from './rosterSample';
import { buildCards, buildLead, mergeHistory, verifiedAndUnknown, type SystemRead } from './student360Assemble';
import { STATUS_KINDS, type Student360Payload, type StatusKind } from './student360Schema';
import type { StudentRow } from './studentsSchema';

const failClass = (err: unknown) => (err instanceof SourceError ? err.error_class : 'UpstreamUnavailable');
const MATCH_WORDS: Record<string, string> = { email: 'matched on email', phone: 'matched on phone', system_id: 'matched on the stored id', manual: 'confirmed by a person' };

async function syncTimes(now: Date): Promise<Map<SystemId, string | null>> {
  try { return new Map((await readSystems(now)).map((s) => [s.id, s.synced_at])); } catch (err) {
    console.warn(JSON.stringify({ timestamp: now.toISOString(), level: 'warn', service: 'backend', event: 'admissions_ops_360_freshness_failed', outcome: 'failure', error_class: failClass(err), context: {} }));
    return new Map();
  }
}

async function readOne(s: GuardedSource, ids: string[], base: Omit<SystemRead, 'state' | 'error_class' | 'facts' | 'events'>, ref: string): Promise<SystemRead> {
  try {
    const parts = await Promise.all(ids.map(async (id) => ({ facts: await s.statusFacts(id), events: await s.history(id) })));
    return { ...base, state: 'ok', error_class: null, facts: parts.flatMap((p) => p.facts), events: parts.flatMap((p) => p.events) };
  } catch (err) {
    console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'admissions_ops_360_system_failed', outcome: 'failure', error_class: failClass(err), context: { system: s.adapter.id, enterprise_ref: ref } }));
    return { ...base, state: 'down', error_class: failClass(err), facts: [], events: [] };
  }
}

export async function buildStudent360(ref: string, now: Date = new Date()): Promise<Student360Payload | null> {
  if (ref.startsWith('sample-')) return buildSample360(ref, now);
  const sources = allSources();
  const platform = sources.find((s) => s.adapter.id === 'app_colaberry');
  let anchor: SourcePersonRef | undefined;
  let platformError: string | null = null;
  if (platform?.adapter.connection === 'live') {
    try { [anchor] = await platform.findPerson({ systemId: ref }); } catch (err) { platformError = failClass(err); }
  }
  if (!anchor && !platformError) return null;
  const [links, synced] = await Promise.all([AdmissionsOpsIdentityLink.findAll({ where: { enterprise_ref: ref }, order: [['created_at', 'ASC']] }), syncTimes(now)]);
  const reads = await Promise.all(sources.map(async (s): Promise<SystemRead> => {
    const id = s.adapter.id;
    const mine = links.filter((l) => l.system === id && l.status === 'linked');
    const base = { system: id, name: s.adapter.name, record_ids: id === 'app_colaberry' ? [ref] : mine.map((l) => l.system_id), match: mine[0] ? MATCH_WORDS[mine[0].match_method] ?? null : null, synced_at: synced.get(id) ?? null };
    const quiet = { error_class: null, facts: [], events: [] };
    if (s.adapter.connection !== 'live') return { ...base, ...quiet, record_ids: [], match: null, state: 'not_connected' };
    if (id === 'app_colaberry' && platformError) return { ...base, state: 'down', error_class: platformError, facts: [], events: [] };
    if (!base.record_ids.length) return { ...base, ...quiet, state: 'not_linked' };
    return readOne(s, base.record_ids, base, ref);
  }));
  const { verified, not_known } = verifiedAndUnknown(reads);
  return {
    sample: false, generated_at: now.toISOString(),
    identity: {
      enterprise_ref: ref, name: anchor?.display_name || ref, email: anchor?.email ?? null, phone: anchor?.phone ?? null, program: null,
      links: links.map((l) => ({ id: l.id ?? null, system: l.system as SystemId, system_id: l.system_id, match_method: l.match_method, confidence: l.confidence, status: l.status, reason: l.reason ?? null })),
    },
    cards: buildCards(reads), lead: buildLead(reads, now.toISOString()), systems: reads.map(publicRead), history: mergeHistory(reads), verified, not_known,
    open_items: [
      ...links.filter((l) => l.status === 'needs_review').map((l) => ({ kind: 'identity_review' as const, system: l.system as SystemId, text: `Possible match in ${nameOf(reads, l.system)} waiting for review: ${l.reason ?? 'unconfirmed'}.` })),
      ...reads.filter((r) => r.state === 'down').map((r) => ({ kind: 'source_down' as const, system: r.system, text: `${r.name} did not answer; check again before relying on it.` })),
    ],
  };
}

const nameOf = (reads: SystemRead[], id: string) => reads.find((r) => r.system === id)?.name ?? id;
const publicRead = (r: SystemRead) => ({ system: r.system, name: r.name, state: r.state, error_class: r.error_class, record_ids: r.record_ids, synced_at: r.synced_at });

/** The sample person, from the same row the Students list shows: each cell becomes a fact of the system it names. */
export function buildSample360(ref: string, now: Date): Student360Payload | null {
  const row = buildStudentsSample(now).rows.find((r) => r.ref === ref);
  if (!row) return null;
  const reads: SystemRead[] = allSources().map((s) => sampleRead(row, s.adapter, now));
  const notApplicable = STATUS_KINDS.filter((k) => row[k].source === null);
  const { verified, not_known } = verifiedAndUnknown(reads);
  return {
    sample: true, generated_at: now.toISOString(),
    identity: { enterprise_ref: ref, name: row.name, email: null, phone: null, program: row.program, links: [] },
    cards: buildCards(reads, notApplicable), lead: buildLead(reads, now.toISOString()), systems: reads.map(publicRead), history: mergeHistory(reads), verified, not_known,
    open_items: row.needs_attention ? [{ kind: 'attention', system: null, text: row.needs_attention }] : [],
  };
}

function sampleRead(row: StudentRow, adapter: GuardedSource['adapter'], now: Date): SystemRead {
  const { id, name } = adapter;
  const kinds = STATUS_KINDS.filter((k) => row[k].source === id);
  const facts = kinds.map((k: StatusKind) => ({ system: id, kind: k, value: row[k].value, detail: row[k].detail, as_of: row[k].as_of ?? now.toISOString() }));
  const events = [
    ...kinds.filter((k) => row[k].as_of).map((k) => ({ system: id, at: row[k].as_of as string, kind: 'status', summary: `${k[0].toUpperCase()}${k.slice(1)} status recorded: ${row[k].value}`, ref: null })),
    ...(row.last_contact?.source === id ? [{ system: id, at: row.last_contact.at, kind: 'contact', summary: row.last_contact.summary, ref: null }] : []),
  ];
  const used = facts.length > 0 || events.length > 0;
  const latest = [...facts.map((f) => f.as_of), ...events.map((e) => e.at)].sort().pop() ?? null;
  return { system: id, name, state: used ? 'sample' : adapter.connection === 'live' ? 'not_linked' : 'not_connected', error_class: null, record_ids: used ? [`${id}-${row.ref}`] : [], match: null, facts, events, synced_at: used ? latest : null };
}
