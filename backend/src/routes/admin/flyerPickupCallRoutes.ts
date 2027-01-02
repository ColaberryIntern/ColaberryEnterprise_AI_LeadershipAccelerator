import type { Request, Response, Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireFullAdmin, requireSection } from '../../middlewares/authMiddleware';
import { PickupCallBody, PickupCallStartResponse, PickupCallViewResponse } from '../../schemas/flyerJobSchemas';
import type { FlyerDeps } from '../../services/flyerJobs/flyerJobService';
import { pickupCallView, productionPickupCallDeps, startPickupTestCall, type PickupCallDeps } from '../../services/flyerJobs/flyerPickupCall';
import { requireConnectOperator } from '../../services/synapseConnect/connectAccess';
import { correlationIdOf, logConnect, withCorrelationId } from '../../services/synapseConnect/connectLog';
import { sendValidated } from '../campusRoutes';

/**
 * Flyer jobs, the pickup check by phone (FJ3). Test calls only: see services/flyerJobs/flyerPickupCall.ts.
 *
 *   GET  <base>/:id/pickup-call       { live_calls: false, blocked, script, last_call }
 *   POST <base>/:id/pickup-call/test  { confirm: true, last_call_id } -> 202; 409 with a plain reason when refused.
 *                                     No phone number is accepted: an unknown key is a 400.
 *
 * Starting a call also needs a full admin, the same rule as the Voice Studio's own test button.
 */
export interface PickupCallRouteDeps { pickupCall?: PickupCallDeps }
interface Helpers {
  fail: (res: Response, event: string, err: unknown, message: string) => void;
  noStore: (res: Response) => void;
}
const idParam = z.object({ id: z.string().uuid() }).strict();

export function addFlyerPickupCallRoutes(router: Router, base: string, d: FlyerDeps & PickupCallRouteDeps, h: Helpers): void {
  const guard = [withCorrelationId, requireAdmin, requireSection('synapse_connect'), requireConnectOperator];
  const calls = d.pickupCall ?? productionPickupCallDeps;

  router.get(`${base}/:id/pickup-call`, ...guard, async (req: Request, res: Response) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) { res.status(400).json({ error: 'Invalid job id.' }); return; }
    try {
      const job = await d.store.getJob(p.data.id);
      if (!job) { res.status(404).json({ error: 'That job does not exist.' }); return; }
      h.noStore(res);
      sendValidated(res, PickupCallViewResponse, await pickupCallView(job, calls), 'flyer_pickup_call_view');
    } catch (err) { h.fail(res, 'flyer_pickup_call_view_failed', err, 'The call status could not load. Try again.'); }
  });

  router.post(`${base}/:id/pickup-call/test`, ...guard, requireFullAdmin, async (req: Request, res: Response) => {
    const p = idParam.safeParse(req.params);
    const body = PickupCallBody.safeParse(req.body);
    if (!p.success || !body.success) { res.status(400).json({ error: 'The test call takes no details: it uses the saved job and the server\'s test number.' }); return; }
    try {
      const job = await d.store.getJob(p.data.id);
      if (!job) { res.status(404).json({ error: 'That job does not exist.' }); return; }
      const out = await startPickupTestCall(job, body.data.last_call_id, req.admin?.sub ?? 'admin', calls);
      logConnect({ level: out.ok ? 'info' : 'warn', event: 'flyer_pickup_test_call', correlationId: correlationIdOf(res), outcome: out.ok ? 'success' : 'failure',
        ...(out.ok ? {} : { errorClass: 'TestCallRefused' }), context: { job_id: job.id, ...(out.ok ? { call_id: out.call_id, call_outcome: out.outcome } : { status: out.status }) } });
      if (!out.ok) { res.status(out.status).json({ error: out.error }); return; }
      h.noStore(res);
      res.status(202);
      sendValidated(res, PickupCallStartResponse, { call_id: out.call_id }, 'flyer_pickup_test_call');
    } catch (err) { h.fail(res, 'flyer_pickup_test_call_failed', err, 'The test call may not have started. Check its status below before trying again.'); }
  });
}
