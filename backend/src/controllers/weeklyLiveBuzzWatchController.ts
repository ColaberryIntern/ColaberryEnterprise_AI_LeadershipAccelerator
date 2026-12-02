import type { Request, Response } from 'express';
import { z } from 'zod';
import { MAX_LIKE_OURS_QUERIES } from '../services/weeklyLive/shorts/buzzCheck';
import { centralDate, SLOTS } from '../services/weeklyLive/buzzWatch/buzzWatchRules';
import { addWatch, listWatches, removeWatch, WatchLimitError } from '../services/weeklyLive/buzzWatch/buzzWatchStore';
import { enabled } from '../services/weeklyLive/buzzWatch/buzzWatchJob';

/**
 * Buzz watches (WL9.2): add, list and remove the Shorts whose buzz check re-runs every night until they
 * post. Full administrators only (in the router). Adding the same Short twice returns the first watch.
 */
const Text = (max: number) => z.string().trim().min(2).max(max);
const AddBody = z.object({
  slot: z.enum(SLOTS),
  topic: Text(80),
  names: z.array(Text(60)).max(5).default([]),
  likeOursQueries: z.array(Text(80)).min(1).max(MAX_LIKE_OURS_QUERIES),
  postOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD'),
}).strict();
const IdParam = z.string().uuid();

// Outbound contract: every watch leaves in this shape. Dev and test fail loud; production logs and continues.
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const WatchOut = z.object({
  id: z.string(), slot: z.enum(SLOTS), topic: z.string(), names: z.array(z.string()), queries: z.array(z.string()), post_on: Day,
  last_checked_on: Day.nullable(), last_pass: z.boolean().nullable(), last_reason: z.string().nullable(), last_result: z.unknown(), alerted_on: Day.nullable(),
}).strict();
function checkedWatches<T>(watches: T[]): T[] {
  for (const w of watches) {
    const p = WatchOut.safeParse(w);
    if (p.success) continue;
    const where = p.error.issues[0].path.join('.');
    if (process.env.NODE_ENV !== 'production') throw Object.assign(new Error(`buzz watch response does not match its type at ${where}`), { name: 'ContractViolation' });
    log('response', 'failure', { error_class: 'ContractViolation', context: { path: where } });
  }
  return watches;
}

const log = (event: string, outcome: string, extra: Record<string, unknown> = {}) =>
  (outcome === 'success' ? console.log : console.error)(JSON.stringify({ level: outcome === 'success' ? 'info' : 'error', service: 'backend', event: `weekly_live.buzz_watch.${event}`, outcome, ...extra }));
const fail = (res: Response, event: string, e: unknown) => {
  log(event, 'failure', { error_class: e instanceof Error ? e.name : 'Unknown' });
  return res.status(500).json({ error: 'The buzz watch could not be saved. Try again.' });
};

export async function handleListWatches(_req: Request, res: Response) {
  try { return res.json({ enabled: enabled(), watches: checkedWatches(await listWatches(centralDate(new Date()))) }); } catch (e) { return fail(res, 'list', e); }
}

export async function handleAddWatch(req: Request, res: Response) {
  const body = AddBody.safeParse(req.body ?? {});
  if (!body.success) return res.status(400).json({ error: 'Invalid request', issues: body.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
  const today = centralDate(new Date());
  const d = body.data;
  if (Number.isNaN(Date.parse(`${d.postOn}T12:00:00Z`)) || d.postOn < today) return res.status(400).json({ error: 'The post date must be today or later.' });
  try {
    const r = await addWatch({ slot: d.slot, topic: d.topic, names: d.names, queries: d.likeOursQueries, post_on: d.postOn, created_by: req.admin?.email ?? null }, today);
    checkedWatches([r.watch]);
    log('add', 'success', { context: { created: r.created, slot: d.slot } });
    return res.status(r.created ? 201 : 200).json(r);
  } catch (e) {
    if (e instanceof WatchLimitError) return res.status(409).json({ error: e.message });
    return fail(res, 'add', e);
  }
}

export async function handleRemoveWatch(req: Request, res: Response) {
  const id = IdParam.safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ error: 'Invalid watch id' });
  try { return (await removeWatch(id.data)) ? res.json({ removed: true }) : res.status(404).json({ error: 'No such watch' }); } catch (e) { return fail(res, 'remove', e); }
}
