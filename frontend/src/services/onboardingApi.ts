import portalApi from '../utils/portalApi';
import { getParticipantToken } from '../utils/participantToken';
import type { Band } from './bandLadder';
import type { SignupAcquisitionFields } from './utmService';

// Re-export the pure 5-band mirror so callers have one import surface for the
// ladder. The pure module (bandLadder.ts) stays network-free for its unit test.
export type { Band } from './bandLadder';
export { BAND_RUNGS, bandRungForPoints, bandRungForLevel, bandHudNext, buildRungForSlug, showJoinToBuildCard, rungTone } from './bandLadder';

// ── Shapes returned by the Phase-1 onboarding endpoints (S1–S5) ──────────────

export interface PointsEvent {
  event_type: string;
  event_key: string;
  points: number;
  created_at: string;
  metadata: any;
}
export interface PointsSummary {
  total: number;
  events: PointsEvent[];
  // Additive (present once the backend exposes them; older clients ignore them).
  // The frontend only reads `band` when `fiveBandUiEnabled` is true.
  band?: Band;
  fiveBandUiEnabled?: boolean;
  /**
   * Whether this person is already in the program (paid, comped, staff, sponsor
   * or accelerator seat). Decides the "next" line at the AI Enabled ceiling:
   * entitled → "Ship your first build"; not entitled → "Join to unlock". Absent
   * on an older backend, which the helpers treat as entitled (fail open).
   */
  buildEntitled?: boolean;
}

// Runtime cache of the 5-band UI flag, populated whenever the HUD fetches points
// (fetchPoints below). Lets flag-unaware presentational components (e.g.
// LevelBadge, rendered deep in community lists that never fetch points) switch at
// runtime without prop-drilling or a rebuild. Seeded from localStorage for a
// flash-free first paint; defaults false so flag-off is byte-identical.
function readCachedFiveBand(): boolean {
  try { return localStorage.getItem('te_five_band_ui') === '1'; } catch { return false; }
}
let fiveBandUi: boolean = readCachedFiveBand();
export function isFiveBandUiEnabled(): boolean { return fiveBandUi; }

// Mirrors backend/src/services/openHouseTypes.ts — keep the two in sync.
// Dates arrive as ISO strings over JSON, not Date objects.
export interface OpenHouseView {
  id: string;
  title: string;
  description: string | null;
  starts_at: string;
  ends_at: string | null;
  timezone: string;
  registration_url: string | null;
  meeting_link: string | null;
  /** Eventbrite promo image; null on the Postgres fallback, so always guard. */
  image_url: string | null;
  /**
   * Distinct registrants from the CCPP attendee mirror. A REAL count or null —
   * null means "not known" and must render as no badge, never as 0.
   */
  signup_count: number | null;
  /** Whether the signed-in learner has registered. Per-viewer. */
  is_registered: boolean;
  /** CH2.3: 'hub' for Communications Hub events, 'ccpp' for Eventbrite; absent on older payloads. */
  source?: 'ccpp' | 'hub';
  /** CH2.3/CH5.3: a hub event that is streaming now, and where members watch it. */
  is_live?: boolean;
  watch_url?: string | null;
  /** CH5.3: the broadcast occurrence on air for this card's date; Watch live opens it in the portal player. */
  live_occurrence_id?: string | null;
}
export interface FirstClassView {
  start_date: string;
  core_day: string | null;
  core_time: string | null;
  timezone: string | null;
  cohort_name: string | null;
  source: 'my_cohort' | 'next_open_cohort';
}
export interface OnboardingSchedule {
  next_open_house: OpenHouseView | null;
  my_rsvp: boolean;
  first_class: FirstClassView | null;
  is_explorer?: boolean;      // free Explorer tier — drives the Today conversion funnel
  is_staff?: boolean;         // community_members.role === 'staff' — never gated by <PageGate>
  has_full_access?: boolean;  // page-level paywall signal (separate flag from is_explorer) — see useEntitlement
  first_win?: boolean | null; // C91: has finished a first lesson; null/absent = unknown (keep the pre-C91 page) — see explorerFirstWin
  any_card_completed?: boolean | null; // C115: has completed any card, points or not; null/absent = unknown — see needsFirstLesson
}

