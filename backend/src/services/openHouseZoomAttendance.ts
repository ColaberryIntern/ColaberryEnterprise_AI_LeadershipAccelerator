/**
 * Zoom attendance for an Open House (Ali, 2026-12-04: "Fix all three in one PR").
 *
 * Problem: the follow-up only counted platform check-ins as attended, so people who joined the
 * Zoom room directly got the "missed" emails and never the attendee steps (reserve your seat,
 * last call). Dec 3: 24 platform check-ins out of 219 registrants.
 *
 * What this does, per Open House session that has ended:
 *   1. Read the Zoom participant report for the session's meeting (meeting id from
 *      live_sessions.meeting_link). The instance that ran at the session's time is used: by its
 *      UUID when the app may list past instances, otherwise the meeting's latest instance with
 *      every participant outside the session window dropped.
 *   2. Match each participant to a person: by the email Zoom reports, else by an exact full name
 *      (two or more words) that belongs to exactly ONE registrant of this Open House. Staff
 *      (@colaberry.com) never count. At least MIN_ZOOM_MINUTES in the room.
 *   3. Store matches in open_house_zoom_attendance (insert-only, ON CONFLICT DO NOTHING).
 *   4. Promote: anyone matched who was already booked on the "missed" track for this session has
 *      their pending missed emails cancelled (blocked_reason reclassified_attended) and every
 *      missed row marked reclassified, then is booked on the attended track by the normal
 *      booking (bookOpenHouseFollowups with their lead id).
 *
 * Retries: none inside a run; the hourly Open House job runs it again, and every step is
 * idempotent. Failure modes handled: no meeting link, session not ended, Zoom scope missing
 * (outcome scope_missing, nothing written), Zoom error (outcome zoom_error), no instance at the
 * session time (instance_not_found). Never throws from the run functions.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { zoomApiRequest } from './zoom/zoomApiClient';
import { encodeMeetingUuid, isScopeError } from './zoom/zoomTranscripts';
import { classInstant } from './centralDate';
import { ensureZoomAttendanceTable, INSERT_ZOOM_ATTENDANCE_SQL } from './openHouseZoomAttendanceStore';
import { bookOpenHouseFollowups, findFollowupCampaign, sessionEnd, FOLLOWUP_GRACE_MINUTES, FOLLOWUP_LOOKBACK_DAYS } from './openHouseFollowup';

/** Minutes in the Zoom room before someone counts as attended (assumption, logged in the PR). */
export const MIN_ZOOM_MINUTES = 10;
/** Participants who joined this long before the start or after the end are another meeting. */
export const ZOOM_WINDOW_MINUTES = 60;
/** How far an instance's start may be from the session start and still be this session. */
export const INSTANCE_DRIFT_MINUTES = 120;

export interface ZoomParticipant { name?: string | null; user_email?: string | null; join_time?: string | null; leave_time?: string | null; duration?: number | null }
export interface Registrant { email: string; name: string | null }
export interface ZoomMatch { email: string; matched_by: 'email' | 'name'; minutes: number; first_join_at: string | null }
export interface MatchSummary { matches: ZoomMatch[]; staff: number; below_minimum: number; unmatched: number; outside_window: number }

type Log = (event: string, context?: Record<string, unknown>) => void;
const defaultLog: Log = (event, context = {}) => {
  process.stdout.write(`${JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'open-house-zoom-attendance', event, ...context })}\n`);
};

/** The Zoom meeting id in a join link (https://x.zoom.us/j/97320683688?pwd=...), or null. */
export function meetingIdFromLink(link: string | null | undefined): string | null {
  const m = String(link || '').match(/zoom\.us\/(?:j|w|s|wc\/join)\/(\d{9,12})/i);
  return m ? m[1] : null;
}

