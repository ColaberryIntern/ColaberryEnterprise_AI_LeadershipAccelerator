// Spark Hour API (Ali + Addie's weekly Sparks). Public routes, but every call needs the private link
// key, and everything past /unlock needs a session from the person's 4-digit code. Nothing a person
// answered is ever returned. See services/spark/sparkService.ts.
import { Router, Request, Response, NextFunction } from 'express';
import * as S from '../services/spark/sparkService';
import { z } from 'zod';
import * as D from '../services/spark/datePicksService';
import * as E from '../services/spark/datePicksEmail';

const router = Router();
type Authed = Request & { sparkPerson?: S.Person };

const fail = (res: Response, e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  console.warn('[Spark] request failed:', msg);
  const SAY: Record<string, string> = {
    'bad image': 'That image could not be read. Try a smaller picture.',
    'no tries left': 'No tries left today. Come back tomorrow for a new game.',
    'finish your tries first': 'Finish your tries (or lock your score) first.',
    'rank every group': 'Rank all 5 groups first.',
    'no game today': 'No game today. Games run on weekdays.',
  };
  res.status(msg === 'not found' ? 404 : 400).json({ error: SAY[msg] || 'Something went wrong. Try again.' });
};

async function needKey(req: Request, res: Response, next: NextFunction) {
  try {
    if (!(await S.keyOk(req.get('x-spark-key')))) return res.status(404).json({ error: 'Not found' });
    next();
  } catch (e) { fail(res, e); }
}
async function needSession(req: Authed, res: Response, next: NextFunction) {
  try {
    const p = await S.sessionPerson(req.get('x-spark-session'));
    if (!p) return res.status(401).json({ error: 'locked' });
    req.sparkPerson = p;
    next();
  } catch (e) { fail(res, e); }
}
const me = (req: Request) => (req as Authed).sparkPerson as S.Person;

router.post('/api/spark/unlock', needKey, async (req, res) => {
  try {
    const { who, pin } = req.body || {};
    if (!S.isPerson(who)) return res.status(400).json({ error: 'Pick your name.' });
    const r = await S.unlock(who, String(pin || ''));
    if (!r.ok) return res.status(401).json({ error: r.error });
    res.json({ session: r.session });
  } catch (e) { fail(res, e); }
});

router.get('/api/spark/today', needKey, needSession, async (req, res) => {
  try { res.json({ ...(await S.today(me(req))), reasons: S.SWITCH_REASONS }); } catch (e) { fail(res, e); }
});

// A Spark's thumbnail (webp). The page fetches it with its key and session, then shows it as a blob.
router.get('/api/spark/thumb/:id', needKey, needSession, async (req, res) => {
  try {
    const img = await S.thumbImage(String(req.params.id));
    if (!img) return res.status(404).json({ error: 'Not found' });
    res.set({ 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=604800' }).send(img);
  } catch (e) { fail(res, e); }
});

router.post('/api/spark/survey', needKey, needSession, async (req, res) => {
  try { res.json({ saved: await S.saveSurvey(me(req), req.body?.answers) }); } catch (e) { fail(res, e); }
});

router.post('/api/spark/daily', needKey, needSession, async (req, res) => {
  try { res.json({ saved: await S.saveDaily(me(req), String(req.body?.day || ''), req.body?.answers) }); } catch (e) { fail(res, e); }
});

router.post('/api/spark/calendar/image', needKey, needSession, async (req, res) => {
  try { res.json(await S.readScreenshot(me(req), String(req.body?.image || ''))); } catch (e) { fail(res, e); }
});

router.post('/api/spark/calendar/done', needKey, needSession, async (req, res) => {
  try { res.json(await S.finishPlanning(me(req), String(req.body?.note || ''))); } catch (e) { fail(res, e); }
});

router.post('/api/spark/calendar/remove', needKey, needSession, async (req, res) => {
  try { await S.removeBusy(me(req), req.body?.date, req.body?.start, req.body?.end); res.json({ ok: true }); } catch (e) { fail(res, e); }
});

router.post('/api/spark/calendar/clear', needKey, needSession, async (req, res) => {
  try { await S.clearCalendar(me(req)); res.json({ ok: true }); } catch (e) { fail(res, e); }
});

router.post('/api/spark/plan-now', needKey, needSession, async (req, res) => {
  try { await S.planNow(me(req)); res.json({ planning: true }); } catch (e) { fail(res, e); }
});

router.post('/api/spark/item/:id/time', needKey, needSession, async (req, res) => {
  try { res.json(await S.changeTime(me(req), String(req.params.id), req.body?.reason)); } catch (e) { fail(res, e); }
});

router.post('/api/spark/item/:id/notfit', needKey, needSession, async (req, res) => {
  try { res.json(await S.notFit(me(req), String(req.params.id), req.body?.reason)); } catch (e) { fail(res, e); }
});

router.post('/api/spark/game/start', needKey, needSession, async (req, res) => {
  try { res.json(await S.startTry(me(req))); } catch (e) { fail(res, e); }
});

router.post('/api/spark/game/score', needKey, needSession, async (req, res) => {
  try { res.json(await S.finishTry(me(req), String(req.body?.tryId || ''), req.body?.score)); } catch (e) { fail(res, e); }
});

router.post('/api/spark/game/lock', needKey, needSession, async (req, res) => {
  try { await S.lockScore(me(req)); res.json({ ok: true }); } catch (e) { fail(res, e); }
});

router.post('/api/spark/wager', needKey, needSession, async (req, res) => {
  try { res.json(await S.saveWager(me(req), req.body?.groups)); } catch (e) { fail(res, e); }
});

// Date Night Picks vote links (services/spark/datePicksService.ts). The link itself is the credential: a
// signed, expiring token naming the week, option, person and vote. GET only shows a confirm button (mail
// scanners fetch every link); the POST from that button records the vote.
const VoteQuery = z.object({ t: z.string().min(10).max(400) });
const voteToken = (req: Request): string | null => { const q = VoteQuery.safeParse(req.query); return q.success ? q.data.t : null; };
const NO_LINK = 'This vote link is not valid or has expired. Use the buttons in the latest Date Night Picks email.';
const sendHtml = (res: Response, status: number, html: string) => res.status(status).set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).send(html);

router.get('/api/spark/date-vote', async (req, res) => {
  try {
    const t = voteToken(req);
    const r = t ? await D.readVote(t) : null;
    if (!t || !r || !r.ok) return sendHtml(res, 400, E.renderErrorPage(NO_LINK));
    sendHtml(res, 200, E.renderConfirmPage(r.option, r.vote, t));
  } catch (e) { console.warn('[Spark] date vote page failed:', (e as Error)?.message); sendHtml(res, 500, E.renderErrorPage('Something went wrong. Try again in a minute.')); }
});

router.post('/api/spark/date-vote', async (req, res) => {
  try {
    const t = voteToken(req);
    const r = t ? await D.castVote(t) : null;
    if (!r || !r.ok) return sendHtml(res, 400, E.renderErrorPage(NO_LINK));
    sendHtml(res, 200, E.renderDonePage(r.option, r.vote));
  } catch (e) { console.warn('[Spark] date vote failed:', (e as Error)?.message); sendHtml(res, 500, E.renderErrorPage('Something went wrong. Try again in a minute.')); }
});

export default router;