export interface ResumeProfileFields {
  full_name?: string; title?: string; company?: string; company_size?: string; phone?: string; linkedin_url?: string;
}
export interface ResumePersonalization {
  industry?: string; role?: string; seniority?: string; years_experience?: string; skills?: string; goals?: string; location?: string; ai_maturity_level?: string;
}
export interface OnboardingProfileView {
  prefill: Record<string, any>;
  profile?: ResumeProfileFields;
  personalization?: ResumePersonalization;
  linkedin_url: string | null;
  has_resume: boolean;
  has_referral: boolean;
}

export interface SubmitReferralsResult { count: number; points_awarded: number; }

/** Submit 1+ friend recommendations (the "recommend a friend" onboarding step). */
export async function submitReferrals(friends: Array<{ name: string; email: string }>): Promise<SubmitReferralsResult> {
  const { data } = await portalApi.post<SubmitReferralsResult>('/api/portal/onboarding/referrals', { friends });
  return data;
}

/**
 * C103: two shapes. A NEW account comes back signed in (`jwt`). An email that
 * already has an account gets `check_email` instead: the server emailed its owner
 * a sign-in link and returns no session, because typing an email is not owning it.
 */
export type FreeSignupResult =
  | { jwt: string; enrollment: { id: string; full_name: string; email: string; tier: string }; created: boolean }
  | { jwt?: undefined; check_email: true; message: string };

/**
 * Public: create (or reuse) a free guest account and get a participant session JWT.
 *
 * `marketing_opt_in` is OPTIONAL and must stay optional. The server schema is
 * `.strict()`, so it rejects unknown keys with a 400 - which means this field
 * cannot be sent until the server that accepts it is deployed. Both halves ship in
 * one change for that reason, and this endpoint must never be released
 * frontend-only.
 *
 * Absent or false records NO consent. It is not a revocation, and it is not a
 * default to be flipped on: an affirmative act is the only thing that counts.
 */
export async function freeSignup(
  body: {
    full_name: string;
    email: string;
    marketing_opt_in?: boolean;
    /** REQUIRED since PH1 (2026-11-19): every public signup form requires a phone number. */
    phone: string;
    /** Permission to call or text. Separate from `marketing_opt_in`, which is email only. */
    phone_consent?: boolean;
    /**
     * Permission to be NAMED in the recent-signup notices. A display permission, not a contact
     * one, and separate from both of the above: nothing is sent to anybody on the strength of it.
     */
    social_proof_opt_in?: boolean;
  } & SignupAcquisitionFields,
): Promise<FreeSignupResult> {
  const { data } = await portalApi.post<FreeSignupResult>('/api/portal/free-signup', body);
  return data;
}

export async function fetchPoints(): Promise<PointsSummary> {
  const { data } = await portalApi.get<PointsSummary>('/api/portal/points');
  // Cache the runtime UI flag for flag-unaware components (see isFiveBandUiEnabled).
  if (typeof data.fiveBandUiEnabled === 'boolean') {
    fiveBandUi = data.fiveBandUiEnabled;
    try { localStorage.setItem('te_five_band_ui', data.fiveBandUiEnabled ? '1' : '0'); } catch { /* ignore */ }
  }
  return data;
}

// ── Daily streak (server-authoritative, escalating) ──────────────────────────
export interface StreakDay { date: string; label: string; hit: boolean; is_today: boolean; }
export interface StreakView {
  count: number;
  claimed_today: boolean;
  week: StreakDay[];            // last 7 Central days, oldest → today
  total_streak_points: number;
  next_points: number;         // what a claim right now would award (0 if claimed)
}
export async function fetchStreak(): Promise<StreakView> {
  const { data } = await portalApi.get<StreakView>('/api/portal/streak');
  return data;
}

// ── Points drill-down: three lenses (engagement / skill XP / readiness) ───────
export interface DrilldownView {
  engagement: {
    total: number;
    streak_days: number;
    streak_points: number;
    recent: Array<{ event_type: string; points: number; created_at: string }>;
  };
  skill_xp: { learning: number; builder: number; community: number; total: number } | null;
  readiness: {
    pct: number;
    level: string;
    rank: number;
    next_level: string | null;
    at_max: boolean;
    gaps: string[];
  } | null;
  /** The program checklist behind the build ladder; present only when the milestone ladder is on. */
  milestones?: MilestoneLens | null;
}

