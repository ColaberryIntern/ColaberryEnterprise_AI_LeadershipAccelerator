import portalApi from '../utils/portalApi';

/**
 * Organization / Manager API client — the "free-trial management layer".
 *
 * All the authed reads/writes go through `portalApi` (NOT the admin `api`
 * client): `portalApi` is the axios instance that attaches the PARTICIPANT JWT
 * from `localStorage['participant_token']` as `Authorization: Bearer …`, which is
 * exactly what the `/api/portal/org/*` routes require (requireParticipant +
 * requireOrgManager). `registerOrg` is a PUBLIC endpoint, but it rides the same
 * client harmlessly (no token → no auth header).
 *
 * Types mirror backend `orgService.ts` / `orgController.ts` response shapes 1:1.
 * The controller wraps roster in `{ members }`, feed in `{ feed }`, and invites
 * in `{ members }`; overview / member-detail / register are returned bare.
 */

// ── Register (PUBLIC) ────────────────────────────────────────────────────────

export interface OrgRegisterBody {
  name: string;
  company?: string;
  email: string;
  /** REQUIRED since PH1 (2026-11-19): every public signup form requires a phone number. */
  phone: string;
  /** Permission to call or text. OPTIONAL and separate from the number; only a tick sends true. */
  phone_consent?: boolean;
}

/**
 * C103: `check_email` means the email already had an account; the server emailed
 * its owner a sign-in link and returned no session. `jwt` is also null for a
 * consulting account, which has no portal enrollment.
 */
export interface OrgRegisterResult {
  jwt?: string | null;
  check_email?: true;
  message?: string;
  organization?: { id: string; name: string; owner_enrollment_id: string };
  enrollment?: { id: string; full_name: string; email: string; tier: string };
}

// ── Company rollup (overview) ────────────────────────────────────────────────

export interface OrgLevelBucket { rank: number; count: number; }
export interface OrgXpWeek { week: string; xp: number; }

export interface OrgOverview {
  member_count: number;
  /** Counts across the 9-level Builder ladder, ranks 0..8 (always length 9). */
  level_distribution: OrgLevelBucket[];
  avg_readiness: number;              // 0..100
  builder_xp_by_week: OrgXpWeek[];    // last ~8 ISO weeks, oldest → newest
  evidence_this_week: number;
  attendance_rate: number;            // 0..1
  evaluations_passed_this_month: number;
  level_ups_last_30d: number;
}

// ── Roster ───────────────────────────────────────────────────────────────────

export interface OrgRosterMember {
  enrollment_id: string;
  name: string;
  team: string | null;
  level: string;                      // level_slug, e.g. "builder"
  rank: number;                       // 0..8
  band_rung?: string;                 // canonical rung the student sees ("AI Builder I"); absent on an older backend
  readiness: number;                  // 0..100
  builder_xp_week: number;
  streak: number;
  total_points: number;               // canonical points-economy total, all streams/time
}

// ── Per-member drill-down ────────────────────────────────────────────────────

export interface OrgEngagement {
  total: number;
  streak_days: number;
  streak_points: number;
  recent: Array<{ event_type: string; points: number; created_at: string }>;
}
export interface OrgSkillXp { learning: number; builder: number; community: number; total: number; }
export interface OrgReadiness {
  pct: number;
  level: string;
  rank: number;
  next_level: string | null;
  at_max: boolean;
  gaps: string[];
}
export interface OrgPromotion { level: string; rank: number; next_level: string | null; gaps: string[]; }

export interface OrgSkillGenomeDomain { id: string; name: string; avg_proficiency: number; }
export interface OrgSkillGenomeLayer {
  id: string;
  name: string;
  description: string;
  avg_proficiency: number;
  domains: OrgSkillGenomeDomain[];
}
export interface OrgSkillGenome {
  layers: OrgSkillGenomeLayer[];
  overall_proficiency: number;
  total_skills: number;
  skills_started: number;
  skills_mastered: number;
}

export interface OrgSectionProgress {
  week: number;
  beginning: number | null;           // latest quiz score 0..1
  current: number | null;             // latest evaluation score 0..1
  growth: number | null;              // current - beginning
  quiz_taken: boolean;
  evaluation_taken: boolean;
  evaluation_passed: boolean | null;
  per_competency: Array<{ domain: string; beginning: number | null; current: number | null; delta: number | null }>;
}

export interface OrgEvidenceBySource { source_type: string; count: number; }
export interface OrgEvaluation {
  week_number: number;
  overall_score: number | null;
  progress_summary: string | null;
  evaluated_at: string;               // ISO
}

export interface OrgMemberDetail {
  enrollment_id: string;
  name: string;
  team: string | null;
  engagement: OrgEngagement | null;
  skill_xp: OrgSkillXp | null;
  readiness: OrgReadiness | null;
  promotion: OrgPromotion | null;
  band_rung?: string | null;          // canonical rung name; absent on an older backend
  skill_genome: OrgSkillGenome | null;
  section_progress: OrgSectionProgress | null;
  evidence_by_source: OrgEvidenceBySource[];
  evaluations: OrgEvaluation[];
  project_count: number;
}

// ── Feed ─────────────────────────────────────────────────────────────────────

export interface OrgFeedItem {
  who: string;
  kind: 'promotion' | 'evidence' | 'evaluation' | 'artifact' | 'streak';
  text: string;
  when: string;                       // ISO
  enrollment_id: string;
}

