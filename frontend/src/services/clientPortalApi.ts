import portalApi from '../utils/portalApi';

/**
 * Enterprise Client Portal API (EP1.1 onward). The company is always taken from the signed-in session
 * on the server; nothing here sends a company id.
 */

export type PortalRole = 'admin' | 'contributor' | 'viewer';
/** EV1.1 what the client signed up for: we build it (build), we guide their people building it (guide), or AI training only (train). */
export type Engagement = 'build' | 'guide' | 'train';
export interface PortalStatus { enabled: boolean; role?: PortalRole; company?: string | null; engagement?: Engagement; screens?: string[] }
const ROLES: PortalRole[] = ['admin', 'contributor', 'viewer'];
const ENGAGEMENTS: Engagement[] = ['build', 'guide', 'train'];

/** Which /ai-project page to draw, and the caller's role when open. Any failure reads as "not enabled", so today's page keeps working. */
export async function getPortalStatus(): Promise<PortalStatus> {
  try {
    const { data } = await portalApi.get<PortalStatus>('/api/portal/client/portal-status');
    if (data?.enabled !== true) return { enabled: false };
    return {
      enabled: true, role: ROLES.includes(data.role as PortalRole) ? data.role : 'viewer', company: typeof data.company === 'string' ? data.company : null,
      // EV1.2: an older server sends neither; the shell then keeps every screen (the server still guards each one).
      engagement: ENGAGEMENTS.includes(data.engagement as Engagement) ? data.engagement : undefined,
      screens: Array.isArray(data.screens) ? data.screens.filter((x): x is string => typeof x === 'string') : undefined,
    };
  } catch {
    // Deliberate fallback, not a swallowed error: the old page is the safe answer, and the API logs its own failures.
    return { enabled: false };
  }
}

export type DemoState = 'none' | 'waiting' | 'building' | 'ready' | 'unavailable';
export type PortalStage = 'discover' | 'proposal' | 'build' | 'test' | 'live';

/** `videoUrl` (2026-12-14) is the narrated walkthrough; null when this build has none. */
export interface ClientDemo { state: DemoState; message: string; commandCenterUrl: string | null; demoUrl: string | null; videoUrl: string | null; linkExpiresAt: string | null }

export interface ClientHome {
  company: string | null;
  stage: PortalStage;
  /** EV1.2 what they signed up for, and the one line that says it in their words. */
  engagement?: Engagement;
  promise?: string;
  needed: Array<{ id: string; title: string; detail: string | null; ownerName: string | null; dueOn: string | null; status: 'open' | 'submitted' | 'accepted' }>;
  nextMeeting: { id: string; startsAt: string; endsAt: string; link: string | null } | null;
  /** Null for Guide and Train clients: only a Build client has a Command Center and demo (EV1.2). */
  demo: ClientDemo | null;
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
  demo: ClientDemo;
}

/** EV1.3 a Guide client's team builds (the SYNAPSE program), read only. */
export interface TeamBuild { id: string; builderName: string; builderEmail: string | null; title: string; stage: 'planning' | 'building' | 'testing' | 'live'; progress: number; lastUpdate: string | null; updatedAt: string }
export async function getClientBuilds(): Promise<{ builds: TeamBuild[] }> {
  const { data } = await portalApi.get<{ builds: TeamBuild[] }>('/api/portal/client/builds');
  return { builds: Array.isArray(data?.builds) ? data.builds : [] };
}

/** EP1.3 the client's Project screen: their milestone plan and Command Center / demo. */
export async function getClientProject(): Promise<ClientProject> {
  const { data } = await portalApi.get<ClientProject>('/api/portal/client/project');
  return data;
}

export interface ClientFileView { id: string; name: string; size: number; mime: string; uploadedAt: string; fromUs: boolean }
export interface ClientFilesScreen {
  requests: Array<{ id: string; title: string; detail: string | null; ownerName: string | null; dueOn: string | null; status: 'open' | 'submitted' | 'accepted'; files: ClientFileView[] }>;
  shared: ClientFileView[];
  uploads: ClientFileView[];
}

