import { z } from 'zod';
import { sequelize } from '../../config/database';
import { getSetting } from '../settingsService';
import { roleMatches, SIMULATIONS, simulationById, type Simulation } from './simulations/catalog';

/**
 * Career Prep job simulations, Release 1 (Ali 2026-12-30): the student works a practice version of the job (a static
 * simulation, opened in a new tab), then DEFENDS it on camera, one recorded answer per stakeholder question. Only the
 * recorded defense is evidence; the simulation itself sends nothing back (Ali's decision 2: clicks never count).
 *
 * WHO SEES ONE: a simulation is shown to a student when one of their interviews has a role it matches (catalog
 * roleMatches), or when their enrollment is listed for it in system_settings `career_prep_simulation_assignments`
 * ({ "<simulation id>": ["<enrollment id>", ...] }). A missing, malformed or unreadable setting means role match only
 * (fail closed, logged with error_class).
 *
 * THE DEFENSE is a prep_sessions row of kind 'assignment' (no plan) with one Try segment per question, so the existing
 * recorder, scoring, retry key and saved-answer flow apply unchanged: segment_index = question index. Pace and filler
 * scores from those recordings feed readiness exactly as a daily Try does. "A good answer includes" is shown for a
 * question only once it has a scored answer: answer first, then compare (Kes's instruction in the kit).
 *
 * IDEMPOTENT: startAssignment under a per-student advisory lock returns the same session every time (a paused or ended
 * one is reopened, so answers are never lost); prep_assignments is keyed (enrollment, simulation); completed_at is
 * written once (WHERE completed_at IS NULL) when every question has a scored answer and every self-check is ticked.
 * FAILURE: database errors reach the route, which answers 500 with nothing half-written (start is one transaction).
 */
export const ASSIGNMENT_SETTING = 'career_prep_simulation_assignments';
export class AssignmentNotFoundError extends Error { constructor() { super('not found'); this.name = 'NotFoundError'; } }

type Reader = (key: string) => Promise<unknown>;
const AssignmentList = z.record(z.string(), z.array(z.string().min(1)));

function logProblem(errorClass: string, detail: string): void {
  console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'career_prep_assignment_setting_ignored', outcome: 'failure', error_class: errorClass, context: { detail } }));
}

async function assignedIds(enrollmentId: string, read: Reader): Promise<Set<string>> {
  try {
    const raw = await read(ASSIGNMENT_SETTING);
    if (raw === null || raw === undefined) return new Set();
    const parsed = AssignmentList.safeParse(typeof raw === 'string' ? JSON.parse(raw) : raw);
    if (!parsed.success) { logProblem('ValidationError', `${ASSIGNMENT_SETTING} is not { simulationId: [enrollmentId] }`); return new Set(); }
    return new Set(Object.entries(parsed.data).filter(([, ids]) => ids.includes(enrollmentId)).map(([sim]) => sim));
  } catch (e) {
    logProblem(e instanceof SyntaxError ? 'ValidationError' : 'UpstreamUnavailable', (e as Error).message);
    return new Set();
  }
}

/** The simulations this student may open: assigned to them, or matching the role of one of their interviews. */
export async function availableSimulations(enrollmentId: string, read: Reader = getSetting): Promise<Simulation[]> {
  const [rows] = await sequelize.query('SELECT role FROM career_interviews WHERE enrollment_id = :e', { replacements: { e: enrollmentId } });
  const roles = (rows as Array<{ role: string | null }>).map((r) => String(r.role ?? ''));
  const assigned = await assignedIds(enrollmentId, read);
  return SIMULATIONS.filter((s) => assigned.has(s.id) || roles.some((r) => roleMatches(s, r)));
}

export async function availableSimulation(enrollmentId: string, id: string, read: Reader = getSetting): Promise<Simulation> {
  const sim = simulationById(id);
  if (!sim || !(await availableSimulations(enrollmentId, read)).some((s) => s.id === id)) throw new AssignmentNotFoundError();
  return sim;
}

export interface AssignmentQuestion { index: number; asker: string; text: string; evidence: string; answered: boolean; goodAnswer: string[] | null }
export interface AssignmentView {
  id: string; title: string; role: string; summary: string; fictionNote: string; path: string;
  exercises: Simulation['exercises']; questions: AssignmentQuestion[]; selfChecks: Array<{ index: number; text: string; checked: boolean }>;
  sessionId: string | null; startedAt: string | null; completedAt: string | null; answered: number; total: number;
}
type AssignmentRow = { session_id: string | null; self_checks: unknown; started_at: string | Date; completed_at: string | Date | null };

const checksOf = (raw: unknown, n: number): Set<number> =>
  new Set((Array.isArray(raw) ? raw : []).filter((v): v is number => Number.isInteger(v) && v >= 0 && v < n));
const iso = (d: string | Date | null): string | null => (d ? new Date(d).toISOString() : null);

async function answeredIndexes(enrollmentId: string, sessionId: string | null): Promise<Set<number>> {
  if (!sessionId) return new Set();
  const [rows] = await sequelize.query(
    `SELECT DISTINCT segment_index FROM prep_attempts WHERE session_id = :s AND enrollment_id = :e AND status = 'done' AND kind = 'try'`,
    { replacements: { s: sessionId, e: enrollmentId } });
  return new Set((rows as Array<{ segment_index: number }>).map((r) => Number(r.segment_index)));
}

