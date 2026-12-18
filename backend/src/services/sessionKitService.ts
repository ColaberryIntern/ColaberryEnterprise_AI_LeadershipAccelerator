// ============================================================================
// Class Kit service — assembles the per-session instructor "Class Kit" (session
// facts + roster count + a student check-in QR) and the minimal, non-sensitive
// info a not-yet-logged-in student sees after scanning that QR.
//
// The QR encodes an ABSOLUTE check-in URL so a phone camera can open it directly.
// The base origin mirrors the exact logic portalHandoffService uses for its
// handoff URL (env.frontendUrl, falling back to the public app origin) so the
// two QR flows always point at the same host.
// ============================================================================
import QRCode from 'qrcode';
import { env } from '../config/env';
import { sessionCheckinUrl } from './email/sessionReminderEmail';
import { buildSessionLinks } from './broadcast/broadcastSessionLinks';
import { Cohort, CommunityRoom, Enrollment, LiveSession } from '../models';
import { CANONICAL_COURSE } from '../data/canonicalCourse';
import { classWindowAt, ClassWindow } from './classCheckinWindow';
import { formatCentralClock } from './centralDate';
import { isPrivateCohort } from './privateCohort/privateCohort';
import { readCheckinAccountSettings } from './privateCohort/checkinAccounts';

/**
 * Absolute app origin for building QR/deep-link URLs. Mirrors
 * portalHandoffService's portalBaseUrl() so both handoff and check-in QRs
 * resolve to the same host.
 */
function appBaseUrl(): string {
  return env.frontendUrl || 'https://enterprise.colaberry.ai';
}

export interface SessionKit {
  session: {
    id: string;
    session_number: number;
    title: string;
    session_date: string;
    start_time: string;
    end_time: string;
    status: string;
  };
  meeting_link: string | null;
  cohort_name: string;
  roster_count: number;
  checkin_url: string;
  qr_svg: string;
  /**
   * L7.2 — the audience-facing entry points, so a show can be promoted before it airs.
   * String building only: this is on the hot path (the live-state endpoint polls the kit about
   * every 2.5s), so resolving what is happening RIGHT NOW is deliberately not done here. That
   * costs a query and lives in resolveSessionMoment.
   */
  workspace_url: string;
  companion_url: string;
}

/**
 * Build the instructor Class Kit for one session. Returns null if the session
 * does not exist (caller maps that to a 404).
 */
export async function buildSessionKit(sessionId: string): Promise<SessionKit | null> {
  const session = await LiveSession.findByPk(sessionId);
  if (!session) return null;

  const [cohort, roster_count] = await Promise.all([
    Cohort.findByPk(session.cohort_id, { attributes: ['name'] }),
    Enrollment.count({ where: { cohort_id: session.cohort_id } }),
  ]);

  const checkin_url = sessionCheckinUrl(String(session.id), appBaseUrl());
  // The QR keeps encoding the EXISTING persistent url. A per-moment QR would make every
  // already-printed or already-posted link wrong the instant the moment moved.
  const qr_svg = await QRCode.toString(checkin_url, { type: 'svg', margin: 1, width: 280 });
  const links = buildSessionLinks(String(session.id), appBaseUrl());

  return {
    session: {
      id: session.id,
      session_number: session.session_number,
      title: session.title,
      session_date: session.session_date,
      start_time: session.start_time,
      end_time: session.end_time,
      status: session.status,
    },
    meeting_link: session.meeting_link ?? null,
    cohort_name: cohort?.name ?? '',
    roster_count,
    checkin_url,
    qr_svg,
    workspace_url: links.workspace_url,
    companion_url: links.companion_url,
  };
}

export interface CheckinInfo {
  title: string;
  session_date: string;
  start_time: string;
  cohort_name: string;
  room_id: string | null;
  /** The program's canonical name (canonicalCourse.ts), for the page footer — the ONE source,
   * so a rename never leaves this page saying the old name again. */
  program_name: string;
  /** Whether a scan right now is attendance ('open'), early ('before') or too late ('ended'). */
  class_window: ClassWindow;
  /** "6:30 PM CST" — the start time with the zone derived from the class's own date. */
  start_label: string;
  /** False only when an operator explicitly closed this class to guests on Studio setup. */
  accepts_guests: boolean;
  /** The class's meeting link, for Open House sessions only (null otherwise). */
  meeting_link: string | null;
}

/**
 * Minimal, non-sensitive info for the public pre-login check-in landing page a
 * student reaches by scanning the Class Kit QR. Deliberately omits the meeting
 * link (the Meet is only revealed after the student logs in + checks in on the
 * session detail page). room_id is just the linked Colaberry Commons room's id
 * (the room's actual content stays gated behind auth + cohort entitlement, so
 * exposing the id pre-login is safe) — lets "Open the live room" route into
 * the room instead of the retired /portal/sessions/:id page. Returns null if
 * the session does not exist (→ 404).
 */
export async function getCheckinInfo(sessionId: string, now: Date = new Date()): Promise<CheckinInfo | null> {
  const session = await LiveSession.findByPk(sessionId, {
    attributes: ['title', 'session_date', 'start_time', 'end_time', 'status', 'cohort_id', 'guest_access', 'meeting_link', 'meeting_provider'],
  });
  if (!session) return null;

  const [cohort, room] = await Promise.all([
    Cohort.findByPk(session.cohort_id, { attributes: ['name', 'cohort_type', 'settings_json'] }),
    CommunityRoom.findOne({ where: { linked_live_session_id: sessionId }, attributes: ['id'] }),
  ]);

  const remote = isPrivateCohort(cohort) && session.meeting_provider === 'zoom' && !!session.meeting_link;
  return {
    title: session.title,
    session_date: session.session_date,
    start_time: session.start_time,
    cohort_name: cohort?.name ?? '',
    room_id: room?.id ?? null,
    program_name: CANONICAL_COURSE.program.name,
    class_window: classWindowAt({
      sessionDate: session.session_date,
      startTime: session.start_time,
      endTime: session.end_time,
      status: session.status,
      now,
    }),
    start_label: formatCentralClock(session.session_date, session.start_time),
    accepts_guests: session.guest_access !== false,
    // An Open House is a public event whose Zoom link already goes to every
    // registrant, so its check-in page shows a "Join on Zoom" button. A regular
    // class keeps the link behind login, as documented above.
    // A private class is taught in the client's own room, with a few people joining from elsewhere.
    // Its check-in page is only reached by the link they were given, so they get the button too.
    meeting_link: /open house/i.test(String(session.title || '')) || remote ? (session.meeting_link || null) : null,
    ...(remote ? { meeting_is_remote_option: true } : {}),
    ...(readCheckinAccountSettings(cohort?.settings_json) ? { creates_account: true } : {}),
  };
}
