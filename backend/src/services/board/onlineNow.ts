import { managerDomains, type RoleViewer } from './roleTabs';

/**
 * Online now (AB2.1, CC-20261205-sch1; SYNAPSE_AGENT_BUILDER_PROCESS.html section 8). Who a signed-in person sees with a live
 * dot and a Message button. M0 decision 6A (Ali, 2026-12-08):
 *   an intern    sees their manager (whoever holds a role that covers their domain), Ali and Kes (the approvers)
 *   a manager    sees the interns building the domains their role covers, and the approvers
 *   an approver  sees everyone the board knows
 * Messages never approve: approvals stay in the role tab.
 *
 * The rule is a list of audience functions, any one of which admits a person, so another build (the gov process) adds its
 * own audience with registerAudience() instead of editing this file. Pure: identities in, yes or no out.
 */
/**
 * `staff` (WC2.1): a Colaberry employee, as BoardIdentity.staff (an @colaberry.com email with community_members.role='staff'
 * and a mgmt_role; interns are never staff). boardOnline passes full BoardIdentity objects, so it is always populated there.
 */
export interface OnlinePerson extends RoleViewer { isApprover: boolean; known: boolean; staff?: boolean }

/** True when `viewer` may see (and message) `person`. */
export type Audience = (viewer: OnlinePerson, person: OnlinePerson) => boolean;

const overlap = (a: readonly string[], b: readonly string[]) => a.some((x) => b.includes(x));

export const AGENT_AUDIENCES: readonly Audience[] = Object.freeze([
  (v) => v.isApprover, // approvers see everyone
  (_v, p) => p.isApprover, // everyone sees the approvers (Ali and Kes)
  (v, p) => overlap(managerDomains(v), p.agentDomains), // a manager sees the interns of their domains
  (v, p) => overlap(v.agentDomains, managerDomains(p)), // an intern sees the managers of their domains
]);

const extra: Audience[] = [];
/** Another build's audience (e.g. the gov team). Returns a function that removes it (for tests). */
export function registerAudience(a: Audience): () => void {
  extra.push(a);
  return () => { const i = extra.indexOf(a); if (i >= 0) extra.splice(i, 1); };
}

export function canSeePerson(viewer: OnlinePerson, person: OnlinePerson): boolean {
  if (!viewer.known || !person.known) return false;
  if (viewer.email.toLowerCase() === person.email.toLowerCase()) return false; // never yourself
  return [...AGENT_AUDIENCES, ...extra].some((a) => a(viewer, person));
}

/** What the person is to the viewer, in plain words, for the panel. */
export function relationTo(viewer: OnlinePerson, person: OnlinePerson, roleLabel: (role: string | null | undefined) => string | null): string {
  if (person.isApprover) return roleLabel(person.mgmtRole) === 'Owner' || !person.mgmtRole ? 'Approver' : `Approver · ${roleLabel(person.mgmtRole)}`;
  if (overlap(viewer.agentDomains, managerDomains(person))) return `Your manager · ${roleLabel(person.mgmtRole) ?? ''}`.replace(/ · $/, '');
  if (overlap(managerDomains(viewer), person.agentDomains)) return `Your intern · ${person.agentDomains.join(', ')}`;
  if (person.agentDomains.length) return `Agent builder · ${person.agentDomains.join(', ')}`;
  return roleLabel(person.mgmtRole) ?? 'Team';
}

const CENTRAL = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
/** "Dec 8, 9:40 AM CT": every time a person reads is Central (Ali's rule). */
export const centralTime = (d: Date): string => `${CENTRAL.format(d)} CT`;
