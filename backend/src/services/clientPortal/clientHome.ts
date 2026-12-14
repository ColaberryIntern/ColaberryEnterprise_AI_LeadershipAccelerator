/**
 * The client's Home screen (EP1.2): "what do you need from me, and by when" first, then the next
 * meeting, where the pilot stands, their Command Center and demo, their Colaberry team, and recent
 * activity.
 *
 * Every content read goes through the wall (clientRead), so only this company's client-visible rows
 * appear. The demo card reuses clientDemoForOrg (W45), whose links are short-lived and minted per call.
 * A failure of the demo lookup degrades to state 'unavailable' rather than failing the whole page.
 */
import { Op, type Model } from 'sequelize';
import { ClientRequest, ClientMeeting, ClientTeamMember, ClientMilestone, ClientFile } from '../../models';
import { clientRead, clientFindOne, companyName, staffDisplayNames } from './clientPortalReads';
import { portalStage } from './clientPortalAccess';
import { clientDemoForOrg, logPortalFailure, type PortalClientDemo } from '../enterpriseIntake/enterpriseClientPortalDemo';
import { engagementForOrg, ENGAGEMENT_PROMISE, type Engagement } from '../enterpriseIntake/enterpriseEngagement';

export const NEEDED_LIMIT = 10;
export const ACTIVITY_LIMIT = 10;

export interface ClientHome {
  company: string | null;
  stage: string;
  /** EV1.2: what they signed up for, and the one line that says it. */
  engagement: Engagement;
  promise: string;
  needed: Array<{ id: string; title: string; detail: string | null; ownerName: string | null; dueOn: string | null; status: string }>;
  nextMeeting: { id: string; startsAt: string; endsAt: string; link: string | null } | null;
  /** Only a Build client has a Command Center and demo; null for Guide and Train. */
  demo: PortalClientDemo | null;
  team: Array<{ name: string; role: string }>;
  activity: Array<{ kind: 'milestone' | 'request' | 'file'; title: string; at: string }>;
}

const v = (m: Model, k: string) => m.get(k) as never;
const iso = (d: unknown) => new Date(d as string | Date).toISOString();

async function neededFromYou(orgId: string): Promise<ClientHome['needed']> {
  const rows = await clientRead(ClientRequest, orgId, { status: { [Op.in]: ['open', 'submitted'] } },
    { order: [['due_on', 'ASC NULLS LAST'], ['created_at', 'ASC']], limit: NEEDED_LIMIT });
  return rows.map((r) => ({ id: v(r, 'id'), title: v(r, 'title'), detail: v(r, 'detail'), ownerName: v(r, 'owner_name'), dueOn: v(r, 'due_on'), status: v(r, 'status') }));
}

async function nextMeeting(orgId: string, now: Date): Promise<ClientHome['nextMeeting']> {
  const m = await clientFindOne(ClientMeeting, orgId, { status: 'booked', starts_at: { [Op.gte]: now } }, { order: [['starts_at', 'ASC']] });
  return m ? { id: v(m, 'id'), startsAt: iso(v(m, 'starts_at')), endsAt: iso(v(m, 'ends_at')), link: v(m, 'link') } : null;
}

async function ourTeam(orgId: string): Promise<ClientHome['team']> {
  const rows = await clientRead(ClientTeamMember, orgId, {}, { order: [['created_at', 'ASC']] });
  const names = await staffDisplayNames(rows.map((r) => v(r, 'admin_user_id')));
  return rows.map((r) => ({ name: names.get(v(r, 'admin_user_id')) || 'Colaberry team', role: v(r, 'role') }));
}

async function recentActivity(orgId: string): Promise<ClientHome['activity']> {
  const recent = { order: [['updated_at', 'DESC']] as [string, string][], limit: ACTIVITY_LIMIT };
  const [ms, rq, fl] = await Promise.all([clientRead(ClientMilestone, orgId, {}, recent), clientRead(ClientRequest, orgId, {}, recent), clientRead(ClientFile, orgId, {}, recent)]);
  const items: ClientHome['activity'] = [
    ...ms.map((m) => ({ kind: 'milestone' as const, title: v(m, 'title') as string, at: iso(v(m, 'updated_at')) })),
    ...rq.map((r) => ({ kind: 'request' as const, title: v(r, 'title') as string, at: iso(v(r, 'updated_at')) })),
    ...fl.map((f) => ({ kind: 'file' as const, title: v(f, 'original_name') as string, at: iso(v(f, 'updated_at')) })),
  ];
  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, ACTIVITY_LIMIT);
}

export async function demoCard(orgId: string, now: Date): Promise<PortalClientDemo> {
  try {
    return await clientDemoForOrg(orgId, now);
  } catch (err) {
    logPortalFailure('client_portal_home_demo_failed', orgId, err);
    return { state: 'unavailable', message: 'Your demo is not available right now. Please try again shortly.', commandCenterUrl: null, demoUrl: null, videoUrl: null, linkExpiresAt: null };
  }
}

export async function clientHome(orgId: string, now = new Date()): Promise<ClientHome> {
  const engagement = (await engagementForOrg(orgId)) || 'build';
  const [company, stage, needed, meeting, demo, team, activity] = await Promise.all([
    companyName(orgId), portalStage(orgId), neededFromYou(orgId), nextMeeting(orgId, now),
    engagement === 'build' ? demoCard(orgId, now) : Promise.resolve(null), ourTeam(orgId), recentActivity(orgId),
  ]);
  return { company, stage, engagement, promise: ENGAGEMENT_PROMISE[engagement], needed, nextMeeting: meeting, demo, team, activity };
}
