import { Router } from 'express';
import { z } from 'zod';
import { needsFor } from '../../services/board/boardGovWork';
import { requesterNames } from '../../services/board/boardPeople';
import { trackAgentRequest } from '../../services/board/boardTrack';
import { requireOwnRequestOrApprover } from './boardBuilderRoutes';
import { requireGovProject } from './boardGovRoutes';
import { sendValidated } from '../campusRoutes';
import { fail } from './boardRouteKit';
import { AgentTrackOut, GovTrackOut } from './boardSchemas';
import { libraryTrackHandlers } from './boardLibraryDecisionRoutes';

/**
 * View request (TB1.5, CC-20261130-u0st): where one request is, whose turn it is, and its full timeline, for the live
 * tracker the board opens and for the "Continue in Claude Code" hand-off.
 *
 *   GET /api/board/track/agent/:id                  a change or tool request: decisions, messages, build events,
 *                                                   where it stands (the platform's sentence), turn
 *   GET /api/board/track/gov/:projectId/:key        a gov need: still open (and who answers it) or answered
 *
 * Gates: the requester of that row or an approver (the same check as messages); for gov, a member through the real
 * access middleware or an approver. A need the viewer may not see (pricing, approvals for an intern) is never described:
 * it reads like any key that is not open, so the tracker reveals nothing the needs list hides.
 */
const router = Router();
const Key = z.string().min(1).max(200);

router.get('/api/board/track/agent/:id', requireOwnRequestOrApprover, async (req, res) => {
  try {
    const { default: AgentDomainChangeRequest } = await import('../../models/AgentDomainChangeRequest');
    const row = await AgentDomainChangeRequest.findByPk(String(req.params.id));
    if (!row) { res.status(404).json({ error: 'No such request of yours.', error_class: 'ChangeRequestNotFoundError' }); return; }
    const r = row.get({ plain: true }) as unknown as { id: string; kind: string; title: string; domain_key: string; status: string;
      requested_at: Date | string | null; declined_reason: string | null; requested_by_identity: string };
    const requestedAt = r.requested_at ? new Date(r.requested_at).toISOString() : null;
    const track = await trackAgentRequest({ ...r, id: String(r.id), requested_at: requestedAt }, { withMessages: true });
    const requestedBy = (await requesterNames([r.requested_by_identity]))(r.requested_by_identity);
    sendValidated(res, AgentTrackOut, { ...track, requestedBy }, 'board_track_agent');
  } catch (err) { fail(res, err, 'board_track_agent_failed'); }
});

// LB2.5 (C18): one Library share, for the Library approver only; everyone else (Kes included) gets the Library's 404.
router.get('/api/board/track/library/:versionId', ...libraryTrackHandlers);

router.get('/api/board/track/gov/:projectId/:key', requireGovProject, async (req, res) => {
  const key = Key.safeParse(req.params.key);
  if (!key.success) { res.status(404).json({ error: 'Not found' }); return; }
  try {
    const who = req.board!;
    const { needs } = await needsFor(who, String(req.params.projectId));
    const need = needs.find((n) => n.key === key.data);
    if (need) {
      const { isPricingNeed } = await import('../../services/factory/proposal/aggregateNeeds');
      const forApprover = need.kind === 'approval' || isPricingNeed(need);
      sendValidated(res, GovTrackOut, { kind: 'gov_need', key: key.data, status: 'open', title: need.ask, why: need.why, blocking: need.blocking,
        turn: forApprover ? 'approver' : 'requester', whereItStands: forApprover ? 'Waiting on Ali or Kes.' : 'Waiting on the project team to answer it.' }, 'board_track_gov');
      return;
    }
    // Not in this viewer's open list: answered, never existed, or hidden from them. All three read the same.
    sendValidated(res, GovTrackOut, { kind: 'gov_need', key: key.data, status: 'answered', turn: 'nobody', whereItStands: 'No longer open: it has been answered.' }, 'board_track_gov');
  } catch (err) { fail(res, err, 'board_track_gov_failed'); }
});

export default router;