/** Lowercase letters and single spaces: "  Ana  María-López " -> "ana maría lópez". */
export function normalizeName(name: string | null | undefined): string {
  return String(name || '').toLowerCase().replace(/[^\p{L}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Pure matching of Zoom participants to people. Rows of the same person (rejoins) are summed.
 * window: the session's start and end; rows joining outside start-60m .. end+60m are dropped.
 */
export function matchParticipants(participants: ZoomParticipant[], registrants: Registrant[], window: { start: Date; end: Date }): MatchSummary {
  const lo = window.start.getTime() - ZOOM_WINDOW_MINUTES * 60_000;
  const hi = window.end.getTime() + ZOOM_WINDOW_MINUTES * 60_000;
  const byName = new Map<string, string[]>();
  for (const r of registrants) {
    const n = normalizeName(r.name);
    if (n.split(' ').length < 2) continue;
    byName.set(n, [...(byName.get(n) || []), r.email.toLowerCase()]);
  }
  const people = new Map<string, { seconds: number; first: string | null; via: 'email' | 'name' | null; email: string | null }>();
  let outside = 0;
  for (const p of participants) {
    const joined = p.join_time ? Date.parse(p.join_time) : NaN;
    if (!Number.isFinite(joined) || joined < lo || joined > hi) { outside += 1; continue; }
    const email = String(p.user_email || '').trim().toLowerCase() || null;
    const key = email ? `e:${email}` : `n:${normalizeName(p.name)}`;
    if (key === 'n:') continue;
    const cur = people.get(key) || { seconds: 0, first: null, via: null, email: null };
    cur.seconds += Math.max(0, Number(p.duration) || 0);
    if (!cur.first || (p.join_time && p.join_time < cur.first)) cur.first = p.join_time || cur.first;
    if (email) { cur.email = email; cur.via = 'email'; } else {
      const hits = byName.get(normalizeName(p.name)) || [];
      if (hits.length === 1) { cur.email = hits[0]; cur.via = 'name'; }
    }
    people.set(key, cur);
  }
  const out: MatchSummary = { matches: [], staff: 0, below_minimum: 0, unmatched: 0, outside_window: outside };
  const seen = new Set<string>();
  for (const v of people.values()) {
    if (!v.email || !v.via) { out.unmatched += 1; continue; }
    if (v.email.endsWith('@colaberry.com')) { out.staff += 1; continue; }
    const minutes = Math.round(v.seconds / 60);
    if (minutes < MIN_ZOOM_MINUTES) { out.below_minimum += 1; continue; }
    if (seen.has(v.email)) continue;
    seen.add(v.email);
    out.matches.push({ email: v.email, matched_by: v.via, minutes, first_join_at: v.first });
  }
  return out;
}

export class ZoomScopeMissing extends Error { constructor(m: string) { super(m); this.name = 'ZoomScopeMissing'; } }

type ZoomGet = <T>(path: string) => Promise<T>;
const defaultZoomGet: ZoomGet = (path) => zoomApiRequest('GET', path);

async function allParticipants(get: ZoomGet, meetingRef: string): Promise<ZoomParticipant[]> {
  const out: ZoomParticipant[] = [];
  let token = '';
  for (let page = 0; page < 20; page += 1) { // 20 x 300 = 6,000 rows: far above any Open House
    const q = `page_size=300${token ? `&next_page_token=${encodeURIComponent(token)}` : ''}`;
    const r = await get<{ participants?: ZoomParticipant[]; next_page_token?: string }>(`/past_meetings/${meetingRef}/participants?${q}`);
    out.push(...(r.participants || []));
    token = r.next_page_token || '';
    if (!token) break;
  }
  return out;
}

/** Participants of the meeting instance that ran at `start`. Throws ZoomScopeMissing or the Zoom error. */
export async function fetchSessionParticipants(meetingId: string, start: Date, get: ZoomGet = defaultZoomGet): Promise<{ via: 'instance' | 'latest'; participants: ZoomParticipant[] }> {
  try {
    const inst = await get<{ meetings?: Array<{ uuid: string; start_time: string }> }>(`/past_meetings/${encodeURIComponent(meetingId)}/instances`);
    const best = (inst.meetings || [])
      .map((m) => ({ ...m, drift: Math.abs(Date.parse(m.start_time) - start.getTime()) }))
      .filter((m) => Number.isFinite(m.drift) && m.drift <= INSTANCE_DRIFT_MINUTES * 60_000)
      .sort((a, b) => a.drift - b.drift)[0];
    if (!best) return { via: 'instance', participants: [] };
    return { via: 'instance', participants: await allParticipants(get, encodeMeetingUuid(best.uuid)) };
  } catch (err) {
    if (!isScopeError(err)) throw err;
    // No instance scope: the latest instance, filtered to the session window by the matcher.
  }
  try {
    return { via: 'latest', participants: await allParticipants(get, encodeURIComponent(meetingId)) };
  } catch (err) {
    if (isScopeError(err)) throw new ZoomScopeMissing((err as Error).message);
    throw err;
  }
}

export interface ZoomImportResult {
  outcome: 'imported' | 'dry_run' | 'no_session' | 'not_open_house' | 'no_meeting_link' | 'not_ended' | 'scope_missing' | 'instance_not_found' | 'zoom_error';
  via?: 'instance' | 'latest'; participants: number; matched_email: number; matched_name: number; staff: number;
  below_minimum: number; unmatched: number; outside_window: number; stored: number; promoted: number; promote_errors: number;
}

const blank = (outcome: ZoomImportResult['outcome']): ZoomImportResult =>
  ({ outcome, participants: 0, matched_email: 0, matched_name: 0, staff: 0, below_minimum: 0, unmatched: 0, outside_window: 0, stored: 0, promoted: 0, promote_errors: 0 });

/** Leads matched on Zoom for this session who are booked ONLY on the missed track. */
export const TO_PROMOTE_SQL = `
SELECT DISTINCT se.lead_id FROM scheduled_emails se
  JOIN leads l ON l.id = se.lead_id
  JOIN open_house_zoom_attendance z ON z.session_id = CAST(:sid AS uuid) AND z.email_lower = LOWER(l.email)
 WHERE se.campaign_id = :campaignId AND se.metadata->>'event_session_id' = CAST(:sid AS text)
   AND se.metadata->>'followup_track' = 'missed' AND COALESCE(se.metadata->>'reclassified', '') <> 'true'
   AND NOT EXISTS (SELECT 1 FROM scheduled_emails a WHERE a.campaign_id = :campaignId AND a.lead_id = se.lead_id
                    AND a.metadata->>'event_session_id' = CAST(:sid AS text) AND a.metadata->>'followup_track' = 'attended')`;

/** Cancel the pending missed emails and mark every missed row of this session reclassified. */
export const RECLASSIFY_MISSED_SQL = `
UPDATE scheduled_emails SET
  status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END,
  metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('reclassified', 'true', 'reclassified_at', NOW()::text)
    || CASE WHEN status = 'pending' THEN jsonb_build_object('blocked_reason', 'reclassified_attended', 'cancelled_at', NOW()::text) ELSE '{}'::jsonb END
 WHERE campaign_id = :campaignId AND lead_id = :leadId AND metadata->>'event_session_id' = CAST(:sid AS text)
   AND metadata->>'followup_track' = 'missed' AND COALESCE(metadata->>'reclassified', '') <> 'true'`;

/**
 * Import Zoom attendance for one Open House session and promote matched people to the attended
 * track. opts.dryRun: read Zoom and count, write nothing.
 */
export async function importZoomAttendance(sessionId: string, opts: { now?: Date; dryRun?: boolean; log?: Log; zoomGet?: ZoomGet } = {}): Promise<ZoomImportResult> {
  const now = opts.now ?? new Date();
  const log = opts.log ?? defaultLog;
  const [s] = await sequelize.query<{ id: string; session_date: string; start_time: string; end_time: string | null; status: string; open_house_event_id: string | null; meeting_link: string | null }>(
    `SELECT id, session_date::text AS session_date, start_time, end_time, status, open_house_event_id, meeting_link FROM live_sessions WHERE id = :sid`,
    { replacements: { sid: sessionId }, type: QueryTypes.SELECT },
  );
  if (!s) return blank('no_session');
  if (!s.open_house_event_id || s.status === 'cancelled') return blank('not_open_house');
  const meetingId = meetingIdFromLink(s.meeting_link);
  if (!meetingId) return blank('no_meeting_link');
  const start = classInstant(s.session_date, s.start_time);
  const end = sessionEnd(s);
  if (now.getTime() < end.getTime() + FOLLOWUP_GRACE_MINUTES * 60_000) return blank('not_ended');

  let fetched: { via: 'instance' | 'latest'; participants: ZoomParticipant[] };
  try {
    fetched = await fetchSessionParticipants(meetingId, start, opts.zoomGet);
  } catch (err: any) {
    const outcome = err instanceof ZoomScopeMissing ? 'scope_missing' : 'zoom_error';
    log('zoom_attendance_failed', { outcome: 'failure', error_class: err instanceof ZoomScopeMissing ? 'AuthError' : (err?.name || 'UpstreamUnavailable'), context: { session_id: sessionId, message: String(err?.message || '').slice(0, 200) } });
    return blank(outcome);
  }
  const regs = await sequelize.query<Registrant>(
    `SELECT DISTINCT ON (r.email_lower) r.email_lower AS email, l.name FROM open_house_registrations r
       LEFT JOIN leads l ON LOWER(l.email) = r.email_lower
      WHERE r.event_id = :e AND r.email_lower IS NOT NULL ORDER BY r.email_lower, l.id`,
    { replacements: { e: s.open_house_event_id }, type: QueryTypes.SELECT },
  );
  const m = matchParticipants(fetched.participants, regs, { start, end });
  const result: ZoomImportResult = {
    ...blank(opts.dryRun ? 'dry_run' : 'imported'), via: fetched.via, participants: fetched.participants.length,
    matched_email: m.matches.filter((x) => x.matched_by === 'email').length, matched_name: m.matches.filter((x) => x.matched_by === 'name').length,
    staff: m.staff, below_minimum: m.below_minimum, unmatched: m.unmatched, outside_window: m.outside_window,
  };
  if (fetched.participants.length > 0 && m.outside_window === fetched.participants.length) result.outcome = 'instance_not_found';
  if (opts.dryRun || result.outcome === 'instance_not_found') { log('zoom_attendance', { outcome: 'success', context: { session_id: sessionId, ...result } }); return result; }

  await ensureZoomAttendanceTable();
  for (const x of m.matches) {
    await sequelize.query(INSERT_ZOOM_ATTENDANCE_SQL, { replacements: { sid: sessionId, email: x.email, matchedBy: x.matched_by, minutes: x.minutes, joinedAt: x.first_join_at } });
    result.stored += 1;
  }
  const campaign = await findFollowupCampaign();
  if (campaign && campaign.status === 'active') {
    const leads = await sequelize.query<{ lead_id: number }>(TO_PROMOTE_SQL, { replacements: { sid: sessionId, campaignId: campaign.id }, type: QueryTypes.SELECT });
    for (const { lead_id } of leads) {
      try {
        await sequelize.query(RECLASSIFY_MISSED_SQL, { replacements: { sid: sessionId, campaignId: campaign.id, leadId: lead_id } });
        const r = await bookOpenHouseFollowups(sessionId, { now, leadId: Number(lead_id), log });
        if (r.booked > 0) result.promoted += 1;
      } catch (err: any) {
        result.promote_errors += 1;
        log('zoom_promote_failed', { outcome: 'failure', error_class: err?.name || 'DatabaseError', context: { session_id: sessionId, lead_id, message: err?.message } });
      }
    }
  }
  log('zoom_attendance', { outcome: result.promote_errors ? 'partial' : 'success', context: { session_id: sessionId, ...result } });
  return result;
}

/** The hourly run: every Open House from the follow-up lookback window. Never throws. */
export async function importRecentZoomAttendance(opts: { now?: Date; log?: Log } = {}): Promise<ZoomImportResult[]> {
  const log = opts.log ?? defaultLog;
  try {
    const sessions = await sequelize.query<{ id: string }>(
      `SELECT id FROM live_sessions WHERE open_house_event_id IS NOT NULL AND status <> 'cancelled'
          AND session_date BETWEEN CURRENT_DATE - CAST(:days AS int) AND CURRENT_DATE ORDER BY session_date`,
      { replacements: { days: FOLLOWUP_LOOKBACK_DAYS }, type: QueryTypes.SELECT },
    );
    const out: ZoomImportResult[] = [];
    for (const s of sessions) {
      // One session's failure (a DB error mid-import) must not stop the others; the next hour retries.
      try { out.push(await importZoomAttendance(s.id, opts)); } catch (err: any) {
        log('zoom_attendance_failed', { outcome: 'failure', error_class: err?.name || 'DatabaseError', context: { session_id: s.id, message: err?.message } });
      }
    }
    return out;
  } catch (err: any) {
    log('zoom_attendance_run_failed', { outcome: 'failure', error_class: err?.name || 'Error', context: { message: err?.message } });
    return [];
  }
}
