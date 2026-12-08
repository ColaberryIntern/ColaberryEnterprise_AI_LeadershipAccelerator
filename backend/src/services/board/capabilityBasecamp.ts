import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';

/**
 * ONE Basecamp group per capability (AB4.2, CC-20261205-sch1). When a capability is approved, a group for it opens in the
 * internship project's "Intern Requests" list (the list every request ticket already lands in), and every request filed
 * against that capability opens its ticket in that group instead of the loose Tools / Change Requests groups.
 * (Assumption, logged: "the intern's build list" is this list; interns have no per-person build list in Basecamp today.)
 *
 * Idempotency, in order: (1) the stored group (agent_capability_bc_groups); (2) a group of the same name already in the list
 * (found by name before any POST); (3) a new one. Concurrent calls for one capability in this process share one promise,
 * and the store keeps the first row (ON CONFLICT DO NOTHING, then read back). Approving twice makes one group.
 * Failure: Basecamp calls go through basecampClient (30 s timeout per try; GET and refused 429/503 retried with a cap; a POST
 * that timed out is never retried). A failure throws to the caller and stores nothing, so the next call tries again; the
 * callers log it and carry on (the approval stands, the ticket opens in the old group).
 */
export interface GroupDeps {
  stored(domainKey: string, capabilityKey: string): Promise<number | null>;
  findOrCreate(name: string): Promise<{ id: number }>;
  save(domainKey: string, capabilityKey: string, groupId: number): Promise<number>;
}

/** Pure: the group's name. The capability key keeps two capabilities with the same title apart. */
export function groupName(title: string, capabilityKey: string): string {
  const t = title.replace(/\s+/g, ' ').trim().slice(0, 120);
  return `Capability: ${t} [${capabilityKey.slice(0, 120)}]`;
}

export const sqlGroupDeps = (): GroupDeps => ({
  async stored(domainKey, capabilityKey) {
    const rows = (await sequelize.query(`SELECT group_id::text AS "id" FROM agent_capability_bc_groups WHERE domain_key = :domainKey AND capability_key = :capabilityKey`,
      { replacements: { domainKey, capabilityKey }, type: QueryTypes.SELECT })) as Array<{ id: string }>;
    return rows[0] ? Number(rows[0].id) : null;
  },
  async findOrCreate(name) {
    const { findOrCreateGroup } = await import('../ops/internRequestTickets');
    return findOrCreateGroup(name);
  },
  async save(domainKey, capabilityKey, groupId) {
    await sequelize.query(`INSERT INTO agent_capability_bc_groups (domain_key, capability_key, group_id) VALUES (:domainKey, :capabilityKey, :groupId)
      ON CONFLICT (domain_key, capability_key) DO NOTHING`, { replacements: { domainKey, capabilityKey, groupId } });
    return (await this.stored(domainKey, capabilityKey)) ?? groupId;
  },
});

const inflight = new Map<string, Promise<number>>();

/** The capability's group id: stored, found by name, or created now. */
export async function ensureCapabilityGroup(domainKey: string, capabilityKey: string, title: string, deps: GroupDeps = sqlGroupDeps()): Promise<number> {
  const key = `${domainKey}\u0000${capabilityKey}`;
  const running = inflight.get(key);
  if (running) return running;
  const p = (async () => {
    const have = await deps.stored(domainKey, capabilityKey);
    if (have != null) return have;
    const g = await deps.findOrCreate(groupName(title, capabilityKey));
    return deps.save(domainKey, capabilityKey, g.id);
  })();
  inflight.set(key, p);
  try { return await p; } finally { inflight.delete(key); }
}

/** After a final approval: open the group now, so it is there before the first request. Never throws (logged). */
export async function groupOnApproval(p: { domainKey: string; capabilityKey: string; title: string }, deps?: GroupDeps): Promise<number | null> {
  try {
    const id = await ensureCapabilityGroup(p.domainKey, p.capabilityKey, p.title, deps);
    console.log(JSON.stringify({ level: 'info', service: 'backend', event: 'capability_bc_group', outcome: 'success', context: { capabilityKey: p.capabilityKey, groupId: id } }));
    return id;
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'capability_bc_group_failed', outcome: 'failure',
      error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context: { capabilityKey: p.capabilityKey } }));
    return null;
  }
}

/**
 * The group a request's ticket opens in: its capability's, or null (the old Tools / Change Requests group). Waits for a link
 * written by the filing a moment earlier. Never throws: a failure falls back to the old group (logged).
 */
export async function groupForRequest(requestId: string): Promise<number | null> {
  try {
    const { linkFor } = await import('./capabilityRequests');
    const link = await linkFor(requestId);
    if (!link) return null;
    const { sqlProposalStore } = await import('../agentDomain/capabilityProposalStore');
    const p = (await sqlProposalStore.list([link.domainKey])).find((x) => x.capabilityKey === link.capabilityKey);
    return await ensureCapabilityGroup(link.domainKey, link.capabilityKey, p?.title ?? link.capabilityKey);
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'capability_bc_group_for_request_failed', outcome: 'failure',
      error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context: { requestId } }));
    return null;
  }
}
