import { MGMT_ROLES, MGMT_ROLE_DEFS, isMgmtRole, type MgmtRole } from '../access/mgmtRoles';

/**
 * SYNAPSE role tabs (AB1.1, CC-20261205-sch1; design docs/synapse/SYNAPSE_AGENT_BUILDER_FLOW.html, Ali 2026-12-08).
 *
 * Every management role gets a SYNAPSE tab named after it. The person who holds a role decides capability proposals for the
 * agent domains that role covers ("Do I need this functionality?"); Ali's Owner tab holds the final approvals and, for his
 * account only, a "View as" dropdown that shows any role's tab exactly as its holder sees it. Acting from View as is allowed
 * and is recorded as Ali (FLOW page: "approving from it still records Ali as the approver").
 *
 * Pure: no I/O. The access it computes comes only from the signed-in identity, never from anything the caller sends, except
 * the `as` role, which only a View as account may pass.
 */

/** Which agent domains each role decides for. M0 decision 1A (Ali, 2026-12-08): Revenue -> sales, Support -> learner_success. */
export const ROLE_DOMAINS: Readonly<Record<MgmtRole, readonly string[]>> = Object.freeze({
  owner: [], admin: [], lead_intake: [], community_organizer: [], mentor: [],
  admissions: ['admissions'], curriculum: ['curriculum'], marketing: ['marketing'], platform: ['platform'],
  executive: ['executive'], product_experience: ['product_experience'], communications: ['communications'],
  recruiter: ['recruiting'], internship_review: ['internship'], revenue: ['sales'], support: ['learner_success'],
  gov_proposals: [], // GV2.2: the gov proposals lead decides gov packages (Gov Contracts section), no agent domain
});

/** Domains no role covers (website): their proposals go straight to the final approver. */
export const DOMAINS_WITHOUT_ROLE: readonly string[] = ['website'];

const list = (raw: string | undefined, fallback: string[]): string[] => {
  const out = (raw || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  return out.length ? out : fallback;
};
/** Ali, 2026-12-08: "For my account only I want to see a drop down". ROLE_VIEW_AS_EMAILS overrides; default Ali. */
export const viewAsEmails = (raw: string | undefined = process.env.ROLE_VIEW_AS_EMAILS): string[] => list(raw, ['ali@colaberry.com']);
/** Who gives the FINAL capability approval ("then the request comes to me"). CAPABILITY_FINAL_APPROVERS overrides; default Ali. */
export const finalApproverEmails = (raw: string | undefined = process.env.CAPABILITY_FINAL_APPROVERS): string[] => list(raw, ['ali@colaberry.com']);

/**
 * `agentDomains` is every domain the person manages OR builds (BoardIdentity.agentDomains). `builtDomains` is only the ones they
 * build (intended_builder). RND-43 (CC-20261222-r7k2): the manager step used to subtract `agentDomains`, which holds the domains a
 * person manages, so every recorded domain manager (Swati: curriculum) lost the step. Absent `builtDomains` falls back to
 * `agentDomains` (the old, stricter reading), so a caller that does not know who builds what can never widen access.
 */
export interface RoleViewer { email: string; mgmtRole?: string | null; agentDomains: readonly string[]; builtDomains?: readonly string[] }

/** The domains this person decides for as a manager. Never a domain they build themselves (no one approves their own). */
export function managerDomains(who: RoleViewer): string[] {
  if (!isMgmtRole(who.mgmtRole)) return [];
  const mine = new Set(who.builtDomains ?? who.agentDomains);
  return ROLE_DOMAINS[who.mgmtRole].filter((d) => !mine.has(d));
}

export const isOwnerViewer = (who: Pick<RoleViewer, 'email'>): boolean => viewAsEmails().includes(who.email.trim().toLowerCase());
export const isFinalApprover = (who: Pick<RoleViewer, 'email'>): boolean => finalApproverEmails().includes(who.email.trim().toLowerCase());

export interface RoleTab {
  /** The role whose tab this is ('owner' for the Owner tab). */
  role: MgmtRole;
  label: string;
  /** The domains whose proposals this tab decides (the Owner tab: every domain). */
  domains: string[];
  /** True when an owner is looking at another role's tab through View as. */
  viewingAs: boolean;
  /** True for a View as account: the dropdown is drawn. */
  canViewAs: boolean;
  /** The roles the dropdown lists, label first (all 16), only when canViewAs. */
  roles: Array<{ role: MgmtRole; label: string; domains: string[] }>;
}

export class RoleTabError extends Error {
  constructor(message: string, readonly status: number, readonly errorClass: string) { super(message); this.name = 'RoleTabError'; }
}

const roleList = () => MGMT_ROLES.map((r) => ({ role: r, label: MGMT_ROLE_DEFS[r].label, domains: [...ROLE_DOMAINS[r]] }));

/**
 * The tab this person sees, or null when they hold no role and are not a View as account (an intern sees only their build).
 * `as`: a role key; only a View as account may pass one (403 otherwise), and an unknown role is a 400.
 */
export function roleTabFor(who: RoleViewer, allDomains: readonly string[], as?: string | null): RoleTab | null {
  const owner = isOwnerViewer(who);
  if (as) {
    if (!owner) throw new RoleTabError('Only Ali can view another role\'s tab.', 403, 'NotAViewAsAccount');
    if (!isMgmtRole(as)) throw new RoleTabError('That is not a management role.', 400, 'UnknownRole');
    if (as !== 'owner') return { role: as, label: MGMT_ROLE_DEFS[as].label, domains: [...ROLE_DOMAINS[as]], viewingAs: true, canViewAs: true, roles: roleList() };
  }
  if (owner) return { role: 'owner', label: MGMT_ROLE_DEFS.owner.label, domains: [...allDomains].sort(), viewingAs: false, canViewAs: true, roles: roleList() };
  if (!isMgmtRole(who.mgmtRole)) return null;
  return { role: who.mgmtRole, label: MGMT_ROLE_DEFS[who.mgmtRole].label, domains: managerDomains(who), viewingAs: false, canViewAs: false, roles: [] };
}