/** The pure view: question text always; "a good answer includes" only for a question already answered. */
export function buildView(sim: Simulation, row: AssignmentRow | null, answered: Set<number>): AssignmentView {
  const checked = checksOf(row?.self_checks, sim.selfChecks.length);
  const questions = sim.questions.map((q, index) => ({ index, asker: q.asker, text: q.text, evidence: q.evidence, answered: answered.has(index), goodAnswer: answered.has(index) ? q.goodAnswer : null }));
  return {
    id: sim.id, title: sim.title, role: sim.role, summary: sim.summary, fictionNote: sim.fictionNote, path: sim.path, exercises: sim.exercises,
    questions, selfChecks: sim.selfChecks.map((text, index) => ({ index, text, checked: checked.has(index) })),
    sessionId: row?.session_id ? String(row.session_id) : null, startedAt: iso(row?.started_at ?? null), completedAt: iso(row?.completed_at ?? null),
    answered: questions.filter((q) => q.answered).length, total: questions.length,
  };
}

export const isComplete = (v: AssignmentView): boolean => v.answered === v.total && v.selfChecks.every((c) => c.checked);

async function loadRow(enrollmentId: string, simId: string): Promise<AssignmentRow | null> {
  const [rows] = await sequelize.query('SELECT session_id, self_checks, started_at, completed_at FROM prep_assignments WHERE enrollment_id = :e AND simulation_id = :sim',
    { replacements: { e: enrollmentId, sim: simId } });
  return (rows as AssignmentRow[])[0] ?? null;
}

/** The student's assignment for one simulation (not started = no session yet). Marks it complete, once, when it is. */
export async function getAssignment(enrollmentId: string, sim: Simulation, now = new Date()): Promise<AssignmentView> {
  const row = await loadRow(enrollmentId, sim.id);
  const v = buildView(sim, row, await answeredIndexes(enrollmentId, row?.session_id ?? null));
  if (row && !v.completedAt && isComplete(v)) {
    await sequelize.query('UPDATE prep_assignments SET completed_at = :now WHERE enrollment_id = :e AND simulation_id = :sim AND completed_at IS NULL',
      { replacements: { now, e: enrollmentId, sim: sim.id } });
    return { ...v, completedAt: now.toISOString() };
  }
  return v;
}

/** Start (or resume) the defense: the same session every time, reopened if it was paused or ended. */
export async function startAssignment(enrollmentId: string, sim: Simulation, now = new Date()): Promise<AssignmentView> {
  await sequelize.transaction(async (transaction) => {
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:k))', { replacements: { k: `prep_assignment:${enrollmentId}:${sim.id}` }, transaction });
    const [rows] = await sequelize.query(
      `SELECT a.session_id, s.status FROM prep_assignments a LEFT JOIN prep_sessions s ON s.id = a.session_id
        WHERE a.enrollment_id = :e AND a.simulation_id = :sim`,
      { replacements: { e: enrollmentId, sim: sim.id }, transaction });
    const found = (rows as Array<{ session_id: string | null; status: string | null }>)[0];
    if (found?.session_id && found.status) {
      if (found.status !== 'running') await sequelize.query(`UPDATE prep_sessions SET status = 'running', ended_at = NULL WHERE id = :s`, { replacements: { s: found.session_id }, transaction });
      return;
    }
    const segments = sim.questions.map((q) => ({ kind: 'try', title: `${q.asker}: ${q.text}`, minutes: 3, state: 'pending' }));
    const [made] = await sequelize.query(
      `INSERT INTO prep_sessions (plan_id, enrollment_id, started_at, segments, status, kind) VALUES (NULL, :e, :now, CAST(:segs AS JSONB), 'running', 'assignment') RETURNING id`,
      { replacements: { e: enrollmentId, now, segs: JSON.stringify(segments) }, transaction });
    const sessionId = String((made as Array<{ id: string }>)[0].id);
    await sequelize.query(
      `INSERT INTO prep_assignments (enrollment_id, simulation_id, session_id, started_at) VALUES (:e, :sim, :s, :now)
       ON CONFLICT (enrollment_id, simulation_id) DO UPDATE SET session_id = EXCLUDED.session_id`,
      { replacements: { e: enrollmentId, sim: sim.id, s: sessionId, now }, transaction });
  });
  return getAssignment(enrollmentId, sim, now);
}

/** Replace the ticked self-checks (indexes into the simulation's list). Only after the assignment is started. */
export async function setSelfChecks(enrollmentId: string, sim: Simulation, checked: number[], now = new Date()): Promise<AssignmentView> {
  const valid = [...checksOf(checked, sim.selfChecks.length)].sort((a, b) => a - b);
  const [updated] = await sequelize.query('UPDATE prep_assignments SET self_checks = CAST(:c AS JSONB) WHERE enrollment_id = :e AND simulation_id = :sim RETURNING 1 AS ok',
    { replacements: { c: JSON.stringify(valid), e: enrollmentId, sim: sim.id } });
  if (!(updated as unknown[]).length) throw new AssignmentNotFoundError();
  return getAssignment(enrollmentId, sim, now);
}
