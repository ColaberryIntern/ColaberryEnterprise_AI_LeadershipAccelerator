/**
 * Resolves one Enterprise student (a platform enrollment id) to each live system's record and records the links
 * (AO3.3). Idempotent: rows are unique on (enterprise_ref, system, system_id) and written with ignoreDuplicates, so a
 * re-run inserts nothing twice and never overwrites a person's decision. A system that is down or not connected
 * links nothing and says why; fixtures (sample people) are never linked to a real student.
 */
import AdmissionsOpsIdentityLink from '../../../models/AdmissionsOpsIdentityLink';
import { allSources, source } from '../sources/sourceRegistry';
import { SourceError, type SourcePersonRef, type SystemId } from '../sources/sourceTypes';
import { decide, type MatchDecision } from './matcher';

export type SystemOutcome = { system: SystemId; outcome: MatchDecision['kind'] | 'skipped'; detail: string | null };
export interface ResolveResult { enterprise_ref: string; found: boolean; systems: SystemOutcome[] }

const norm = (e: string | null) => (e ?? '').trim().toLowerCase();
const failClass = (err: unknown) => (err instanceof SourceError ? err.error_class : 'UpstreamUnavailable');
function warn(event: string, enterpriseRef: string, err: unknown): void {
  console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event, outcome: 'failure',
    error_class: failClass(err), context: { enterprise_ref: enterpriseRef } }));
}

/**
 * Order of rules, strongest first:
 *   1. ID: the platform record already stores this system's id, and that id exists there -> link, system_id, high.
 *   2. email / phone through the matcher (matcher.ts).
 *   3. Possible duplicates: other platform records with the same name are queued for a person, never linked.
 */
export async function resolveIdentity(enterpriseRef: string): Promise<ResolveResult> {
  const platform = source('app_colaberry');
  const [anchor] = await platform.findPerson({ systemId: enterpriseRef });
  if (!anchor) return { enterprise_ref: enterpriseRef, found: false, systems: [] };
  let storedIds: Partial<Record<SystemId, string>> = {};
  try { storedIds = await platform.linkedIds(enterpriseRef); } catch (err) { warn('admissions_ops_identity_linked_ids_failed', enterpriseRef, err); }
  const systems: SystemOutcome[] = [];
  for (const s of allSources()) {
    const id = s.adapter.id;
    if (id === 'app_colaberry') continue;
    if (s.adapter.connection !== 'live') { systems.push({ system: id, outcome: 'skipped', detail: 'not connected' }); continue; }
    // Only the SOURCE reads are caught here (a system that is down is skipped and says why). Our own database writes
    // below are outside the catch, so a write failure surfaces as a 500 instead of masquerading as a source outage.
    let byId: SourcePersonRef[] = [];
    let candidates: SourcePersonRef[] = [];
    try {
      const stored = storedIds[id];
      byId = stored ? await s.findPerson({ systemId: stored }) : [];
      if (byId.length !== 1) {
        if (anchor.email) candidates = candidates.concat(await s.findPerson({ email: anchor.email }));
        if (anchor.phone) candidates = candidates.concat(await s.findPerson({ phone: anchor.phone }));
      }
    } catch (err) {
      systems.push({ system: id, outcome: 'skipped', detail: failClass(err) });
      continue;
    }
    if (byId.length === 1) {
      await AdmissionsOpsIdentityLink.bulkCreate([{ enterprise_ref: enterpriseRef, system: id, system_id: byId[0].system_id, match_method: 'system_id',
        confidence: 'high', status: 'linked', reason: null }], { ignoreDuplicates: true });
      systems.push({ system: id, outcome: 'link', detail: 'matched on the stored id' });
      continue;
    }
    const d = decide(id, { email: anchor.email, phone: anchor.phone }, candidates);
    if (d.kind === 'link') {
      await AdmissionsOpsIdentityLink.bulkCreate([{ enterprise_ref: enterpriseRef, system: id, system_id: d.system_id, match_method: d.method,
        confidence: d.confidence, status: 'linked', reason: null }], { ignoreDuplicates: true });
    } else if (d.kind === 'needs_review') {
      await AdmissionsOpsIdentityLink.bulkCreate(d.candidates.map((cid) => ({ enterprise_ref: enterpriseRef, system: id, system_id: cid,
        match_method: d.method, confidence: 'low' as const, status: 'needs_review' as const, reason: d.reason })), { ignoreDuplicates: true });
    }
    systems.push({ system: id, outcome: d.kind, detail: d.kind === 'needs_review' ? d.reason : null });
  }
  let sameName: SourcePersonRef[] = [];
  try { sameName = await platform.sameName(enterpriseRef); } catch (err) { warn('admissions_ops_identity_same_name_failed', enterpriseRef, err); }
  const dupes = sameName.filter((c) => c.system_id !== enterpriseRef);
  if (dupes.length) {
    await AdmissionsOpsIdentityLink.bulkCreate(dupes.map((c) => ({ enterprise_ref: enterpriseRef, system: 'app_colaberry' as const, system_id: c.system_id,
      match_method: 'name' as const, confidence: 'low' as const, status: 'needs_review' as const,
      reason: norm(c.email) && norm(c.email) === norm(anchor.email) ? 'same name and email: possible duplicate enrollment' : 'same name, different email: possible duplicate' })),
    { ignoreDuplicates: true });
    systems.unshift({ system: 'app_colaberry', outcome: 'needs_review', detail: `${dupes.length} possible duplicate${dupes.length === 1 ? '' : 's'} by name` });
  }
  return { enterprise_ref: enterpriseRef, found: true, systems };
}

export async function reviewQueue(): Promise<Array<{ id: string; enterprise_ref: string; system: string; system_id: string; reason: string | null; created_at: Date }>> {
  const rows = await AdmissionsOpsIdentityLink.findAll({ where: { status: 'needs_review' }, order: [['created_at', 'ASC']], limit: 200 });
  return rows.map((r) => ({ id: r.id, enterprise_ref: r.enterprise_ref, system: r.system, system_id: r.system_id, reason: r.reason, created_at: r.created_at }));
}

export type LinkDecision = { status: 'decided'; id: string; result: 'linked' | 'rejected'; already: boolean } | { status: 'not_found' };

/** A person confirms or rejects a queued candidate. Only a needs_review row changes; deciding again returns the first decision. */
export async function decideLink(id: string, decision: 'confirm' | 'reject', decidedBy: string): Promise<LinkDecision> {
  const row = await AdmissionsOpsIdentityLink.findByPk(id);
  if (!row) return { status: 'not_found' };
  if (row.status !== 'needs_review') return { status: 'decided', id, result: row.status === 'linked' ? 'linked' : 'rejected', already: true };
  const result = decision === 'confirm' ? 'linked' : 'rejected';
  const [changed] = await AdmissionsOpsIdentityLink.update(
    { status: result, match_method: 'manual', confidence: decision === 'confirm' ? 'high' : 'low', decided_by: decidedBy, decided_at: new Date() },
    { where: { id, status: 'needs_review' } },
  );
  if (changed === 0) {
    const now = await AdmissionsOpsIdentityLink.findByPk(id);
    return { status: 'decided', id, result: now?.status === 'linked' ? 'linked' : 'rejected', already: true };
  }
  return { status: 'decided', id, result, already: false };
}
