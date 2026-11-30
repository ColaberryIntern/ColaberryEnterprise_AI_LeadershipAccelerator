import type { Request, Response } from 'express';
import { z } from 'zod';
import { MOMENT_KINDS } from '../db/ensureWeeklyLiveSchema';
import { GuestError } from '../services/sessionGuestService';
import { getLiveStatus, LiveStatusError, type LiveStatus } from '../services/weeklyLive/liveStatus/liveStatus';
import { answerChatEscalation, answerPrivateQuestion, QuestionError } from '../services/weeklyLive/liveStatus/liveQuestions';
import { listMoments, markMoment, MomentError, type Moment } from '../services/weeklyLive/moments/moments';

/**
 * The Live tab API (WL5.1 to WL5.3). Admin routes are full administrators only (in the router); the
 * presenter's moment route takes the deck's kit token for this session, or a full administrator.
 * Ids and bodies validated with zod; responses checked against their declared shape.
 */
const Id = z.string().uuid();
const str = z.string(); const strOrNull = z.string().nullable();
const MomentSchema = z.object({ id: Id, kind: z.enum(MOMENT_KINDS), at: str, slideIndex: z.number().int().nullable(), slideTitle: strOrNull, note: strOrNull, by: strOrNull }).strict();
const StatusSchema = z.object({
  session: z.object({ id: Id, title: str, date: str, start: str, end: str, status: str, meetingLink: strOrNull, zoomMeetingId: strOrNull }).strict(),
  state: z.enum(['not_started', 'live', 'paused']),
  checkedIn: z.number().int(), waiting: z.number().int(),
  slide: z.object({ index: z.number().int(), number: z.number().int(), title: str, phase: strOrNull, follow: strOrNull, nextTitle: strOrNull, updatedAt: str }).strict().nullable(),
  slides: z.number().int(),
  pulse: z.object({ here: z.number(), building: z.number(), stuck: z.number(), finished: z.number() }).strict(),
  escalations: z.array(z.object({ id: Id, question: str, options: z.array(str), askedBy: strOrNull, askedAt: str }).strict()),
  questions: z.array(z.object({ id: Id, content: str, askedBy: str, askedAt: str }).strict()),
  moments: z.array(MomentSchema),
  recording: z.object({ state: z.literal('unknown'), reason: str }).strict(),
  serverTime: str,
}).strict();
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const inStep: [Same<z.infer<typeof StatusSchema>, LiveStatus>, Same<z.infer<typeof MomentSchema>, Moment>] = [true, true];
void inStep;

const AnswerSchema = z.object({ posted: z.boolean() }).strict();
const MomentBody =z.object({ kind: z.enum(MOMENT_KINDS), note: z.string().max(500).optional(), slideIndex: z.number().int().min(0).max(500).optional() }).strict();
const QuestionBody = z.object({ text: z.string().max(500).optional(), outLoud: z.boolean().optional() }).strict()
  .refine((b) => Boolean(b.text?.trim()) || b.outLoud === true, { message: 'Type an answer, or mark it answered out loud' });
const EscalationBody = z.object({ choice: z.union([z.number().int().min(0).max(2), z.literal('skip')]).optional(), text: z.string().max(500).optional() }).strict()
  .refine((b) => b.choice !== undefined || Boolean(b.text?.trim()), { message: 'Choose an answer, type one, or skip' });

function checked<T>(schema: z.ZodType<T>, value: T, what: string): T {
  const p = schema.safeParse(value);
  if (!p.success) {
    const where = p.error.issues[0].path.join('.');
    if (process.env.NODE_ENV !== 'production') throw Object.assign(new Error(`${what} response does not match its type at ${where}`), { name: 'ContractViolation' });
    console.error(JSON.stringify({ level: 'error', service: 'backend', event: `weekly_live.${what}_response`, outcome: 'failure', error_class: 'ContractViolation', context: { path: where } }));
  }
  return value;
}
function fail(res: Response, e: unknown, event: string) {
  if (e instanceof LiveStatusError || e instanceof MomentError || e instanceof QuestionError) return res.status(e.status).json({ error: e.message, code: e.code });
  if (e instanceof GuestError) return res.status(e.status).json({ error: e.message });
  console.error(JSON.stringify({ level: 'error', service: 'backend', event: `weekly_live.${event}`, outcome: 'failure', error_class: e instanceof Error ? e.name : 'Unknown' }));
  return res.status(500).json({ error: 'Something went wrong' });
}
const bad = (res: Response, issues: z.ZodIssue[]) => res.status(400).json({ error: 'Invalid request', issues: issues.map((i) => `${i.path.join('.')}: ${i.message}`) });

export async function handleLiveStatus(req: Request, res: Response) {
  const id = Id.safeParse(req.params.id);
  if (!id.success) return res.status(404).json({ error: 'Not found' });
  try { return res.json(checked(StatusSchema, await getLiveStatus(id.data), 'live_status')); } catch (e) { return fail(res, e, 'live_status'); }
}

export async function handleListMoments(req: Request, res: Response) {
  const id = Id.safeParse(req.params.id);
  if (!id.success) return res.status(404).json({ error: 'Not found' });
  try { return res.json({ moments: (await listMoments(id.data)).map((m) => checked(MomentSchema, m, 'moment')) }); } catch (e) { return fail(res, e, 'moments'); }
}

/** Admin (Live tab) and presenter window (M) share this; the presenter is recorded as "presenter window". */
export async function handleMarkMoment(req: Request, res: Response) {
  const id = Id.safeParse(req.params.id);
  if (!id.success) return res.status(404).json({ error: 'Not found' });
  const body = MomentBody.safeParse(req.body ?? {});
  if (!body.success) return bad(res, body.error.issues);
  try {
    const out = await markMoment(id.data, { ...body.data, by: req.admin?.email ?? 'presenter window' });
    return res.status(out.deduped ? 200 : 201).json({ moment: checked(MomentSchema, out.moment, 'moment'), deduped: out.deduped });
  } catch (e) { return fail(res, e, 'moment'); }
}

export async function handleAnswerQuestion(req: Request, res: Response) {
  const id = Id.safeParse(req.params.id); const qid = Id.safeParse(req.params.qid);
  if (!id.success || !qid.success) return res.status(404).json({ error: 'Not found' });
  const body = QuestionBody.safeParse(req.body ?? {});
  if (!body.success) return bad(res, body.error.issues);
  try { return res.json(checked(AnswerSchema, await answerPrivateQuestion(id.data, qid.data, { ...body.data, by: req.admin?.email ?? 'an administrator' }), 'question_answer')); } catch (e) { return fail(res, e, 'question_answer'); }
}

export async function handleAnswerEscalation(req: Request, res: Response) {
  const id = Id.safeParse(req.params.id); const eid = Id.safeParse(req.params.eid);
  if (!id.success || !eid.success) return res.status(404).json({ error: 'Not found' });
  const body = EscalationBody.safeParse(req.body ?? {});
  if (!body.success) return bad(res, body.error.issues);
  try { return res.json(checked(AnswerSchema, await answerChatEscalation(id.data, eid.data, body.data), 'escalation_answer')); } catch (e) { return fail(res, e, 'escalation_answer'); }
}
