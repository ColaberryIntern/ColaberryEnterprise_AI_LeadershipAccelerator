import { Router } from 'express';
import { requireFullAdmin } from '../middlewares/authMiddleware';
import { handleApproveBrief, handleGetBrief, handleStartBrief } from '../controllers/weeklyLiveBriefController';
import { handleDeckStatus, handleStartDeck } from '../controllers/weeklyLiveDeckController';
import { handleGetWorkspace, handleProofReady } from '../controllers/weeklyLiveWorkspaceController';
import { handleAnswerEscalation, handleAnswerQuestion, handleListMoments, handleLiveStatus, handleMarkMoment } from '../controllers/weeklyLiveLiveController';
import { kitTokenOrFullAdmin } from '../middlewares/kitTokenGuards';
import { handleChoose, handleGetPlan, handlePlanSetup, handleRegenerate, handleStartPlan } from '../controllers/weeklyLivePlanController';
import { handleBuzzCheck, handleStoryProof } from '../controllers/weeklyLiveBuzzController';
import { handleCopyCheck } from '../controllers/weeklyLiveCopyController';
import { handleGetHandoff } from '../controllers/weeklyLiveHandoffController';
import { handleAddWatch, handleListWatches, handleRemoveWatch } from '../controllers/weeklyLiveBuzzWatchController';
import { handleBuildContentPlan, handleGetContentPlan, handleRecordPosted } from '../controllers/weeklyLiveContentController';
import { handleChannelResults } from '../controllers/weeklyLiveChannelController';

/** Weekly Live plans (WL3.4) their decks (WL4.2) Jackie's briefs (WL4.4) the class workspace (WL4.3) and its Live tab (WL5). Mounted above adminRoutes, so the section gate never runs: requireFullAdmin is the guard. */
const router = Router();

router.get('/api/admin/live/plan-setup', requireFullAdmin, handlePlanSetup);
router.post('/api/admin/live/plans', requireFullAdmin, handleStartPlan);
router.get('/api/admin/live/plans/:id', requireFullAdmin, handleGetPlan);
router.post('/api/admin/live/plans/:id/regenerate', requireFullAdmin, handleRegenerate);
router.post('/api/admin/live/plans/:id/choose', requireFullAdmin, handleChoose);
router.post('/api/admin/live/buzz-check', requireFullAdmin, handleBuzzCheck);
router.post('/api/admin/live/story-proof', requireFullAdmin, handleStoryProof);
router.post('/api/admin/live/copy-check', requireFullAdmin, handleCopyCheck);
router.get('/api/admin/live/plans/:id/deck', requireFullAdmin, handleDeckStatus);
router.post('/api/admin/live/plans/:id/deck', requireFullAdmin, handleStartDeck);
router.get('/api/admin/live/plans/:id/brief', requireFullAdmin, handleGetBrief);
router.post('/api/admin/live/plans/:id/brief', requireFullAdmin, handleStartBrief);
router.post('/api/admin/live/plans/:id/brief/approve', requireFullAdmin, handleApproveBrief);
router.get('/api/admin/live/sessions/:id/workspace', requireFullAdmin, handleGetWorkspace);
router.post('/api/admin/live/sessions/:id/proof-ready', requireFullAdmin, handleProofReady);
router.get('/api/admin/live/sessions/:id/status', requireFullAdmin, handleLiveStatus);
router.get('/api/admin/live/sessions/:id/moments', requireFullAdmin, handleListMoments);
router.post('/api/admin/live/sessions/:id/moments', requireFullAdmin, handleMarkMoment);
router.post('/api/admin/live/sessions/:id/questions/:qid/answer', requireFullAdmin, handleAnswerQuestion);
router.post('/api/admin/live/sessions/:id/escalations/:eid/answer', requireFullAdmin, handleAnswerEscalation);
router.get('/api/admin/live/sessions/:id/handoff', requireFullAdmin, handleGetHandoff);
// The presenter window's M key: the deck's kit token travels as ?t= (kitTokenGuards.ts).
router.post('/api/portal/sessions/:id/moments', kitTokenOrFullAdmin, handleMarkMoment);
// WL9.2: buzz watches, re-checked nightly until each Short posts.
router.get('/api/admin/live/buzz-watches', requireFullAdmin, handleListWatches);
router.post('/api/admin/live/buzz-watches', requireFullAdmin, handleAddWatch);
router.delete('/api/admin/live/buzz-watches/:id', requireFullAdmin, handleRemoveWatch);

// What our own Shorts actually did. Read-only against YouTube; nothing is stored.
router.get('/api/admin/live/channel-results', requireFullAdmin, handleChannelResults);

// WL6.1: the week's four Shorts for Piyush and Sohail, kept in weekly_live_content_pieces.
router.get('/api/admin/live/sessions/:id/content-plan', requireFullAdmin, handleGetContentPlan);
router.post('/api/admin/live/sessions/:id/content-plan', requireFullAdmin, handleBuildContentPlan);
// Which video a planned Short went out as. Nothing else can supply it: the channel read refuses to
// guess a Short's format from its title (WL6.3).
router.post('/api/admin/live/sessions/:id/content-plan/:slot/posted', requireFullAdmin, handleRecordPosted);

export default router;
