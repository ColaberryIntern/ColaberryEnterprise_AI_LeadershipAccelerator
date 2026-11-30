import api from '../utils/api';

/**
 * The Studio class workspace (WL4.3), and the deck (WL4.2) and Jackie's brief (WL4.4) it drives.
 * Full administrators only; anyone else gets a 403 from every call here.
 */
export interface StorySlide { title: string; min: number; do: string; say: string[]; read: string; clip: string; follow: string; prompt: string | null; vote: boolean }
export interface CheckItem { key: 'session' | 'zoom' | 'deck' | 'brief' | 'proof'; label: string; state: 'done' | 'todo' | 'manual'; detail: string }
export interface Workspace {
  session: { id: string; title: string; cohortId: string; cohortName: string | null; sessionNumber: number; date: string; start: string; end: string; status: string; meetingLink: string | null };
  plan: { id: string; status: string; origin: 'created' | 'adopted' | null; topic: { title: string; week: number; score: number } | null } | null;
  deck: { saved: boolean; studio: boolean; slides: StorySlide[] };
  brief: { status: string; todoUrl: string | null } | null;
  checklist: CheckItem[];
}
export interface DeckStatus { status: 'none' | 'writing' | 'ready' | 'failed'; error: string | null; problems: string[]; saved: boolean; slides: number; sessionId: string }
export interface BriefView { status: 'none' | 'writing' | 'ready' | 'failed'; error: string | null; problems: string[]; html: string | null; approved: boolean; sending: boolean; sendError: string | null; todoUrl: string | null }

/** A row in the cohort's sessions table, as the Accelerator dashboard returns it. */
export interface CohortSession {
  id: string; cohort_id: string; session_number: number; title: string; description: string; session_date: string; start_time: string; end_time: string;
  session_type: 'core' | 'lab'; meeting_link: string; status: 'scheduled' | 'live' | 'completed' | 'cancelled';
}
export interface CohortEnrollment { id: string; full_name: string; email: string; company: string }

export const getWorkspace = async (sessionId: string): Promise<Workspace> => (await api.get(`/api/admin/live/sessions/${sessionId}/workspace`)).data;
export const setProofReady = async (sessionId: string, ready: boolean): Promise<Workspace> => (await api.post(`/api/admin/live/sessions/${sessionId}/proof-ready`, { ready })).data;
export const getDeck = async (planId: string): Promise<DeckStatus> => (await api.get(`/api/admin/live/plans/${planId}/deck`)).data;
export const startDeck = async (planId: string, rewrite = false): Promise<DeckStatus> => (await api.post(`/api/admin/live/plans/${planId}/deck`, rewrite ? { rewrite } : {})).data;
export const getBrief = async (planId: string): Promise<BriefView> => (await api.get(`/api/admin/live/plans/${planId}/brief`)).data;
export const startBrief = async (planId: string, rewrite = false): Promise<BriefView> => (await api.post(`/api/admin/live/plans/${planId}/brief`, rewrite ? { rewrite } : {})).data;
export const approveBrief = async (planId: string): Promise<BriefView> => (await api.post(`/api/admin/live/plans/${planId}/brief/approve`, {})).data;

/** The cohort's sessions and roster, from the same dashboard call the Accelerator page makes. */
export async function getCohortSessions(cohortId: string): Promise<{ sessions: CohortSession[]; enrollments: CohortEnrollment[] }> {
  const d = (await api.get(`/api/admin/accelerator/cohorts/${cohortId}/dashboard`)).data;
  return { sessions: d.sessions || [], enrollments: d.enrollments || [] };
}
