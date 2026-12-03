import { Router } from 'express';
import { z } from 'zod';
import { loadStaffOnboarding } from '../../services/board/boardStaffOnboarding';
import { sendValidated } from '../campusRoutes';
import { fail, requireApprover } from './boardRouteKit';

/**
 * GET /api/board/onboarding (CC-20261201-4x3a, Ali 2026-12-03): the "Team onboarding" card on an approver's SYNAPSE.
 * Every @colaberry.com staff member (Enterprise staff with a management role) and where they are: not signed in, signed in,
 * or live this week (services/board/boardStaffOnboarding). Approvers only: it carries staff emails and last-seen times.
 * Read-only. The board drafts the nudges; Ali sends them himself.
 *   200 { people[], counts }   401 not signed in   403 not an approver   500 logged
 */
const router = Router();
const Stage = z.enum(['not_signed_in', 'signed_in', 'live_this_week']);
const OnboardingOut = z.object({
  people: z.array(z.object({ name: z.string(), email: z.string(), role: z.string(), stage: Stage, lastSeenAt: z.string().nullable() }).strict()),
  counts: z.object({ not_signed_in: z.number().int(), signed_in: z.number().int(), live_this_week: z.number().int() }).strict(),
}).strict();

router.get('/api/board/onboarding', requireApprover, async (req, res) => {
  try { sendValidated(res, OnboardingOut, await loadStaffOnboarding(req.board!.email), 'board_onboarding'); }
  catch (err) { fail(res, err, 'board_onboarding_failed'); }
});

export default router;