export interface MilestoneLens {
  rung_name: string;
  rank: number;
  next_rung_name: string | null;
  at_max: boolean;
  curriculum: { complete: boolean; done: number; total: number; incomplete_weeks: number[] };
  projects: Array<{ id: string; name: string; verified: number; total: number; complete: boolean }>;
  projects_complete: number;
  certification: { status: 'none' | 'pending' | 'approved' | 'rejected'; reviewed_by: string | null };
  gaps: string[];
}
export async function fetchPointsDrilldown(): Promise<DrilldownView> {
  const { data } = await portalApi.get<DrilldownView>('/api/portal/points/drilldown');
  return data;
}
export async function claimDailyStreak(): Promise<{ awarded: boolean; points: number; streak: StreakView }> {
  const { data } = await portalApi.post('/api/portal/streak/claim');
  return data;
}

export async function fetchSchedule(): Promise<OnboardingSchedule> {
  const { data } = await portalApi.get<OnboardingSchedule>('/api/portal/onboarding/schedule');
  return data;
}

// ── Next live class session (server-picked from live_sessions) ───────────────
export interface NextLiveSession {
  id: string;
  session_number: number;
  title: string;
  session_date: string;
  start_time: string;
  end_time: string;
  status: 'scheduled' | 'live';
  meeting_link: string | null;
  meeting_provider: string | null;
  timezone: string | null; // cohort IANA zone (e.g. America/Chicago) for the time label
  room_id: string | null; // linked Colaberry Commons room (the class's waiting room), if provisioned
}
/** The student's next scheduled/live class session, or null if none is upcoming. */
export async function getNextSession(): Promise<NextLiveSession | null> {
  const { data } = await portalApi.get<{ next_session: NextLiveSession | null }>('/api/portal/next-session');
  return data.next_session ?? null;
}

// ── A specific class session's detail — used by a Colaberry Commons room to
// render its class banner (countdown / live+join / recap) when the room is
// linked to an official class via CommunityRoom.linked_live_session_id. Same
// backing endpoint PortalSessionDetailPage uses. ──────────────────────────────
export interface ClassSessionInfo {
  id: string;
  session_number: number;
  title: string;
  session_date: string;
  start_time: string;
  end_time: string;
  status: 'scheduled' | 'live' | 'completed' | 'cancelled';
  meeting_link: string | null;
  recording_url: string | null;
}
export async function fetchClassSessionDetail(sessionId: string): Promise<ClassSessionInfo> {
  const { data } = await portalApi.get<{ session: ClassSessionInfo }>(`/api/portal/sessions/${sessionId}`);
  return data.session;
}

// ── The full list of the student's own cohort sessions — used by the Rooms
// page's "Your Classes" rail section so students can reach any class's room
// (completed or upcoming) without leaving Rooms. Same backing endpoint
// PortalSessionsPage uses. ────────────────────────────────────────────────
export interface MySession {
  id: string;
  session_number: number;
  title: string;
  session_date: string;
  start_time: string;
  end_time: string;
  status: 'scheduled' | 'live' | 'completed' | 'cancelled';
  room_id: string | null;
  /** C32: the same endpoint also carries these (PortalSessionsPage reads them); absent from an older server. */
  recording_url?: string | null;
  attendance_status?: string | null;
}
export async function fetchMySessions(): Promise<MySession[]> {
  const { data } = await portalApi.get<{ sessions: MySession[] }>('/api/portal/sessions');
  return data.sessions ?? [];
}

// ── Join a live session (records attendance + awards session_attended once) ───
export interface JoinSessionResult { ok: true; status: 'present' | 'late'; awarded: boolean; points: number; }
/** Record attendance for a live session. Idempotent — safe to call on every join
 *  click; awards the session_attended points only the first time. `source`
 *  only affects the instructor deck's presence-ticker copy (classroom check-in
 *  vs the portal's Join Meeting click) — attendance credit is identical either way. */
export async function joinSession(sessionId: string, source: 'classroom' | 'meet' = 'classroom'): Promise<JoinSessionResult> {
  const { data } = await portalApi.post<JoinSessionResult>(`/api/portal/sessions/${sessionId}/join`, { source });
  return data;
}

/** Best-effort "left the call tab" beacon, fired on page hide/unload. Uses a
 * manual keepalive fetch (not axios) so the request can survive the page
 * unloading — this is a proxy signal for the deck's ticker, not a reliable
 * presence system (no real join/leave webhook is wired up for this). */
export function leaveMeetingBeacon(sessionId: string): void {
  const token = getParticipantToken();
  if (!token) return;
  const base = process.env.REACT_APP_API_URL || '';
  fetch(`${base}/api/portal/sessions/${sessionId}/leave-meet`, {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  }).catch(() => { /* best-effort */ });
}