/** EP1.5 the client's Files and requests screen. */
export async function getClientFiles(): Promise<ClientFilesScreen> {
  const { data } = await portalApi.get<ClientFilesScreen>('/api/portal/client/files');
  return data;
}

/** Upload one file, optionally answering a request. created false means the same file was already there. */
export async function uploadClientFile(file: File, requestId?: string): Promise<{ created: boolean }> {
  const body = new FormData();
  if (requestId) body.append('requestId', requestId);
  body.append('file', file);
  const { data } = await portalApi.post<{ created: boolean }>('/api/portal/client/files', body);
  return { created: data?.created === true };
}

/** Download through the API (the session token rides on the request), then hand the browser the bytes. */
export async function downloadClientFile(id: string, name: string): Promise<void> {
  const { data } = await portalApi.get<Blob>(`/api/portal/client/files/${encodeURIComponent(id)}/download`, { responseType: 'blob' });
  const url = URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface MeetingRecap { recordingUrl: string | null; summary: string | null; decisions: string[]; actions: Array<{ text: string; owner: string | null; dueOn: string | null }> }
export interface ClientMeeting { id: string; startsAt: string; endsAt: string; link: string | null; recap: MeetingRecap | null }
export interface MeetingSlots { earliest: string; timezone: string; dates: Array<{ date: string; slots: Array<{ start: string; end: string }> }> }

/** EP1.6 the client's meetings: upcoming, and past ones with any published recap. */
export async function getClientMeetings(): Promise<{ upcoming: ClientMeeting[]; past: ClientMeeting[] }> {
  const { data } = await portalApi.get<{ upcoming: ClientMeeting[]; past: ClientMeeting[] }>('/api/portal/client/meetings');
  return data;
}

export async function getMeetingSlots(): Promise<MeetingSlots> {
  const { data } = await portalApi.get<MeetingSlots>('/api/portal/client/meetings/slots');
  return data;
}

/** Book a new meeting, or move an existing one (the new time is booked before the old one is cancelled). */
export async function bookMeeting(start: string, moveFromId?: string): Promise<ClientMeeting> {
  const url = moveFromId ? `/api/portal/client/meetings/${encodeURIComponent(moveFromId)}/reschedule` : '/api/portal/client/meetings';
  const { data } = await portalApi.post<{ meeting: ClientMeeting }>(url, { start });
  return data.meeting;
}

export interface TeamPerson { enrollmentId: string; name: string; email: string; role: PortalRole; joined: boolean }
export interface AccessRequestView { id: string; system: string; detail: string | null; status: 'open' | 'in_progress' | 'granted' | 'declined'; createdAt: string }
export interface ClientTeamScreen { ours: Array<{ name: string; role: string }>; theirs: TeamPerson[]; accessRequests: AccessRequestView[] }

/** EP1.7 Team and access: our team, theirs with roles, and access requests. */
export async function getClientTeam(): Promise<ClientTeamScreen> {
  const { data } = await portalApi.get<ClientTeamScreen>('/api/portal/client/team');
  return data;
}

/**
 * Invite a colleague (portal admins only). They get a sign-in link by email, never a password. EP3.2: every colleague
 * takes a training seat, so past the seat count the invite waits for Colaberry (status pending, no email yet).
 */
export async function inviteColleague(email: string, role: 'contributor' | 'viewer'): Promise<{ status: 'sent' | 'pending'; reason?: 'no_seat' | 'send_failed' }> {
  const { data } = await portalApi.post<{ status?: 'sent' | 'pending'; reason?: 'no_seat' | 'send_failed' }>('/api/portal/client/team/invite', { email, role });
  // Only an explicit 'sent' reads as sent: anything else (waiting, or an unexpected reply) never claims an email went out.
  return { status: data?.status === 'sent' ? 'sent' : 'pending', ...(data?.reason ? { reason: data.reason } : {}) };
}

/** Ask Colaberry for access to a system; the key makes a double click one request. */
export async function requestAccess(system: string, detail: string | null, clientKey: string): Promise<void> {
  await portalApi.post('/api/portal/client/access-requests', { system, detail, clientKey });
}
