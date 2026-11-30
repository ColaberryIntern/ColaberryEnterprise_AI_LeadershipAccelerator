import type { Request, Response } from 'express';
import { z } from 'zod';
import { getWorkspace, setProofReady, WorkspaceError, type Workspace } from '../services/weeklyLive/workspace/workspaceService';

/** Class workspace API (WL4.3). Full administrators only (in the router). Ids and bodies validated; answers checked. */
const Id = z.string().uuid();
const ProofBody = z.object({ ready: z.boolean() }).strict();
const str = z.string(); const strOrNull = z.string().nullable();
const Slide = z.object({ title: str, min: z.number(), do: str, say: z.array(str), read: str, clip: str, follow: str, prompt: strOrNull, vote: z.boolean() }).strict();
const WorkspaceSchema = z.object({
  session: z.object({ id: Id, title: str, cohortId: Id, cohortName: strOrNull, sessionNumber: z.number().int(), date: str, start: str, end: str, status: str, meetingLink: strOrNull }).strict(),
  plan: z.object({ id: Id, status: str, origin: z.enum(['created', 'adopted']).nullable(), topic: z.object({ title: str, week: z.number().int(), score: z.number() }).strict().nullable() }).strict().nullable(),
  deck: z.object({ saved: z.boolean(), studio: z.boolean(), slides: z.array(Slide) }).strict(),
  brief: z.object({ status: str, todoUrl: strOrNull }).strict().nullable(),
  checklist: z.array(z.object({ key: z.enum(['session', 'zoom', 'deck', 'brief', 'proof']), label: str, state: z.enum(['done', 'todo', 'manual']), detail: str }).strict()),
}).strict();
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const inStep: Same<z.infer<typeof WorkspaceSchema>, Workspace> = true;
void inStep;

function checked(value: Workspace): Workspace {
  const p = WorkspaceSchema.safeParse(value);
  if (!p.success) {
    const where = p.error.issues[0].path.join('.');
    if (process.env.NODE_ENV !== 'production') throw Object.assign(new Error(`Workspace response does not match its type at ${where}`), { name: 'ContractViolation' });
    console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'weekly_live.workspace_response', outcome: 'failure', error_class: 'ContractViolation', context: { path: where } }));
  }
  return value;
}
function fail(res: Response, e: unknown) {
  if (e instanceof WorkspaceError) return res.status(e.status).json({ error: e.message, code: e.code });
  console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'weekly_live.workspace', outcome: 'failure', error_class: e instanceof Error ? e.name : 'Unknown' }));
  return res.status(500).json({ error: 'Something went wrong' });
}

export async function handleGetWorkspace(req: Request, res: Response) {
  const id = Id.safeParse(req.params.id);
  if (!id.success) return res.status(404).json({ error: 'Not found' });
  try { return res.json(checked(await getWorkspace(id.data))); } catch (e) { return fail(res, e); }
}

export async function handleProofReady(req: Request, res: Response) {
  const id = Id.safeParse(req.params.id);
  if (!id.success) return res.status(404).json({ error: 'Not found' });
  const body = ProofBody.safeParse(req.body ?? {});
  if (!body.success) return res.status(400).json({ error: 'Invalid request', issues: body.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
  try { return res.json(checked(await setProofReady(id.data, body.data.ready, req.admin?.email ?? 'an administrator'))); } catch (e) { return fail(res, e); }
}
