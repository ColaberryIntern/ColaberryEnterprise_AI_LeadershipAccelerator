/**
 * Universal search (AO4.1). One query, read against every CONNECTED system that can answer that key; a fixture
 * ("not connected") system is listed as not connected and never searched, so a sample person can never appear as a
 * real result. A system that fails is listed as skipped with its error class (an outage is never "no results").
 * Each hit carries the Enterprise student it belongs to: the platform record itself, or a CONFIRMED identity link
 * (AO3.3). An unlinked record in another system is still shown, with enterprise_ref null. Read only.
 */
import AdmissionsOpsIdentityLink from '../../../models/AdmissionsOpsIdentityLink';
import { allSources, type GuardedSource } from '../sources/sourceRegistry';
import { SourceError, type SourcePersonRef, type SystemId } from '../sources/sourceTypes';
import { classify, tfcNumber, type SEARCH_KEYS, type SearchKey } from './searchQuery';

export interface SearchHit { system: SystemId; system_id: string; display_name: string; email: string | null; phone: string | null; enterprise_ref: string | null }
export interface SearchResult {
  query: string; by: SearchKey; hits: SearchHit[];
  /** Systems that could answer this key but are not connected yet. */
  not_connected: SystemId[];
  skipped: Array<{ system: SystemId; error_class: string }>;
}

/** Which systems a key is asked of, and how. null means "this system cannot answer this key". */
function askerFor(by: SearchKey, q: string, s: GuardedSource): (() => Promise<SourcePersonRef[]>) | null {
  const id = s.adapter.id;
  switch (by) {
    case 'email': return () => s.findPerson({ email: q });
    case 'phone': return () => s.findPerson({ phone: q });
    case 'name': return s.adapter.searchName ? () => s.searchName(q) : null;
    case 'student_id': return id === 'app_colaberry' ? () => s.findPerson({ systemId: q }) : null;
    case 'ghl_contact': return id === 'ghl' ? () => s.findPerson({ systemId: q }) : null;
    case 'tfc_contract': return id === 'tfc' ? () => s.findPerson({ systemId: tfcNumber(q) }) : null;
    default: return null;
  }
}

async function enterpriseRefs(hits: SourcePersonRef[]): Promise<Map<string, string>> {
  const others = hits.filter((h) => h.system !== 'app_colaberry');
  if (!others.length) return new Map();
  const rows = await AdmissionsOpsIdentityLink.findAll({
    where: { status: 'linked', system_id: others.map((h) => h.system_id) },
    attributes: ['enterprise_ref', 'system', 'system_id'],
  });
  return new Map(rows.map((r) => [`${r.system}:${r.system_id}`, r.enterprise_ref]));
}

export async function searchStudents(q: string, byParam: (typeof SEARCH_KEYS)[number]): Promise<SearchResult> {
  const by = classify(q, byParam);
  const notConnected: SystemId[] = [];
  const skipped: SearchResult['skipped'] = [];
  const found: SourcePersonRef[] = [];
  await Promise.all(allSources().map(async (s) => {
    const ask = askerFor(by, q, s);
    if (!ask) return;
    if (s.adapter.connection !== 'live') { notConnected.push(s.adapter.id); return; }
    try { found.push(...await ask()); } catch (err) {
      const errorClass = err instanceof SourceError ? err.error_class : 'UpstreamUnavailable';
      skipped.push({ system: s.adapter.id, error_class: errorClass });
      console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'admissions_ops_search_system_failed',
        outcome: 'failure', error_class: errorClass, context: { system: s.adapter.id, by } }));
    }
  }));
  const unique = [...new Map(found.map((h) => [`${h.system}:${h.system_id}`, h])).values()];
  const refs = await enterpriseRefs(unique);
  const hits = unique.map((h): SearchHit => ({
    system: h.system, system_id: h.system_id, display_name: h.display_name, email: h.email, phone: h.phone,
    enterprise_ref: h.system === 'app_colaberry' ? h.system_id : refs.get(`${h.system}:${h.system_id}`) ?? null,
  })).sort((a, b) => a.display_name.localeCompare(b.display_name) || a.system.localeCompare(b.system));
  return { query: q, by, hits, not_connected: notConnected.sort(), skipped: skipped.sort((a, b) => a.system.localeCompare(b.system)) };
}
