import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { MGMT_ROLE_DEFS, isMgmtRole } from '../access/mgmtRoles';
import type { BoardIdentity } from './boardIdentity';
import { DOMAINS_WITHOUT_ROLE, ROLE_DOMAINS, isFinalApprover, managerDomains, roleTabFor, type RoleTab } from './roleTabs';
import { STATUS_LABEL, type Actor } from '../agentDomain/capabilityProposals';
import { sqlProposalStore, type DecisionRow, type ProposalRow, type ProposalStore } from '../agentDomain/capabilityProposalStore';

/**
 * The role tab's data (AB1.1/AB1.2, CC-20261205-sch1): the tab, the proposals it shows, who holds each role and who builds each
 * domain. Reads only; every write goes through the routes and capabilityProposals' rules.
 */
export interface DomainInfo { domainKey: string; builder: string | null; roles: string[]; holders: number }
export interface ProposalView extends ProposalRow { statusLabel: string; decisions: DecisionRow[]; waitingDays: number }
export interface RoleView { tab: RoleTab | null; proposals: ProposalView[]; mine: ProposalView[]; domains: DomainInfo[] }

export function actorFor(who: BoardIdentity, viewingAs: string | null = null): Actor {
  return { email: who.email, managerDomains: managerDomains(who), buildDomains: who.agentDomains, finalApprover: isFinalApprover(who), viewingAs };
}

/** Every agent domain on record, with its builder and how many people hold a role that covers it. */
export async function loadDomains(): Promise<DomainInfo[]> {
  const projects = (await sequelize.query(`SELECT DISTINCT ON (domain_key) domain_key AS "domainKey", intended_builder AS "builder"
    FROM agent_domain_projects ORDER BY domain_key, updated_at DESC`, { type: QueryTypes.SELECT })) as Array<{ domainKey: string; builder: string | null }>;
  const holders = (await sequelize.query(`SELECT mgmt_role AS "role", COUNT(*)::int AS "n" FROM community_members
    WHERE role = 'staff' AND mgmt_role IS NOT NULL GROUP BY mgmt_role`, { type: QueryTypes.SELECT })) as Array<{ role: string; n: number }>;
  const count = new Map(holders.map((h) => [h.role, h.n]));
  return projects.map((p) => {
    const roles = Object.entries(ROLE_DOMAINS).filter(([, d]) => d.includes(p.domainKey)).map(([r]) => r);
    return { domainKey: p.domainKey, builder: p.builder, roles, holders: roles.reduce((s, r) => s + (count.get(r) ?? 0), 0) };
  });
}

const DAY = 86_400_000;
function view(rows: ProposalRow[], decisions: Map<string, DecisionRow[]>, now: number): ProposalView[] {
  return rows.map((r) => ({ ...r, statusLabel: STATUS_LABEL[r.status], decisions: decisions.get(r.id) ?? [], waitingDays: Math.floor((now - Date.parse(r.updatedAt)) / DAY) }));
}

export async function loadRoleView(who: BoardIdentity, as: string | null, store: ProposalStore = sqlProposalStore, now = Date.now()): Promise<RoleView> {
  const domains = await loadDomains();
  const allKeys = [...new Set([...domains.map((d) => d.domainKey), ...DOMAINS_WITHOUT_ROLE])];
  const tab = roleTabFor(who, allKeys, as);
  const tabRows = tab ? await store.list(tab.role === 'owner' && !tab.viewingAs ? 'all' : tab.domains) : [];
  const mineRows = who.agentDomains.length ? await store.list(who.agentDomains) : [];
  const ids = [...new Set([...tabRows, ...mineRows].map((r) => r.id))];
  const decisions = await store.decisions(ids);
  return { tab, proposals: view(tabRows, decisions, now), mine: view(mineRows, decisions, now), domains };
}

export const roleLabel = (role: string | null | undefined): string | null => (isMgmtRole(role) ? MGMT_ROLE_DEFS[role].label : null);
