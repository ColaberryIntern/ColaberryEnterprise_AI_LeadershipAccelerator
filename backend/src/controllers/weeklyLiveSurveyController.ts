import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { answerAsGuest, surveyResults, SurveyError, type SurveyResults } from '../services/weeklyLive/survey/surveyService';

/**
 * Live class survey (WL5.6).
 *  - POST /api/portal/sessions/:id/guest-answer (public, guest pass in X-Guest-Pass): one typed answer of
 *    5 words or less to the survey on screen. Editable: a second answer replaces the first.
 *  - GET  /api/portal/sessions/:id/survey/:key (kit token or full admin): the live word chart, KPIs and
 *    the prompt for the deck. Words and counts only, never who answered.
 */
const SessionParam = z.string().uuid();
const KeyParam = z.string().regex(/^[a-z0-9-]{2,40}$/);
// The word limit is checked by cleanAnswer with its own plain message; this only caps the payload.
const AnswerBody = z.object({ poll_key: KeyParam, text: z.string().max(500) }).strict();

const WordOut = z.object({ text: z.string(), count: z.number().int().min(1), order: z.number().int().min(0) }).strict();
const n = z.number().nullable();
const ResultsOut = z.object({
  key: z.string(), question: z.string(), words: z.array(WordOut).max(12), prompt: z.string(),
  kpis: z.object({ answered: z.number(), checkedIn: z.number(), responseRate: n, perMinute: n, distinct: z.number(), topShare: n, medianSeconds: n, changed: z.number() }).strict(),
}).strict();

function passFrom(req: Request): string | undefined {
  const h = req.headers['x-guest-pass'];
  return typeof h === 'string' && h ? h : undefined;
}

export async function handleGuestAnswer(req: Request, res: Response, next: NextFunction) {
  try {
    if (!SessionParam.safeParse(req.params.id).success) return res.status(404).json({ error: 'Not found' });
    const body = AnswerBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'Type a few words first.' });
    const out = await answerAsGuest(req.params.id as string, passFrom(req), body.data.poll_key, body.data.text);
    res.json({ ok: true, text: out.text });
  } catch (err) {
    if (err instanceof SurveyError) return res.status(err.status).json({ error: err.message });
    next(err);
  }
}

export async function handleSurveyResults(req: Request, res: Response, next: NextFunction) {
  try {
    if (!SessionParam.safeParse(req.params.id).success || !KeyParam.safeParse(req.params.key).success) return res.status(404).json({ error: 'Not found' });
    const out: SurveyResults = await surveyResults(req.params.id as string, req.params.key as string);
    const checked = ResultsOut.safeParse(out);
    if (!checked.success) {
      console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'weekly_live.survey.contract_violation', outcome: 'failure', error_class: 'ContractViolation', context: { issue: checked.error.issues[0]?.path.join('.') } }));
      if (process.env.NODE_ENV !== 'production') return res.status(500).json({ error: 'Survey results failed their contract' });
    }
    res.json(out);
  } catch (err) { next(err); }
}
