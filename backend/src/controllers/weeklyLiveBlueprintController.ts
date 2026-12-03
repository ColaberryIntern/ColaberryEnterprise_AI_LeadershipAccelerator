import type { Request, Response } from 'express';
import { z } from 'zod';
import { blueprintForEdit, editDeck, unlockEdits, type BlueprintEditView } from '../services/weeklyLive/deck/deckService';
import { fail } from './weeklyLiveDeckController';

/**
 * Reviewed edits on a session plan (WL9.6). Full administrators only (in the router).
 * GET returns the plan and which fields are kept on a new plan; PATCH saves edits (each one is locked) and
 * rebuilds the deck; POST unlock stops keeping fields. Bodies are Zod-strict; answers are checked.
 */
const Id = z.string().uuid();
const Path = z.string().min(1).max(80).regex(/^(graphic|[a-zA-Z]+(\.(\d{1,2}|[a-zA-Z]+)){0,4})$/);
const EditBody = z.object({
  edits: z.array(z.object({
    path: Path,
    value: z.union([z.string().max(2000), z.number().int().min(0).max(25), z.object({ svg: z.string().max(200_000), alt: z.string().max(160) }).strict(), z.null()]),
  }).strict()).min(1).max(20),
}).strict();
const UnlockBody = z.object({ paths: z.array(Path).min(1).max(50) }).strict();
const ViewSchema = z.object({ blueprint: z.record(z.string(), z.unknown()), locked: z.array(z.string()), notPlaced: z.array(z.string()) }).strict();

function checked(value: BlueprintEditView): BlueprintEditView {
  const p = ViewSchema.safeParse(value);
  if (!p.success) {
    const where = p.error.issues[0].path.join('.');
    if (process.env.NODE_ENV !== 'production') throw Object.assign(new Error(`Blueprint response does not match its type at ${where}`), { name: 'ContractViolation' });
    console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'weekly_live.blueprint_response', outcome: 'failure', error_class: 'ContractViolation', context: { path: where } }));
  }
  return value;
}

const bad = (res: Response, e: z.ZodError) => res.status(400).json({ error: 'Invalid request', issues: e.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });

export async function handleGetBlueprint(req: Request, res: Response) {
  const id = Id.safeParse(req.params.id);
  if (!id.success) return res.status(404).json({ error: 'Not found' });
  try { return res.json(checked(await blueprintForEdit(id.data))); } catch (e) { return fail(res, e); }
}

export async function handleEditBlueprint(req: Request, res: Response) {
  const id = Id.safeParse(req.params.id);
  if (!id.success) return res.status(404).json({ error: 'Not found' });
  const body = EditBody.safeParse(req.body ?? {});
  if (!body.success) return bad(res, body.error);
  try { return res.json(checked(await editDeck(id.data, body.data.edits))); } catch (e) { return fail(res, e); }
}

export async function handleUnlockBlueprint(req: Request, res: Response) {
  const id = Id.safeParse(req.params.id);
  if (!id.success) return res.status(404).json({ error: 'Not found' });
  const body = UnlockBody.safeParse(req.body ?? {});
  if (!body.success) return bad(res, body.error);
  try { return res.json(checked(await unlockEdits(id.data, body.data.paths))); } catch (e) { return fail(res, e); }
}
