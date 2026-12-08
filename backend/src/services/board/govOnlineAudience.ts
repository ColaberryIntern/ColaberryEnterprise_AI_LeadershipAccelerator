import { govDeciders } from '../../routes/board/boardRouteKit';

/**
 * GV3.2 (Gov Contracts process, Release 3; design section "Online now + messages", approved by Ali 2026-12-08).
 * Who on the gov team sees whom in Online now, with a live dot and a Message button:
 *
 *   a gov intern   (an ACTIVE member of a gov delivery project)  sees Sharath and Ali
 *   Sharath        (holds the gov_proposals management role)     sees the interns on his contracts, and Ali
 *   Ali            (a gov decider, GOV_DECIDERS, default Ali)    sees everyone on the gov team (interns and Sharath)
 *
 * "His contracts": the gov_proposals role covers every gov contract (M0 decision 3: every package goes through Sharath's
 * facts review), the way an agent manager's role covers its domains, so Sharath sees every gov intern.
 * Kes is left out (M0 decision 6): an approver who is not a gov decider is neither seen nor shown anyone by THIS rule.
 * Interns never see other interns. Unknown people see and are seen by no one. Nobody sees themselves.
 * Messages never approve anything: approvals stay buttons in the tabs.
 *
 * Pure: identities in, yes or no out (the decider list is read from GOV_DECIDERS, or passed in by makeGovAudience).
 *
 * MERGE POINT (workstream/agent-builder-r1, AB2.1): that branch owns the shared Online now panel in
 * backend/src/services/board/onlineNow.ts (`type Audience = (viewer: OnlinePerson, person: OnlinePerson) => boolean`,
 * `registerAudience`, `canSeePerson`). When it merges: import its OnlinePerson and Audience here, delete the local
 * OnlinePerson below, and register this rule once at boot with `registerAudience(govAudience)` (e.g. in boardOnline.ts or
 * boot/boardBoot.ts). The gov-only routes in routes/board/boardGovOnlineRoutes.ts can then fold into /api/board/online, BUT
 * only after excluding Kes for gov people: AGENT_AUDIENCES admits approvers both ways (Ali AND Kes), and audiences OR
 * together, so folding as-is would show Kes to gov interns (M0 decision 6A keeps Kes out of gov).
 */

/**
 * LOCAL copy, structurally identical to onlineNow.OnlinePerson on workstream/agent-builder-r1 (RoleViewer + isApprover + known).
 * Delete it when that branch merges (see MERGE POINT above).
 */
export interface OnlinePerson {
  email: string;
  mgmtRole?: string | null;
  agentDomains: readonly string[];
  isApprover: boolean;
  known: boolean;
}

/** Same shape as onlineNow.Audience. */
export type Audience = (viewer: OnlinePerson, person: OnlinePerson) => boolean;

/** The management role Sharath holds (added to mgmtRoles by another GV build). */
export const GOV_PROPOSALS_ROLE = 'gov_proposals';

/**
 * The gov facts the rule reads. At runtime every OnlinePerson the board passes is a full BoardIdentity, which carries these;
 * they are read defensively so a person without them is simply not on the gov team.
 */
interface GovFacts { govMember?: boolean; govProjects?: readonly string[] }

export type GovRole = 'decider' | 'lead' | 'intern' | null;
const norm = (e: unknown): string => String(e ?? '').trim().toLowerCase();

/** Which gov part this person plays, or null when none. A decider outranks the lead role, the lead role outranks membership. */
export function govRoleOf(p: OnlinePerson, deciders: readonly string[]): GovRole {
  if (!p || !p.known) return null;
  if (deciders.includes(norm(p.email))) return 'decider';
  if (p.mgmtRole === GOV_PROPOSALS_ROLE) return 'lead';
  const g = p as OnlinePerson & GovFacts;
  return g.govMember === true || (Array.isArray(g.govProjects) && g.govProjects.length > 0) ? 'intern' : null;
}

/** The rule with a fixed decider list (tests, and a caller that has already read the env). */
export function makeGovAudience(deciders: readonly string[]): Audience {
  const list = deciders.map(norm).filter(Boolean);
  return (viewer, person) => {
    if (!viewer || !person || norm(viewer.email) === norm(person.email)) return false;
    const v = govRoleOf(viewer, list), p = govRoleOf(person, list);
    if (!v || !p) return false;
    if (v === 'decider') return true; // Ali sees everyone on the gov team
    if (v === 'lead') return p === 'intern' || p === 'decider'; // Sharath: his interns and Ali
    return p === 'lead' || p === 'decider'; // an intern: Sharath and Ali, never another intern
  };
}

/** The gov rule, with the signature of onlineNow.Audience. Reads GOV_DECIDERS on each call, like requireGovDecider. */
export const govAudience: Audience = (viewer, person) => makeGovAudience(govDeciders())(viewer, person);
