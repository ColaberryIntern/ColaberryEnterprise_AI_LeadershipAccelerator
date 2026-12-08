import { isCoryAuthorizedIdentity } from '../../middlewares/authMiddleware';
import type { BoardIdentity } from './boardIdentity';

/**
 * The "AI agents, always on" group of the Work Connect office (WC1.3, CC-20261205-sch1).
 *
 *   Cory   Briefings. Chat only for the owner (isCoryAuthorizedIdentity: ali@colaberry.com or super_admin), the same rule as
 *          the admin Cory routes; everyone else sees Cory without Chat and a note.
 *   Maya   Admissions. Chat opens the portal DM with her desk enrollment, only while her desk is on duty
 *          (campusStaffDesks.getStaffDesks: her DM reply is live and her identity is seeded). Off duty: "Back soon".
 * WC1.4 adds InboxGenius and the delivered department agents to the same list.
 * Failure: Maya's desk lookup failing leaves her off duty with a note; it never empties the group.
 */
export interface OfficeAgent {
  key: string; name: string; title: string; chat: boolean; link: string | null; note: string | null;
}
export interface MayaDeskInfo { onDuty: boolean; enrollmentId: string | null }
export interface AgentDeps {
  mayaDesk(viewer: BoardIdentity): Promise<MayaDeskInfo>;
  log?(event: string, errorClass: string): void;
}

export const coryAllowed = (viewer: BoardIdentity): boolean => isCoryAuthorizedIdentity({ email: viewer.email });

export async function agentsFor(viewer: BoardIdentity, deps: AgentDeps): Promise<OfficeAgent[]> {
  const cory = coryAllowed(viewer);
  let maya: MayaDeskInfo = { onDuty: false, enrollmentId: null }, mayaNote: string | null = null;
  try { maya = await deps.mayaDesk(viewer); } catch (err) {
    deps.log?.('office_maya_desk_failed', (err as Error)?.name || 'UnknownError');
    mayaNote = 'Could not check on Maya just now.';
  }
  return [
    { key: 'cory', name: 'Cory', title: 'Briefings · your day, your numbers', chat: cory, link: null, note: cory ? null : 'Chat with Cory is for Ali for now.' },
    { key: 'maya', name: 'Maya', title: 'Admissions · leads and replies', chat: maya.onDuty && !!maya.enrollmentId, link: null,
      note: mayaNote ?? (maya.onDuty && maya.enrollmentId ? null : 'Back soon.') },
  ];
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
