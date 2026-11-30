/**
 * The client's Team and access screen (EP1.7): their Colaberry team (client-visible assignments only, display
 * names only), their own people with the portal role each has, and their access requests (the "about 20 emails
 * for one cloud permission" thread, now one tracked request). Reads go through the wall; the roster is the
 * company's own (companyRoster, keyed on the session company).
 *
 * Roles: an owner or roster manager is always admin; anyone else has the role staff or their admin gave them,
 * else viewer. What each role can do: viewer reads and downloads; contributor also uploads, books meetings and
 * asks for access; admin also invites colleagues.
 */
import type { Model } from 'sequelize';
import { ClientTeamMember, ClientMember, ClientAccessRequest } from '../../models';
import { clientRead, staffDisplayNames, companyRoster } from './clientPortalReads';
import type { PortalRole } from './clientPortalAccess';

export interface TeamPerson { enrollmentId: string; name: string; email: string; role: PortalRole; joined: boolean }
export interface AccessRequestView { id: string; system: string; detail: string | null; status: string; createdAt: string }
export interface ClientTeamScreen { ours: Array<{ name: string; role: string }>; theirs: TeamPerson[]; accessRequests: AccessRequestView[] }

const v = (m: Model, k: string) => m.get(k) as never;

export async function clientTeamScreen(orgId: string): Promise<ClientTeamScreen> {
  const [ourRows, roster, roleRows, requests] = await Promise.all([
    clientRead(ClientTeamMember, orgId, {}, { order: [['created_at', 'ASC']] }),
    companyRoster(orgId),
    clientRead(ClientMember, orgId),
    clientRead(ClientAccessRequest, orgId, {}, { order: [['created_at', 'DESC']] }),
  ]);
  const names = await staffDisplayNames(ourRows.map((r) => v(r, 'admin_user_id')));
  const roles = new Map(roleRows.map((r) => [v(r, 'enrollment_id') as string, v(r, 'portal_role') as PortalRole]));
  return {
    ours: ourRows.map((r) => ({ name: names.get(v(r, 'admin_user_id')) || 'Colaberry team', role: v(r, 'role') })),
    theirs: roster.map((p) => ({
      enrollmentId: p.enrollmentId, name: p.name, email: p.email,
      role: p.manages ? 'admin' : roles.get(p.enrollmentId) || 'viewer',
      joined: p.inviteStatus === 'active',
    })),
    accessRequests: requests.map((r) => ({ id: v(r, 'id'), system: v(r, 'system'), detail: v(r, 'detail'), status: v(r, 'status'), createdAt: new Date(v(r, 'created_at')).toISOString() })),
  };
}
