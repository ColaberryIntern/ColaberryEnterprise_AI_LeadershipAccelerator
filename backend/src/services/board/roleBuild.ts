import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import type { BoardStory } from './boardStories';
import { heldForManager } from './capabilityRequests';
import { l4Verified, stageOf, trackerFor, type TrackerStage } from './workTabs';

/**
 * What the role tab and the Brief show about the BUILD (AB3.2, AB3.4, AB4.1, AB4.3; CC-20261205-sch1): each capability's
 * L0 to L4 tracker from its domain's ladder stories, the tool and change requests filed against it, and the tool requests
 * waiting on a manager's "Do I need this tool?". Reads only. A failed read costs these extras, never the role tab (logged).
 */
export interface CapabilityRequest {
  id: string; title: string; kind: string; status: string; domainKey: string; capabilityKey: string;
  managerVerdict: string | null; managerNote: string; heldForManager: boolean;
}
export interface BuildFacts {
  stories: Map<string, BoardStory[]>; requests: CapabilityRequest[];
  /** AB4.2: each capability's Basecamp group page, keyed `<domain>\u0000<capability>` (the link back from SYNAPSE). */
  groups?: Map<string, string>;
}
export interface BuildExtras { tracker: TrackerStage[] | null; stage: string | null; l4Verified: boolean; requests: CapabilityRequest[]; groupUrl: string | null }

const empty = (): BuildFacts => ({ stories: new Map(), requests: [], groups: new Map() });
export const groupKey = (domainKey: string, capabilityKey: string): string => `${domainKey}\u0000${capabilityKey}`;

/** Each domain's ladder stories (its latest project) and every request linked to a capability of these domains. */
export async function loadBuildFacts(domains: readonly string[], domainsWithoutRole: readonly string[]): Promise<BuildFacts> {
  if (!domains.length) return empty();
  try {
    const projects = (await sequelize.query(`SELECT DISTINCT ON (domain_key) domain_key AS "domainKey", student_project_id::text AS "projectId"
      FROM agent_domain_projects WHERE domain_key IN (:domains) AND student_project_id IS NOT NULL ORDER BY domain_key, updated_at DESC`,
    { replacements: { domains }, type: QueryTypes.SELECT })) as Array<{ domainKey: string; projectId: string }>;
    const { loadStories } = await import('./boardStories');
    const byProject = await loadStories(projects.map((p) => p.projectId));
    const stories = new Map(projects.map((p) => [p.domainKey, byProject.get(p.projectId) ?? []]));
    const rows = (await sequelize.query(`SELECT cr.id::text AS "id", cr.title, cr.kind, cr.status, rc.domain_key AS "domainKey", rc.capability_key AS "capabilityKey",
        rc.manager_verdict AS "managerVerdict", rc.manager_note AS "managerNote"
      FROM agent_request_capabilities rc JOIN agent_domain_change_requests cr ON cr.id = rc.request_id
      WHERE rc.domain_key IN (:domains) ORDER BY cr.requested_at DESC LIMIT 500`, { replacements: { domains }, type: QueryTypes.SELECT })) as Array<Omit<CapabilityRequest, 'heldForManager'>>;
    const requests = rows.map((r) => ({ ...r, heldForManager: heldForManager({ id: r.id, kind: r.kind, status: r.status, domain_key: r.domainKey },
      { requestId: r.id, domainKey: r.domainKey, capabilityKey: r.capabilityKey, managerVerdict: r.managerVerdict as 'approve' | 'decline' | null, managerNote: r.managerNote, managerBy: null, managerAt: null }, domainsWithoutRole) }));
    const groupRows = (await sequelize.query(`SELECT domain_key AS "domainKey", capability_key AS "capabilityKey", group_url AS "url"
      FROM agent_capability_bc_groups WHERE domain_key IN (:domains) AND group_url IS NOT NULL`, { replacements: { domains }, type: QueryTypes.SELECT })) as Array<{ domainKey: string; capabilityKey: string; url: string }>;
    const groups = new Map(groupRows.filter((g) => /^https:\/\//.test(g.url)).map((g) => [groupKey(g.domainKey, g.capabilityKey), g.url]));
    return { stories, requests, groups };
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'role_build_facts_failed', outcome: 'failure', error_class: (err as Error)?.constructor?.name ?? 'UnknownError' }));
    return empty();
  }
}

/** Pure: the build extras of one capability. */
export function extrasFor(p: { domainKey: string; capabilityKey: string }, facts: BuildFacts): BuildExtras {
  const stories = facts.stories.get(p.domainKey) ?? [];
  const tracker = trackerFor(p.domainKey, p.capabilityKey, stories);
  return { tracker, stage: stageOf(tracker), l4Verified: l4Verified(p.domainKey, p.capabilityKey, stories),
    requests: facts.requests.filter((r) => r.domainKey === p.domainKey && r.capabilityKey === p.capabilityKey),
    groupUrl: facts.groups?.get(groupKey(p.domainKey, p.capabilityKey)) ?? null };
}
