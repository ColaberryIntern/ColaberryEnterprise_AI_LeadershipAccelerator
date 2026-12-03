import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { kitTokenOrFullAdmin } from '../middlewares/kitTokenGuards';
import { handleGuestAnswer, handleSurveyResults } from '../controllers/weeklyLiveSurveyController';

/**
 * Live class survey (WL5.6). The guest answer is PUBLIC on purpose (the guest pass is checked in the
 * service, like guest-vote) and rate limited per IP; a class of 50 behind one office NAT answering and
 * editing stays well under it. The results feed the projected deck: kit token or full admin.
 */
const router = Router();

const answerLimiter = rateLimit({ windowMs: 60_000, max: 300, standardHeaders: true, legacyHeaders: false });

router.post('/api/portal/sessions/:id/guest-answer', answerLimiter, handleGuestAnswer);
router.get('/api/portal/sessions/:id/survey/:key', kitTokenOrFullAdmin, handleSurveyResults);

export default router;
