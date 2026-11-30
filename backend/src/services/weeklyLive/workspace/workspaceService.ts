import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { checklist, storyline, type CheckItem, type StorySlide } from './workspaceModel';

/**
 * The class workspace (WL4.3): one read that gives the Session tab everything, and the one thing a person
 * marks by hand (proof ready). Read-only apart from that mark, which is an idempotent upsert.
 */
export class WorkspaceError extends Error {
  constructor(readonly status: number, message: string, readonly code: string) { super(message); this.name = 'WorkspaceError'; }
}

export interface Workspace {
  session: { id: string; title: string; cohortId: string; cohortName: string | null; sessionNumber: number; date: string; start: string; end: string; status: string; meetingLink: string | null };
  plan: { id: string; status: string; origin: 'created' | 'adopted' | null; topic: { title: string; week: number; score: number } | null } | null;
  deck: { saved: boolean; studio: boolean; slides: StorySlide[] };
  brief: { status: string; todoUrl: string | null } | null;
  checklist: CheckItem[];
}

interface Row {
  id: string; title: string; cohort_id: string; cohort_name: string | null; session_number: number; date: string; start: string; end: string; status: string;
  meeting_link: string | null; zoom_meeting_id: string | null; deck: string | null; proof_ready_at: Date | string | null; // pg returns a Date
}
interface PlanRow { id: string; status: string; origin: 'created' | 'adopted' | null; title: string | null; week: number | null; score: number | null; brief_status: string | null; todo_url: string | null; }

const q = <T extends object>(sql: string, replacements: Record<string, unknown>) => sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });

export async function getWorkspace(sessionId: string): Promise<Workspace> {
  const [s] = await q<Row>(
    `SELECT s.id, s.title, s.cohort_id, c.name AS cohort_name, s.session_number, to_char(s.session_date, 'YYYY-MM-DD') AS date, s.start_time AS start, s.end_time AS end,
       s.status::text AS status, s.meeting_link, s.zoom_meeting_id, s.kit_config_json->'customDeck'->>'html' AS deck, k.proof_ready_at
     FROM live_sessions s LEFT JOIN cohorts c ON c.id = s.cohort_id LEFT JOIN weekly_live_session_checks k ON k.session_id = s.id
     WHERE s.id = :sessionId`, { sessionId });
  if (!s) throw new WorkspaceError(404, 'Not found', 'not_found');
  const [p] = await q<PlanRow>(
    `SELECT p.id, p.status, p.session_origin AS origin, t.title, t.week, t.topic_score::float AS score, b.status AS brief_status, b.bc_todo_url AS todo_url
     FROM weekly_live_plans p LEFT JOIN weekly_live_topics t ON t.id = p.chosen_topic_id LEFT JOIN weekly_live_briefs b ON b.plan_id = p.id AND b.topic_id = p.chosen_topic_id
     WHERE p.live_session_id = :sessionId ORDER BY p.created_at DESC, p.id LIMIT 1`, { sessionId });
  const slides = storyline(s.deck);
  const deckSaved = Boolean(s.deck && s.deck.trim());
  return {
    session: { id: s.id, title: s.title, cohortId: s.cohort_id, cohortName: s.cohort_name, sessionNumber: Number(s.session_number), date: s.date, start: s.start, end: s.end, status: s.status, meetingLink: s.meeting_link },
    plan: p ? { id: p.id, status: p.status, origin: p.origin, topic: p.title ? { title: p.title, week: Number(p.week), score: Number(p.score) } : null } : null,
    deck: { saved: deckSaved, studio: Boolean(s.deck?.includes('<meta name="generator" content="weekly-live-studio">')), slides },
    brief: p && p.brief_status ? { status: p.brief_status, todoUrl: p.todo_url } : null,
    checklist: checklist({ meetingLink: s.meeting_link, zoomMeetingId: s.zoom_meeting_id, deckSaved, slides: slides.length, planOrigin: p?.origin ?? null, briefTodoUrl: p?.todo_url ?? null, briefStatus: p?.brief_status ?? null, proofReadyAt: s.proof_ready_at ? new Date(s.proof_ready_at).toISOString() : null }),
  };
}

/** Mark (or unmark) the proof as ready. Idempotent: marking twice keeps the first time. */
export async function setProofReady(sessionId: string, ready: boolean, by: string): Promise<Workspace> {
  const [s] = await q<{ id: string }>('SELECT id FROM live_sessions WHERE id = :sessionId', { sessionId });
  if (!s) throw new WorkspaceError(404, 'Not found', 'not_found');
  await sequelize.query(
    `INSERT INTO weekly_live_session_checks (session_id, proof_ready_at, proof_ready_by, updated_at) VALUES (:sessionId, ${ready ? 'NOW()' : 'NULL'}, :by, NOW())
     ON CONFLICT (session_id) DO UPDATE SET proof_ready_at = ${ready ? 'COALESCE(weekly_live_session_checks.proof_ready_at, NOW())' : 'NULL'},
       proof_ready_by = ${ready ? 'COALESCE(weekly_live_session_checks.proof_ready_by, EXCLUDED.proof_ready_by)' : 'NULL'}, updated_at = NOW()`,
    { replacements: { sessionId, by: ready ? by : null } });
  return getWorkspace(sessionId);
}