/** Live class pulse state a student can broadcast from their phone. */
export type PulseState = 'here' | 'building' | 'stuck' | 'finished';

/** Set the student's live status for a session (lights up the instructor's deck). */
export async function setSessionPulse(sessionId: string, state: PulseState): Promise<void> {
  await portalApi.post(`/api/portal/sessions/${sessionId}/pulse`, { state });
}

/** Ask a question during class — reuses the session chat so it reaches the deck. */
export async function askSessionQuestion(sessionId: string, text: string): Promise<void> {
  await portalApi.post(`/api/portal/sessions/${sessionId}/chat`, { content: text });
}

/** One line of a live class's chat thread. The author's enrollment id is not on the wire. */
export interface SessionChatLine {
  id: string;
  sender_name: string;
  content: string;
  /** ISO-8601. The client owns the viewer's timezone, so formatting happens here. */
  created_at: string;
}

/** Longest message the server accepts, mirrored so the composer can say so before sending. */
export const MAX_CHAT_LENGTH = 500;

export type SessionChatResult =
  | { outcome: 'ok'; messages: SessionChatLine[]; active_count: number }
  /** Not this viewer's cohort, or not signed in. Render nothing and stop asking. */
  | { outcome: 'forbidden' }
  /** Transient. The caller keeps whatever it last had on screen. */
  | { outcome: 'failed' };

/**
 * Read the class chat thread.
 *
 * THE THREE OUTCOMES ARE DISTINCT BECAUSE THE RESPONSES DIFFER. A 404 means the session is
 * not in this viewer's cohort — the server deliberately does not say whether it exists — and
 * that is a permanent answer, so a chat panel should disappear rather than retry. A 500 or a
 * dropped connection is temporary and must not blank a thread mid-class. Collapsing the two
 * is how a transient blip reads as "the class ended". Same shape as `readProducerState`.
 */
export async function getSessionChat(sessionId: string): Promise<SessionChatResult> {
  try {
    const { data } = await portalApi.get<{
      messages: SessionChatLine[]; active_count: number;
    }>(`/api/portal/sessions/${sessionId}/chat`);
    return {
      outcome: 'ok',
      messages: data.messages ?? [],
      active_count: data.active_count ?? 0,
    };
  } catch (err: unknown) {
    const status = (err as { response?: { status?: number } })?.response?.status;
    if (status === 401 || status === 403 || status === 404) return { outcome: 'forbidden' };
    return { outcome: 'failed' };
  }
}

/** A coding prompt broadcast to student phones during Build Mode. */
export interface BroadcastPrompt {
  label: string;
  prompt: string;
  pasteWhere?: string;
  ccMode?: string;
  expectedResult?: string;
  stopCondition?: string;
  rescue?: string;
  /**
   * false: this prompt must run in the attendee's own Claude (it uses their connectors, e.g. their
   * Outlook), so the class page offers Copy and Open in Claude, never "Run it here" on our server.
   * Absent means the old behavior.
   */
  runHere?: boolean;
}

/** The live view the student's phone should show — mirrors the instructor deck. */
export interface CompanionState {
  phase: 'status' | 'question' | 'broadcast' | 'prompt';
  title: string;
  question: {
    key: string;
    /** 'survey' (WL5.6): an open question answered in 5 words or less; options is empty. */
    kind: 'prediction' | 'poll' | 'trivia' | 'survey';
    q: string;
    options: string[];
    answer: number | null;
    revealed: boolean;
    my_choice: number | null;
    /** Survey only: this attendee's own typed answer. */
    my_text?: string | null;
    /** Present only for "Live Decision Theater" full-screen moments — the phone
     * must not let a student vote (or re-vote) once the instructor has locked it. */
    theater?: { state: 'voting' | 'locked' | 'revealed' };
  } | null;
  broadcast_prompts?: string[];
  prompt?: BroadcastPrompt | null;
  /** The slide's plain-words follow-along card. Absent from an older backend. */
  follow?: FollowAlong | null;
  my_pulse: PulseState | null;
}

/** One slide's "what is happening now" card, pushed by the deck (backend liveFollowAlong.ts). */
export interface FollowAlong {
  step?: string;
  icon?: string;
  heading: string;
  body?: string;
  bullets?: string[];
  /** Open the "Get Claude" helper by default on this slide. */
  install?: boolean;
}

export async function getCompanionState(sessionId: string): Promise<CompanionState> {
  const { data } = await portalApi.get<CompanionState>(`/api/portal/sessions/${sessionId}/companion-state`);
  return data;
}

