import { z } from 'zod';
import fde from './fdeReturnsAssistant.json';

/**
 * Career Prep job simulations (JS R1, Ali 2026-12-30: "build release 1"). A simulation is a practice version of a job
 * the student works through before an interview, then defends on camera. Release 1 carries ONE, Kes Delele's Forward
 * Deployed Engineer example, pinned at a commit of his ai-data-workspace-kit (a static copy is served from
 * frontend/public at `path`). Nothing here is generated: the questions, what a good answer includes and the self-checks
 * are his, word for word apart from splitting each "good answer" into points.
 *
 * Validated at import (fail loud): a malformed catalog is a build defect, never something a student should meet. The
 * attempt table allows segment indexes 0..20, so a simulation has at most 20 questions.
 */
const Question = z.object({
  asker: z.string().min(2).max(80),
  text: z.string().min(5).max(300),
  goodAnswer: z.array(z.string().min(5).max(300)).min(1).max(6),
  evidence: z.string().min(2).max(120),
}).strict();

export const SimulationShape = z.object({
  id: z.string().regex(/^[a-z0-9-]{3,40}$/),
  title: z.string().min(5).max(120),
  role: z.string().min(2).max(80),
  summary: z.string().min(20).max(400),
  fictionNote: z.string().min(20).max(300),
  path: z.string().regex(/^\/career-prep\/simulations\/[a-z0-9-]+\/index\.html$/),
  source: z.object({ author: z.string(), repository: z.string().url(), folder: z.string(), commit: z.string().regex(/^[0-9a-f]{40}$/) }).strict(),
  roleMatch: z.array(z.string().min(2).max(40)).min(1),
  exercises: z.array(z.object({ name: z.string().min(2).max(60), does: z.string().min(10).max(300) }).strict()).min(1).max(10),
  questions: z.array(Question).min(1).max(20),
  selfChecks: z.array(z.string().min(10).max(200)).min(1).max(10),
}).strict();
export type Simulation = z.infer<typeof SimulationShape>;

export const SIMULATIONS: readonly Simulation[] = [SimulationShape.parse(fde)];

export function simulationById(id: string): Simulation | null {
  return SIMULATIONS.find((s) => s.id === id) ?? null;
}

/** True when an interview's role names this simulation's job (case-insensitive, whole words for short keys like "fde"). */
export function roleMatches(sim: Simulation, role: string): boolean {
  const r = role.toLowerCase();
  return sim.roleMatch.some((k) => {
    const key = k.toLowerCase();
    if (key.length > 4) return r.includes(key);
    return new RegExp(`(^|[^a-z0-9])${key.replace(/[^a-z0-9]/g, '')}($|[^a-z0-9])`).test(r);
  });
}
