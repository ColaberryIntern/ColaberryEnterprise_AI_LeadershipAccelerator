import portalApi from '../../utils/portalApi';

/**
 * Career Prep job simulations, Release 1 (backend routes/careerPrepAssignmentRoutes.ts). An assignment is a practice
 * version of a job (opened in a new tab) followed by an on-camera defense: one recorded answer per stakeholder question,
 * recorded in the assignment's own session through the existing attempt routes. "A good answer includes" (goodAnswer)
 * arrives only for a question that already has a scored answer.
 */
export interface AssignmentQuestion { index: number; asker: string; text: string; evidence: string; answered: boolean; goodAnswer: string[] | null }
export interface Assignment {
  id: string; title: string; role: string; summary: string; fictionNote: string; path: string;
  exercises: Array<{ name: string; does: string }>;
  questions: AssignmentQuestion[];
  selfChecks: Array<{ index: number; text: string; checked: boolean }>;
  sessionId: string | null; startedAt: string | null; completedAt: string | null; answered: number; total: number;
}

const BASE = '/api/portal/career-prep/assignments';

export async function fetchAssignmentsApi(): Promise<Assignment[]> {
  return (await portalApi.get(BASE)).data.assignments;
}
export async function startAssignmentApi(id: string): Promise<Assignment> {
  return (await portalApi.post(`${BASE}/${encodeURIComponent(id)}/start`)).data.assignment;
}
export async function setAssignmentChecksApi(id: string, checked: number[]): Promise<Assignment> {
  return (await portalApi.put(`${BASE}/${encodeURIComponent(id)}/checks`, { checked })).data.assignment;
}
