import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { listMoments, slideTitles, type Moment } from '../moments/moments';

/**
 * The Live tab's one read (WL5.1), polled every 3 seconds while the tab is open: who is in, the slide on
 * screen and the next one, the room's pulse, the questions waiting for Ali (chat escalations and private
 * questions not yet answered), the moments marked so far, and the room link.
 *
 * Cheap by design: eight indexed reads run in parallel, each bounded (LIMIT) or an aggregate, and nothing
 * calls Zoom. Recording state is reported as "unknown": Zoom tells Colaberry about recordings only after
 * the meeting (recording.completed), so a live state would be a guess, and this page never guesses.
 * Read-only. Failure modes: unknown session (404); any database error surfaces as a 500 and the next poll
 * tries again.
 */
export class LiveStatusError extends Error {
  constructor(readonly status: number, message: string, readonly code: string) { super(message); this.name = 'LiveStatusError'; }
}

/** The deck broadcasts every slide change; no broadcast in this long means the deck is not running. */
export const LIVE_WINDOW_MS = 10 * 60_000;
export const PULSE_STATES = ['here', 'building', 'stuck', 'finished'] as const;
type Pulse = Record<(typeof PULSE_STATES)[number], number>;

export interface LiveStatus {
  session: { id: string; title: string; date: string; start: string; end: string; status: string; meetingLink: string | null; zoomMeetingId: string | null };
  state: 'not_started' | 'live' | 'paused';
  checkedIn: number;
  waiting: number;
  slide: { index: number; number: number; title: string; phase: string | null; follow: string | null; nextTitle: string | null; updatedAt: string } | null;
  slides: number;
  pulse: Pulse;
  escalations: { id: string; question: string; options: string[]; askedBy: string | null; askedAt: string }[];
  questions: { id: string; content: string; askedBy: string; askedAt: string }[];
  moments: Moment[];
  recording: { state: 'unknown'; reason: string };
  serverTime: string;
}

interface SessionRow { id: string; title: string; date: string; start: string; end: string; status: string; meeting_link: string | null; zoom_meeting_id: string | null }
interface Broadcast { state: Record<string, unknown> | string; updated_at: Date | string }
const q = <T extends object>(sql: string, sid: string) => sequelize.query<T>(sql, { replacements: { sid }, type: QueryTypes.SELECT });
const iso = (d: Date | string) => new Date(d).toISOString();

/**
 * JSONB normally arrives parsed; a string that will not parse (a corrupt row) must not fail every 3-second
 * poll, so it reads as `fallback` and is logged once per poll with its class.
 */
function jsonOf<T>(v: unknown, fallback: T, what: string): T {
  if (typeof v !== 'string') return (v ?? fallback) as T;
  try { return JSON.parse(v) as T; } catch (e) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'weekly_live.live_status_bad_json', outcome: 'partial', error_class: e instanceof Error ? e.name : 'SyntaxError', context: { what } }));
    return fallback;
  }
}

function followText(f: unknown): string | null {
  if (!f || typeof f !== 'object') return null;
  const o = f as Record<string, unknown>;
  const t = [o.heading, o.body].find((x) => typeof x === 'string' && x.trim()); // FollowAlong (liveFollowAlong.ts)
  return t ? String(t) : null;
}

export async function getLiveStatus(sessionId: string, now: Date = new Date()): Promise<LiveStatus> {
  const [sessions, guests, broadcasts, guestPulse, memberPulse, escalations, questions, moments, titles] = await Promise.all([
    q<SessionRow>(`SELECT id, title, to_char(session_date, 'YYYY-MM-DD') AS date, start_time AS start, end_time AS "end", status::text AS status, meeting_link, zoom_meeting_id FROM live_sessions WHERE id = :sid`, sessionId),
    q<{ in_room: number; waiting: number }>(`SELECT COUNT(*) FILTER (WHERE NOT awaiting_class)::int AS in_room, COUNT(*) FILTER (WHERE awaiting_class)::int AS waiting FROM session_guests WHERE session_id = :sid`, sessionId),
    q<Broadcast>('SELECT state, updated_at FROM session_broadcast WHERE session_id = :sid', sessionId),
    q<{ state: string; n: number }>('SELECT pulse_state AS state, COUNT(*)::int AS n FROM session_guests WHERE session_id = :sid AND pulse_state IS NOT NULL GROUP BY pulse_state', sessionId),
    q<{ state: string; n: number }>('SELECT state, COUNT(*)::int AS n FROM session_pulse WHERE session_id = :sid GROUP BY state', sessionId),
    q<{ id: string; question: string; options: string[] | string; asked_by: string | null; created_at: Date | string }>(
      `SELECT e.id, e.question, e.options, m.display_name AS asked_by, e.created_at FROM session_chat_escalations e JOIN session_live_chat m ON m.id = e.message_id
        WHERE e.session_id = :sid AND e.status = 'pending' ORDER BY e.created_at ASC LIMIT 20`, sessionId),
    q<{ id: string; content: string; sender_name: string; created_at: Date | string }>(
      `SELECT g.id, g.content, g.sender_name, g.created_at FROM session_guest_questions g
        WHERE g.session_id = :sid AND NOT EXISTS (SELECT 1 FROM weekly_live_question_answers a WHERE a.question_id = g.id)
        ORDER BY g.created_at ASC LIMIT 20`, sessionId),
    listMoments(sessionId, 20),
    slideTitles(sessionId),
  ]);
  const s = sessions[0];
  if (!s) throw new LiveStatusError(404, 'Not found', 'not_found');

  const b = broadcasts[0];
  const st = b ? jsonOf<Record<string, unknown> | null>(b.state, null, 'broadcast') : null;
  const idx = st && Number.isInteger(Number(st.slide_index)) ? Number(st.slide_index) : null;
  const slide = st && idx !== null ? {
    index: idx, number: idx + 1, title: String(st.title || titles.get(idx) || `Slide ${idx + 1}`), phase: typeof st.phase === 'string' ? st.phase : null,
    follow: followText(st.follow), nextTitle: typeof st.next_title === 'string' ? st.next_title : titles.get(idx + 1) ?? null, updatedAt: iso(b.updated_at),
  } : null;
  const state = !b ? 'not_started' : now.getTime() - new Date(b.updated_at).getTime() <= LIVE_WINDOW_MS ? 'live' : 'paused';

  const pulse = Object.fromEntries(PULSE_STATES.map((k) => [k, 0])) as Pulse;
  for (const r of [...guestPulse, ...memberPulse]) if ((PULSE_STATES as readonly string[]).includes(r.state)) pulse[r.state as keyof Pulse] += Number(r.n) || 0;

  return {
    session: { id: s.id, title: s.title, date: s.date, start: s.start, end: s.end, status: s.status, meetingLink: s.meeting_link, zoomMeetingId: s.zoom_meeting_id },
    state, checkedIn: Number(guests[0]?.in_room) || 0, waiting: Number(guests[0]?.waiting) || 0, slide, slides: titles.size, pulse,
    escalations: escalations.map((e) => ({ id: e.id, question: e.question, options: ((o: unknown) => (Array.isArray(o) ? o.map(String) : []))(jsonOf<unknown>(e.options, [], 'escalation_options')), askedBy: e.asked_by, askedAt: iso(e.created_at) })),
    questions: questions.map((g) => ({ id: g.id, content: g.content, askedBy: g.sender_name, askedAt: iso(g.created_at) })),
    moments,
    recording: { state: 'unknown', reason: 'Zoom reports a recording only after the class ends. Check the Zoom window.' },
    serverTime: now.toISOString(),
  };
}
