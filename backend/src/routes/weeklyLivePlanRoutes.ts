import { Router } from 'express';
import { requireFullAdmin } from '../middlewares/authMiddleware';
import { handleApproveBrief, handleGetBrief, handleStartBrief } from '../controllers/weeklyLiveBriefController';
import { handleDeckStatus, handleStartDeck } from '../controllers/weeklyLiveDeckController';
import { handleGetWorkspace, handleProofReady } from '../controllers/weeklyLiveWorkspaceController';
import { handleChoose, handleGetPlan, handlePlanSetup, handleRegenerate, handleStartPlan } from '../controllers/weeklyLivePlanController';

/** Weekly Live plans (WL3.4) their decks (WL4.2) Jackie's briefs (WL4.4) and the class workspace (WL4.3). Mounted above adminRoutes, so the section gate never runs: requireFullAdmin is the guard. */
const router = Router();

router.get('/api/admin/live/plan-setup', requireFullAdmin, handlePlanSetup);
router.post('/api/admin/live/plans', requireFullAdmin, handleStartPlan);
router.get('/api/admin/live/plans/:id', requireFullAdmin, handleGetPlan);
router.post('/api/admin/live/plans/:id/regenerate', requireFullAdmin, handleRegenerate);
router.post('/api/admin/live/plans/:id/choose', requireFullAdmin, handleChoose);
router.get('/api/admin/live/plans/:id/deck', requireFullAdmin, handleDeckStatus);
router.post('/api/admin/live/plans/:id/deck', requireFullAdmin, handleStartDeck);
router.get('/api/admin/live/plans/:id/brief', requireFullAdmin, handleGetBrief);
router.post('/api/admin/live/plans/:id/brief', requireFullAdmin, handleStartBrief);
router.post('/api/admin/live/plans/:id/brief/approve', requireFullAdmin, handleApproveBrief);
router.get('/api/admin/live/sessions/:id/workspace', requireFullAdmin, handleGetWorkspace);
router.post('/api/admin/live/sessions/:id/proof-ready', requireFullAdmin, handleProofReady);

export default router;
