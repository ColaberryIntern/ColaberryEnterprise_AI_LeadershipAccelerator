import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin, requireSection } from '../../middlewares/authMiddleware';
import { requireConnectOperator } from '../../services/synapseConnect/connectAccess';
import { correlationIdOf, logConnect, withCorrelationId } from '../../services/synapseConnect/connectLog';
import { sequelizePrepareStore, type PrepareStore } from '../../services/synapseConnect/prepareStore';
import { MAX_PREPARE_ATTEMPTS } from '../../services/synapseConnect/connectPrepareWorker';
import { sendValidated } from '../campusRoutes';

/**
 * SC6.2a: queue Prepare for one contact, and read where it is.
 *
 * POST /api/admin/connect/contacts/:id/prepare: a confirmed, ready or failed contact becomes preparing (a fresh attempt
 * count) and the call returns at once (202); the SynapseConnectPrepare cron does the work within a minute. From
 * prepare_failed this is the Retry. A second tap while it is preparing changes nothing (200, already preparing), so
 * Prepare twice runs once. A contact that is not confirmed yet, or already sent, answers 409.
 * GET .../prepare: status, attempts used, the error class of the last failure (shown beside Retry), and whether a run
 * holds the claim right now. The review payload itself (research, fit, card, draft) is SC6.3's.
 *
 * Same guards as the rest of /api/admin/connect: admin, the synapse_connect section, and the operator allowlist.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idParam = z.object({ id: z.string().regex(UUID) }).strict();
const PrepareView = z.object({
  status: z.string(), attempts: z.number().int(), max_attempts: z.number().int(), error_class: z.string().nullable(), running: z.boolean(),
}).strict();
const PrepareResponse = z.object({ prepare: PrepareView, outcome: z.enum(['started', 'already']).optional() }).strict();
const BASE = '/api/admin/connect/contacts';

function fail(res: Response, event: string, err: unknown): void {
  logConnect({ level: 'error', event, correlationId: correlationIdOf(res), outcome: 'failure', errorClass: (err as Error)?.name || 'UnknownError',
    context: { message: (err as Error)?.message?.slice(0, 200) } });
  res.status(500).json({ error: 'Something went wrong. Try again.' });
}

export function createConnectPrepareRouter(store: PrepareStore = sequelizePrepareStore): Router {
  const router = Router();
  const guard = [withCorrelationId, requireAdmin, requireSection('synapse_connect'), requireConnectOperator];

  const viewOf = async (id: string) => {
    const s = await store.state(id);
    return s ? { status: s.status, attempts: s.attempts, max_attempts: MAX_PREPARE_ATTEMPTS, error_class: s.error_class, running: s.claimed } : null;
  };

  router.post(`${BASE}/:id/prepare`, ...guard, async (req: Request, res: Response) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) { res.status(404).json({ error: 'No such contact.', error_class: 'NotFound' }); return; }
    try {
      const outcome = await store.request(p.data.id);
      if (outcome === 'not_found') { res.status(404).json({ error: 'No such contact.', error_class: 'NotFound' }); return; }
      if (outcome === 'not_ready') { res.status(409).json({ error: 'Confirm this contact before preparing.', error_class: 'NotReady' }); return; }
      const prepare = await viewOf(p.data.id);
      if (!prepare) { res.status(404).json({ error: 'No such contact.', error_class: 'NotFound' }); return; }
      logConnect({ level: 'info', event: 'synapse_connect_prepare_requested', correlationId: correlationIdOf(res), outcome: 'success', context: { contact_id: p.data.id, outcome } });
      res.status(outcome === 'started' ? 202 : 200);
      sendValidated(res, PrepareResponse, { prepare, outcome }, 'synapse_connect_prepare_request');
    } catch (err) {
      fail(res, 'synapse_connect_prepare_request_failed', err);
    }
  });

  router.get(`${BASE}/:id/prepare`, ...guard, async (req: Request, res: Response) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) { res.status(404).json({ error: 'No such contact.', error_class: 'NotFound' }); return; }
    try {
      const prepare = await viewOf(p.data.id);
      if (!prepare) { res.status(404).json({ error: 'No such contact.', error_class: 'NotFound' }); return; }
      sendValidated(res, PrepareResponse, { prepare }, 'synapse_connect_prepare_state');
    } catch (err) {
      fail(res, 'synapse_connect_prepare_state_failed', err);
    }
  });

  return router;
}