// ── Invites ──────────────────────────────────────────────────────────────────

export interface OrgInviteBody { emails: string[]; team?: string; }

/** An org_members row as returned by the invite endpoint (Sequelize instance JSON). */
export interface OrgInvitedMember {
  id?: string;
  org_id?: string;
  enrollment_id?: string | null;
  email: string;
  team?: string | null;
  role?: string;
  invite_status?: string;
}

// ── Session persistence (public register → portal handoff) ───────────────────

/**
 * Persist a fresh participant session under the SAME localStorage key the portal
 * uses (`participant_token`) — mirrors `ParticipantAuthProvider.login`. The public
 * `/try` register flow runs OUTSIDE the auth context, so it can't call the
 * context's `login`; this keeps a single auth mechanism (one token, one key).
 */
export function persistParticipantSession(jwt: string): void {
  localStorage.setItem('participant_token', jwt);
  localStorage.removeItem('te_avatar'); // drop any prior user's cached avatar
}

// ── API calls ────────────────────────────────────────────────────────────────

/** PUBLIC — create a free management account (manager org + the manager's own
 *  free student enrollment) and return a participant session JWT. */
export async function registerOrg(body: OrgRegisterBody): Promise<OrgRegisterResult> {
  const { data } = await portalApi.post<OrgRegisterResult>('/api/portal/org/register', body);
  return data;
}

/** W40: an Enterprise Client's own Command Center and demo. Links are short-lived; never store them. */
export interface OrgClientDemo {
  state: 'none' | 'waiting' | 'building' | 'ready' | 'unavailable';
  message: string;
  commandCenterUrl: string | null;
  demoUrl: string | null;
  /** The narrated walkthrough (2026-12-14); null when this build has none. */
  videoUrl: string | null;
  linkExpiresAt: string | null;
}

/** W45: an Enterprise Client's dashboard. `null` for any account that did not book a demo pilot. */
export interface ClientStep {
  key: 'booked' | 'interview' | 'build' | 'meeting' | 'options' | 'proposal';
  label: string;
  state: 'done' | 'current' | 'next';
  at: string | null;
}
export interface OrgClientOverview {
  client: {
    company: string;
    name: string;
    role: string | null;
    process: string | null;
    people: number | null;
    hoursPerWeek: number | null;
    hoursPerYear: number | null;
    startTiming: string | null;
  };
  steps: ClientStep[];
  meeting: { start: string; link: string | null } | null;
  demo: OrgClientDemo;
}

export async function getOrgClientOverview(): Promise<OrgClientOverview | null> {
  const { data } = await portalApi.get<{ overview: OrgClientOverview | null }>('/api/portal/org/client-overview');
  return data.overview;
}

/** SC9.2: the draft intake a card signup finishes on the client site (backend clientIntakeDraftController.ts). */
export type IntakeStepKey = 'process' | 'figures' | 'about' | 'reach';
export interface IntakeDraft {
  id: string;
  answers: Record<string, unknown>;
  steps: { key: IntakeStepKey; done: boolean }[];
  missing: string[];
  complete: boolean;
  promoted: boolean;
  /** SC9.3: where it stands: opened the card, signed up, intake n of N (or sent), demo started. */
  stages: StageView[];
}
export interface StageView { key: 'card' | 'signup' | 'intake' | 'demo'; label: string; done: boolean }

/** `null` when this account has no draft intake. */
export async function getIntakeDraft(): Promise<IntakeDraft | null> {
  const { data } = await portalApi.get<{ draft: IntakeDraft | null }>('/api/portal/org/intake-draft');
  return data.draft;
}

/** Saves one step's answers; the server answers the whole draft as it now stands. */
export async function saveIntakeStep(step: IntakeStepKey, answers: Record<string, unknown>): Promise<IntakeDraft | null> {
  const { data } = await portalApi.put<{ draft: IntakeDraft | null }>('/api/portal/org/intake-draft', { step, answers });
  return data.draft;
}

/** Turns a complete draft into the intake (once, however many times it is called). */
export async function promoteIntakeDraft(): Promise<string> {
  const { data } = await portalApi.post<{ intakeId: string }>('/api/portal/org/intake-draft/promote', {});
  return data.intakeId;
}

export async function getOrgClientDemo(): Promise<OrgClientDemo> {
  const { data } = await portalApi.get<OrgClientDemo>('/api/portal/org/client-demo');
  return data;
}

export async function getOrgOverview(): Promise<OrgOverview> {
  const { data } = await portalApi.get<OrgOverview>('/api/portal/org/overview');
  return data;
}

export async function getOrgRoster(): Promise<OrgRosterMember[]> {
  const { data } = await portalApi.get<{ members: OrgRosterMember[] }>('/api/portal/org/members');
  return data.members || [];
}

export async function getOrgMember(enrollmentId: string): Promise<OrgMemberDetail> {
  const { data } = await portalApi.get<OrgMemberDetail>(
    `/api/portal/org/members/${encodeURIComponent(enrollmentId)}`,
  );
  return data;
}

export async function getOrgFeed(): Promise<OrgFeedItem[]> {
  const { data } = await portalApi.get<{ feed: OrgFeedItem[] }>('/api/portal/org/feed');
  return data.feed || [];
}

export async function inviteMembers(body: OrgInviteBody): Promise<OrgInvitedMember[]> {
  const { data } = await portalApi.post<{ members: OrgInvitedMember[] }>('/api/portal/org/invites', body);
  return data.members || [];
}
