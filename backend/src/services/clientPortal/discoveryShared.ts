/**
 * Discovery questions (EP2.1), the pure rules both sides share: who may edit a section, the shape of a
 * section on screen, and the one refusal class (its status is the HTTP status the routes answer with).
 * No database access here, so the client view can use it without crossing the wall.
 */
import type { PortalRole } from './clientPortalAccess';

export class DiscoveryRefused extends Error {
  readonly name = 'DiscoveryRefused';
  constructor(message: string, readonly status: 400 | 403 | 404 | 409) { super(message); }
}

export interface Question { id: string; text: string }
export interface AnsweredQuestion extends Question { answer: string; updatedAt: string | null }
export interface SectionView {
  id: string;
  title: string;
  assignee: { enrollmentId: string; name: string } | null;
  questions: AnsweredQuestion[];
  answered: number;
  total: number;
}

/**
 * A viewer never edits. Anyone else edits an unassigned section; an assigned section only by its assignee
 * or a portal admin (mockup: "hand each section to the right person on your team").
 */
export function canEditSection(role: PortalRole, assigneeId: string | null, me: string): boolean {
  if (role === 'viewer') return false;
  return assigneeId === null || assigneeId === me || role === 'admin';
}

/** Hand-off: an admin, the current assignee, or (when nobody has it yet) any contributor. */
export const canHandSection = canEditSection;

/** The stored question list, defensively: anything that is not {id, text} strings is dropped. */
export function questionsOf(raw: unknown): Question[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((q): q is Question => Boolean(q) && typeof (q as Question).id === 'string' && typeof (q as Question).text === 'string')
    .map((q) => ({ id: q.id, text: q.text }));
}

export interface AnswerRow { questionId: string; answer: string; updatedAt: string | null }

/** One section on screen: every question with its saved answer (blank if none) and the answered count. */
export function sectionView(
  s: { id: string; title: string; questions: unknown; assigneeId: string | null },
  answers: AnswerRow[],
  names: Map<string, string>,
): SectionView {
  const byQ = new Map(answers.map((a) => [a.questionId, a]));
  const questions = questionsOf(s.questions).map((q) => ({ ...q, answer: byQ.get(q.id)?.answer ?? '', updatedAt: byQ.get(q.id)?.updatedAt ?? null }));
  return {
    id: s.id,
    title: s.title,
    assignee: s.assigneeId ? { enrollmentId: s.assigneeId, name: names.get(s.assigneeId) || 'A colleague' } : null,
    questions,
    answered: questions.filter((q) => q.answer.trim().length > 0).length,
    total: questions.length,
  };
}
