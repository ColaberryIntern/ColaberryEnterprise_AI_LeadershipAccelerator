import api from '../utils/api';

/**
 * The class workspace's Live tab (WL5): the room in one read, mark a moment, and answers to the questions
 * waiting for Ali. Full administrators only; anyone else gets a 403 from every call here.
 */
export type MomentKind = 'clip' | 'quote' | 'question' | 'demo' | 'note';
export interface Moment { id: string; kind: MomentKind; at: string; slideIndex: number | null; slideTitle: string | null; note: string | null; by: string | null }
export interface LiveStatus {
  session: { id: string; title: string; date: string; start: string; end: string; status: string; meetingLink: string | null; zoomMeetingId: string | null };
  state: 'not_started' | 'live' | 'paused';
  checkedIn: number;
  waiting: number;
  slide: { index: number; number: number; title: string; phase: string | null; follow: string | null; nextTitle: string | null; updatedAt: string } | null;
  slides: number;
  pulse: { here: number; building: number; stuck: number; finished: number };
  escalations: { id: string; question: string; options: string[]; askedBy: string | null; askedAt: string }[];
  questions: { id: string; content: string; askedBy: string; askedAt: string }[];
  moments: Moment[];
  recording: { state: 'unknown'; reason: string };
  serverTime: string;
}

const base = (sessionId: string) => `/api/admin/live/sessions/${sessionId}`;
export const getLiveStatus = async (sessionId: string): Promise<LiveStatus> => (await api.get(`${base(sessionId)}/status`)).data;
export const markMoment = async (sessionId: string, kind: MomentKind, note?: string): Promise<{ moment: Moment; deduped: boolean }> =>
  (await api.post(`${base(sessionId)}/moments`, note ? { kind, note } : { kind })).data;
export const answerQuestion = async (sessionId: string, questionId: string, body: { text: string } | { outLoud: true }): Promise<{ posted: boolean }> =>
  (await api.post(`${base(sessionId)}/questions/${questionId}/answer`, body)).data;
export const answerEscalation = async (sessionId: string, escalationId: string, body: { choice: number | 'skip' } | { text: string }): Promise<{ posted: boolean }> =>
  (await api.post(`${base(sessionId)}/escalations/${escalationId}/answer`, body)).data;
