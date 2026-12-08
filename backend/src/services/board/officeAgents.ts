import { isCoryAuthorizedIdentity } from '../../middlewares/authMiddleware';
import type { BoardIdentity } from './boardIdentity';

/**
 * The "AI agents, always on" group of the Work Connect office (WC1.3, CC-20261205-sch1).
 *
 *   Cory   Briefings. Chat only for the owner (isCoryAuthorizedIdentity: ali@colaberry.com or super_admin), the same rule as
 *          the admin Cory routes; everyone else sees Cory without Chat and a note.
 *   Maya   Admissions. Chat opens the portal DM with her desk enrollment, only while her desk is on duty
 *          (campusStaffDesks.getStaffDesks: her DM reply is live and her identity is seeded). Off duty: "Back soon".
 *   InboxGenius  (WC1.4) An "Open InboxGenius" link only when env INBOXGENIUS_URL is an https URL (A4: no fallback host);
 *          unset or not https, the row shows with no button.
 *   Department agents  (WC1.4) every agent_capability_proposals row with status 'delivered': listed, no Chat yet
 *          ("Chat coming"), newest first, at most MAX_DEPT.
 * Failure: Maya's desk lookup failing leaves her off duty with a note; the department read failing keeps Cory, Maya and
 * InboxGenius and sets the group's notice. Neither ever empties the group.
 */
export const MAX_DEPT = 40;
export const DEPT_NOTICE = 'Department agents could not be read just now.';
export interface OfficeAgent {
  key: string; name: string; title: string; chat: boolean; link: string | null; note: string | null;
}
export interface MayaDeskInfo { onDuty: boolean; enrollmentId: string | null }
export interface DeliveredAgent { id: string; domainKey: string; title: string }
export interface AgentGroup { agents: OfficeAgent[]; notice: string | null }
export interface AgentDeps {
  mayaDesk(viewer: BoardIdentity): Promise<MayaDeskInfo>;
  delivered?(): Promise<DeliveredAgent[]>;
  env?: NodeJS.ProcessEnv;
  log?(event: string, errorClass: string): void;
}

/** INBOXGENIUS_URL when it parses as an https URL; anything else (unset, http:, javascript:, junk) is null. */
export function inboxGeniusLink(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = String(env.INBOXGENIUS_URL || '').trim();
  if (!raw) return null;
  try { const u = new URL(raw); return u.protocol === 'https:' && !!u.hostname ? u.href : null; } catch { return null; }
}

export const coryAllowed = (viewer: BoardIdentity): boolean => isCoryAuthorizedIdentity({ email: viewer.email });

export async function agentsFor(viewer: BoardIdentity, deps: AgentDeps): Promise<AgentGroup> {
  const cory = coryAllowed(viewer);
  let maya: MayaDeskInfo = { onDuty: false, enrollmentId: null }, mayaNote: string | null = null;
  try { maya = await deps.mayaDesk(viewer); } catch (err) {
    deps.log?.('office_maya_desk_failed', (err as Error)?.name || 'UnknownError');
    mayaNote = 'Could not check on Maya just now.';
  }
  let dept: DeliveredAgent[] = [], notice: string | null = null;
  if (deps.delivered) {
    try { dept = (await deps.delivered()).slice(0, MAX_DEPT); } catch (err) {
      deps.log?.('office_dept_agents_failed', (err as Error)?.name || 'UnknownError');
      notice = DEPT_NOTICE;
    }
  }
  const ig = inboxGeniusLink(deps.env ?? process.env);
  const agents: OfficeAgent[] = [
    { key: 'cory', name: 'Cory', title: 'Briefings · your day, your numbers', chat: cory, link: null, note: cory ? null : 'Chat with Cory is for Ali for now.' },
    { key: 'maya', name: 'Maya', title: 'Admissions · leads and replies', chat: maya.onDuty && !!maya.enrollmentId, link: null,
      note: mayaNote ?? (maya.onDuty && maya.enrollmentId ? null : 'Back soon.') },
    { key: 'inboxgenius', name: 'InboxGenius', title: 'Inbox · sorts and drafts your email', chat: false, link: ig, note: null },
    ...dept.map((d) => ({ key: 'dept-' + d.id, name: d.title.slice(0, 80), title: 'Department agent · ' + d.domainKey, chat: false, link: null, note: 'Chat coming' })),
  ];
  return { agents, notice };
}

/** The delivered department agents, newest first. A query failure propagates (agentsFor turns it into the notice). */
export async function liveDeliveredAgents(): Promise<DeliveredAgent[]> {
  const { sequelize } = await import('../../config/database');
  const { QueryTypes } = await import('sequelize');
  const rows = await sequelize.query<{ id: string; domain_key: string; title: string }>(
    `SELECT id, domain_key, title FROM agent_capability_proposals WHERE status = 'delivered' ORDER BY updated_at DESC LIMIT :n`,
    { replacements: { n: MAX_DEPT }, type: QueryTypes.SELECT });
  return rows.map((r) => ({ id: String(r.id), domainKey: String(r.domain_key), title: String(r.title) }));
}

/** Maya's desk as the campus help desk sees it for this person's portal enrollment. No enrollment: off duty. */
export async function liveMayaDesk(viewer: BoardIdentity): Promise<MayaDeskInfo> {
  const { enrollmentsFor } = await import('./boardOnline');
  const me = (await enrollmentsFor([viewer.email.toLowerCase()])).get(viewer.email.toLowerCase());
  if (!me) return { onDuty: false, enrollmentId: null };
  const { getStaffDesks } = await import('../campus/campusStaffDesks');
  const desk = (await getStaffDesks(me.id)).desks.find((d) => d.id === 'maya');
  return { onDuty: !!desk?.on_duty, enrollmentId: desk?.enrollment_id ?? null };
}
