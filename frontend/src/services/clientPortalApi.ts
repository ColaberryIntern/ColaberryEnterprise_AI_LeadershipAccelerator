import portalApi from '../utils/portalApi';

/**
 * Enterprise Client Portal API (EP1.1 onward). The company is always taken from the signed-in session
 * on the server; nothing here sends a company id.
 */

/** Which /ai-project page to draw. Any failure reads as "not enabled", so today's page keeps working. */
export async function getPortalStatus(): Promise<{ enabled: boolean }> {
  try {
    const { data } = await portalApi.get<{ enabled: boolean }>('/api/portal/client/portal-status');
    return { enabled: data?.enabled === true };
  } catch {
    // Deliberate fallback, not a swallowed error: the old page is the safe answer, and the API logs its own failures.
    return { enabled: false };
  }
}

export type DemoState = 'none' | 'waiting' | 'building' | 'ready' | 'unavailable';
export type PortalStage = 'discover' | 'proposal' | 'build' | 'test' | 'live';

export interface ClientHome {
  company: string | null;
  stage: PortalStage;
  needed: Array<{ id: string; title: string; detail: string | null; ownerName: string | null; dueOn: string | null; status: 'open' | 'submitted' | 'accepted' }>;
  nextMeeting: { id: string; startsAt: string; endsAt: string; link: string | null } | null;
  demo: { state: DemoState; message: string; commandCenterUrl: string | null; demoUrl: string | null; linkExpiresAt: string | null };
  team: Array<{ name: string; role: 'account_lead' | 'delivery_lead' | 'sponsor' }>;
  activity: Array<{ kind: 'milestone' | 'request' | 'file'; title: string; at: string }>;
}

export async function getClientHome(): Promise<ClientHome> {
  const { data } = await portalApi.get<ClientHome>('/api/portal/client/home');
  return data;
}

export type MilestoneStatus = 'planned' | 'in_progress' | 'done' | 'at_risk';
export interface ClientProject {
  company: string | null;
  milestones: Array<{ id: string; title: string; dueOn: string | null; status: MilestoneStatus; whatYouSee: string | null }>;
  demo: ClientHome['demo'];
}

/** EP1.3 the client's Project screen: their milestone plan and Command Center / demo. */
export async function getClientProject(): Promise<ClientProject> {
  const { data } = await portalApi.get<ClientProject>('/api/portal/client/project');
  return data;
}
