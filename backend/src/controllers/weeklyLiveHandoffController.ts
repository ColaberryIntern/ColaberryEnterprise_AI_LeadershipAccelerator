import { Request, Response } from 'express';
import { z } from 'zod';
import { liveTarget } from '../services/weeklyLive/handoff/handoffBasecamp';
import { enabled } from '../services/weeklyLive/handoff/handoffJob';
import { getHandoff, type Handoff } from '../services/weeklyLive/handoff/handoffStore';

/**
 * GET /api/admin/live/sessions/:id/handoff (WL9.4): where the same-night handoff stands for one class.
 * Status fields only; never transcript text, never a download link.
 */
const SessionId = z.string().uuid();

export const HandoffOutSchema = z.object({
  enabled: z.boolean(),
  handoff: z.object({
    status: z.enum(['waiting', 'posting', 'sent', 'failed']),
    videoMode: z.enum(['attached', 'link']).nullable(),
    attempts: z.number().int(),
    todoUrl: z.string().nullable(),
    lastError: z.string().nullable(),
    sentAt: z.string().nullable(),
    updatedAt: z.string(),
  }).strict().nullable(),
}).strict();
export type HandoffOut = z.infer<typeof HandoffOutSchema>;

const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

export function toOut(h: Handoff | null, isOn: boolean, bucket: number): HandoffOut {
  return {
    enabled: isOn,
    handoff: h && {
      status: h.status,
      videoMode: h.video_mode,
      attempts: Number(h.attempts),
      todoUrl: h.todo_id ? `https://3.basecamp.com/3945211/buckets/${bucket}/todos/${h.todo_id}` : null,
      lastError: h.last_error,
      sentAt: iso(h.sent_at),
      updatedAt: iso(h.updated_at) as string,
    },
  };
}

export async function handleGetHandoff(req: Request, res: Response) {
  const sid = SessionId.safeParse(req.params.id);
  if (!sid.success) return res.status(404).json({ error: 'Not found' });
  try {
    const out = toOut(await getHandoff(sid.data), enabled(), liveTarget().bucket);
    const check = HandoffOutSchema.safeParse(out);
    if (!check.success) {
      console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'weekly_live.handoff.contract', outcome: 'failure', error_class: 'ContractViolation' }));
      if (process.env.NODE_ENV !== 'production') return res.status(500).json({ error: 'Something went wrong' });
    }
    return res.json(out);
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'weekly_live.handoff.status', outcome: 'failure', error_class: e instanceof Error ? e.constructor.name : 'Unknown' }));
    return res.status(500).json({ error: 'Something went wrong' });
  }
}
