/**
 * SC9.2 the draft intake on the client site: GET/PUT /api/portal/org/intake-draft and POST .../promote.
 * Participant login plus requireOrgManager (the org comes from the session, never from the request); the handlers
 * check the draft belongs to that org. 404 while ENABLE_SYNAPSE_CONNECT is off. See clientIntakeDraftController.ts.
 */
import { Router } from 'express';
import { requireParticipant } from '../middlewares/participantAuth';
import { requireOrgManager } from '../middlewares/orgAuth';
import { makeIntakeDraftHandlers } from '../controllers/clientIntakeDraftController';

export function makeIntakeDraftRouter(opts: Parameters<typeof makeIntakeDraftHandlers>[0] = {}): Router {
  const h = makeIntakeDraftHandlers(opts);
  const router = Router();
  router.get('/api/portal/org/intake-draft', requireParticipant, requireOrgManager, h.get);
  router.put('/api/portal/org/intake-draft', requireParticipant, requireOrgManager, h.put);
  router.post('/api/portal/org/intake-draft/promote', requireParticipant, requireOrgManager, h.promote);
  return router;
}

export default makeIntakeDraftRouter();
