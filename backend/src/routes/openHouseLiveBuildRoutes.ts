/**
 * Open House live build routes.
 *
 * Public (the audience, no login): read the room's state and vote. Votes are keyed by a random voter id
 * the browser keeps, idempotent per (session, question, voter).
 * Admin (the presenter, admin login): move between questions, approve the winning answers, start the
 * build, reset a rehearsal.
 *
 * All input is validated with Zod; malformed input gets 400 before reaching the services.
 */
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { requireAdmin } from '../middlewares/authMiddleware';
import { QUESTION_COUNT, offerEndsAt, questionsFor, winnerOf } from '../services/openHouseLiveBuild/liveBuildQuestions';
import { getState, getTallies, recordVote, resetSession, saveState } from '../services/openHouseLiveBuild/liveBuildStore';
import { liveBuildStatus, startLiveBuild } from '../services/openHouseLiveBuild/liveBuildRunner';

const router = Router();

const sessionParam = z.object({ sessionId: z.string().uuid() });
const voteBody = z.object({
  voter_id: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/),
  question: z.number().int().min(0).max(QUESTION_COUNT - 1),
  option: z.number().int().min(0).max(3),
});
const controlBody = z.object({
  action: z.enum(['start', 'goto', 'review', 'approve', 'build', 'reset']),
  question: z.number().int().min(0).max(QUESTION_COUNT - 1).optional(),
  /** Presenter overrides for approve: option index per question; missing entries use the room's winner. */
  chosen: z.array(z.number().int().min(0).max(3)).max(QUESTION_COUNT).optional(),
});

function fail(res: Response, err: unknown, event: string): void {
  const error_class = err instanceof Error ? err.constructor.name : 'Unknown';
  console.error(JSON.stringify({ level: 'error', service: 'backend', event, outcome: 'failure', error_class, context: { message: (err as Error)?.message } }));
  res.status(500).json({ error: 'live build is unavailable right now', error_class });
}

async function snapshot(sessionId: string, offerDate: string) {
  const [state, tallies, build] = await Promise.all([getState(sessionId), getTallies(sessionId), liveBuildStatus(sessionId)]);
  return {
    phase: state.phase,
    current_q: state.current_q,
    question_set: state.question_set,
    questions: questionsFor(state.question_set).map((q) => ({ key: q.key, short: q.short, question: q.question, options: q.options })),
    tallies,
    winners: tallies.map(winnerOf),
    chosen: state.chosen,
    build,
    offer_ends_at: offerEndsAt(offerDate),
  };
}

/** Today's Central date, used for the midnight-offer countdown. */
function centralToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
}

router.get('/api/public/live-build/:sessionId', async (req: Request, res: Response) => {
  const p = sessionParam.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'bad session id' }); return; }
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await snapshot(p.data.sessionId, centralToday()));
  } catch (err) { fail(res, err, 'open_house_live_build_read_failed'); }
});

/** QR for the audience's voting link, as SVG. The link is built here, never taken from the caller. */
router.get('/api/public/live-build/:sessionId/qr.svg', async (req: Request, res: Response) => {
  const p = sessionParam.safeParse(req.params);
  if (!p.success) { res.status(400).send('bad session id'); return; }
  try {
    const url = `https://enterprise.colaberry.ai/open-house/live/${p.data.sessionId}`;
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    res.set('Content-Type', 'image/svg+xml').set('Cache-Control', 'public, max-age=3600').send(svg);
  } catch (err) { fail(res, err, 'open_house_live_build_qr_failed'); }
});

router.post('/api/public/live-build/:sessionId/vote', async (req: Request, res: Response) => {
  const p = sessionParam.safeParse(req.params);
  const b = voteBody.safeParse(req.body);
  if (!p.success || !b.success) { res.status(400).json({ error: 'bad vote' }); return; }
  try {
    const state = await getState(p.data.sessionId);
    if (state.phase !== 'voting' || state.current_q !== b.data.question) { res.status(409).json({ error: 'voting is closed for that question' }); return; }
    await recordVote(p.data.sessionId, b.data.question, b.data.voter_id, b.data.option);
    res.json({ ok: true });
  } catch (err) { fail(res, err, 'open_house_live_build_vote_failed'); }
});

router.post('/api/admin/live-build/:sessionId/control', requireAdmin, async (req: Request, res: Response) => {
  const p = sessionParam.safeParse(req.params);
  const b = controlBody.safeParse(req.body);
  if (!p.success || !b.success) { res.status(400).json({ error: 'bad control' }); return; }
  const id = p.data.sessionId;
  try {
    const { action } = b.data;
    if (action === 'reset') {
      await resetSession(id);
    } else if (action === 'start') {
      await saveState(id, { phase: 'voting', current_q: 0 });
    } else if (action === 'goto') {
      await saveState(id, { phase: 'voting', current_q: b.data.question ?? 0 });
    } else if (action === 'review') {
      await saveState(id, { phase: 'review' });
    } else if (action === 'approve') {
      const winners = (await getTallies(id)).map(winnerOf);
      const chosen = winners.map((w, i) => (b.data.chosen && Number.isInteger(b.data.chosen[i]) ? b.data.chosen[i] : w));
      await saveState(id, { phase: 'review', chosen });
    } else if (action === 'build') {
      const r = await startLiveBuild(id);
      if (!r.ok) { res.status(r.reason === 'not_approved' ? 409 : 503).json(r); return; }
    }
    res.json(await snapshot(id, centralToday()));
  } catch (err) { fail(res, err, 'open_house_live_build_control_failed'); }
});

export default router;