/** Answer the live poll/prediction/trivia currently on the instructor's screen. */
export async function submitPollResponse(sessionId: string, pollKey: string, choice: number): Promise<void> {
  await portalApi.post(`/api/portal/sessions/${sessionId}/poll-response`, { poll_key: pollKey, choice });
}

/** Upcoming public events (Open Houses) from CCPP, for the portal calendar. */
export async function fetchPublicEvents(days = 30): Promise<OpenHouseView[]> {
  const { data } = await portalApi.get<{ events: OpenHouseView[] }>(`/api/portal/events?days=${days}`);
  return data.events || [];
}

export async function fetchOnboardingProfile(): Promise<OnboardingProfileView> {
  const { data } = await portalApi.get<OnboardingProfileView>('/api/portal/onboarding/profile');
  return data;
}

// ── Portal feature flags (server-authoritative; picks the Today experience) ──
// cape_today_plan — CAPE Phase 5 (design doc §16 Phase 5). Default false;
// when true, TodayShell mounts the finite Today Plan + real filter chips +
// skill-detail drawer. See backend/src/services/portalFlagsService.ts.
// Mirrors backend PortalFlags (services/portalFlagsService.ts). The newer fields are
// optional so an older cached bundle talking to a newer backend — or the reverse —
// degrades to "flag off" rather than throwing.
export interface PortalFlags { today_redesign: boolean; cape_today_plan?: boolean; internship?: boolean; presentation_studio?: boolean; }
export async function fetchPortalFlags(): Promise<PortalFlags> {
  const { data } = await portalApi.get<PortalFlags>('/api/portal/flags');
  return data;
}

// ── "Open on your phone" QR handoff ──────────────────────────────────────────
/** readOnly (C125): true when minted from a "View as member" session; the phone then opens the same read-only view. */
export interface HandoffCreate { url: string; qrSvg: string; expiresAt: string; ttlMs: number; readOnly?: boolean; }
/** Authed: mint a single-use QR to open Today on the phone. */
export async function createPhoneHandoff(): Promise<HandoffCreate> {
  const { data } = await portalApi.post<HandoffCreate>('/api/portal/handoff');
  return data;
}
/** Public: the phone trades a one-time code for a participant session JWT. */
export async function exchangePhoneHandoff(token: string): Promise<string> {
  const { data } = await portalApi.get<{ jwt: string }>(`/api/portal/handoff/exchange?token=${encodeURIComponent(token)}`);
  return data.jwt;
}

export async function rsvpOpenHouse(id: string): Promise<{ ok: boolean; awarded?: boolean; points?: number }> {
  const { data } = await portalApi.post(`/api/portal/open-house/${id}/rsvp`);
  return data;
}

export async function ingestBackground(
  body: { resume_text?: string; linkedin_url?: string },
): Promise<{ ok: boolean; parsed: boolean; prefill: Record<string, any>; profile?: ResumeProfileFields; personalization?: ResumePersonalization; linkedin_url: string | null }> {
  const { data } = await portalApi.post('/api/portal/onboarding/ingest-background', body);
  return data;
}

// ── Points → level (presentational) ──────────────────────────────────────────
// The free rungs of the ONE band ladder (AI Aware I → AI Enabled II). The names
// used to be the Design-E mock's "Apprentice / Builder / Architect / Principal";
// those were retired on 2026-09-16 (Ali, ladder decision D6) so that every
// surface — HUD, Today, Path, timeline badges, community — speaks the same
// vocabulary as the Points page. Thresholds are unchanged and shared with
// bandLadder.BAND_RUNGS and backend pointsService.LEVELS.

export const LEVELS = [
  { name: 'AI Aware I', min: 0 },
  { name: 'AI Aware II', min: 150 },
  { name: 'AI Enabled I', min: 400 },
  { name: 'AI Enabled II', min: 900 },
];

export function levelFor(points: number): { name: string; min: number; next: { name: string; min: number } | null; pct: number } {
  let cur = LEVELS[0];
  for (const l of LEVELS) if (points >= l.min) cur = l;
  const next = LEVELS.find((l) => l.min > cur.min) || null;
  const hi = next ? next.min : cur.min + 1;
  const pct = next ? Math.max(4, Math.min(100, Math.round(((points - cur.min) / (hi - cur.min)) * 100))) : 100;
  return { name: cur.name, min: cur.min, next, pct };
}
