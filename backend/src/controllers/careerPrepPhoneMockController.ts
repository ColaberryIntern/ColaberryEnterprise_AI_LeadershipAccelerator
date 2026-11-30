/**
 * Career Prep phone mock interview (beta) for the signed-in pilot student (requireParticipant +
 * requireCareerPrep run first). POST asks for a call to the number the student confirms; GET lists the
 * student's own recent mocks with their transcript and coaching. The number is never returned.
 */
import type { Request, Response } from 'express';
import { z } from 'zod';
import { listForStudent } from '../services/voice/phoneMock/phoneMockStore';
import { mockAvailable, requestPhoneMock } from '../services/voice/phoneMock/phoneMockService';

const PostBody = z.object({ phone: z.string().min(7).max(30), interviewId: z.string().uuid().optional(), confirm: z.literal(true) }).strict();

const fail = (res: Response, e: unknown, event: string) => {
  console.error(JSON.stringify({ level: 'error', service: 'voice-studio', event, outcome: 'failure', error_class: (e as { name?: string })?.name || 'Error' }));
  res.status(500).json({ error: 'Temporary failure' });
};

export async function postPhoneMock(req: Request, res: Response): Promise<void> {
  if (req.participant?.read_only) { res.status(403).json({ error: 'ReadOnly' }); return; }
  const parsed = PostBody.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ error: 'ValidationError', reason: 'phone and confirm: true are required' }); return; }
  try {
    const r = await requestPhoneMock(req.participant!.sub, { phone: parsed.data.phone, interviewId: parsed.data.interviewId });
    res.status(r.status).json(r.body);
  } catch (e) { fail(res, e, 'voice_phone_mock_request_failed'); }
}

export async function getPhoneMocks(req: Request, res: Response): Promise<void> {
  try {
    const available = mockAvailable();
    const rows = available ? await listForStudent(req.participant!.sub) : [];
    res.json({ available, mocks: rows.map((r) => ({ id: r.id, status: r.status, createdAt: r.created_at, questions: r.questions, transcript: r.transcript, coaching: r.coaching })) });
  } catch (e) { fail(res, e, 'voice_phone_mock_list_failed'); }
}
