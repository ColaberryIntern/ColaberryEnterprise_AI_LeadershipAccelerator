import type { Request, Response, Router } from 'express';
import { z } from 'zod';
import { requireConnectOperator } from '../../services/synapseConnect/connectAccess';
import { requireAdmin, requireSection } from '../../middlewares/authMiddleware';
import { correlationIdOf, logConnect, withCorrelationId } from '../../services/synapseConnect/connectLog';
import { TOWNS } from '../../services/flyerJobs/dallasPlaces';
import { PLACE_TYPES } from '../../services/flyerJobs/flyerDropRules';
import { newJobLink, type FlyerDeps } from '../../services/flyerJobs/flyerJobService';
import type { CardRow } from '../../services/flyerJobs/flyerJobTypes';
import { createOneClickJob, type MintSource } from '../../services/flyerJobs/flyerOneClick';
import { renderFlyerPdf } from '../../services/flyerJobs/flyerPrint';
import { CreateJobResponse, MAX_BOARDS, OneClickBody, OneClickResponse, OptionsResponse, StopsBody } from '../../schemas/flyerJobSchemas';
import { sendValidated } from '../campusRoutes';

/**
 * Flyer jobs, the one-click part of the admin API (FJ2). Added to the FJ1 router before its /:id route, behind the
 * same guard chain.
 *
 *   GET  <base>/options           towns, place types and the board limit for the form
 *   POST <base>/one-click         { request_id, town, mix | stops, budget_cents, pickup_name } -> 201 with the link once;
 *                                 200 { job, existing: true } when this request_id already made its job
 *   POST <base>/:id/new-link      replaces the tasker link (the old one stops working); 409 when paid
 *   PUT  <base>/:id/stops         { stops: [{ name, address }] } (FJ4) replaces the plan in card order; 409 when paid
 *   GET  <base>/:id/flyers.pdf    the 4-up print file
 */
export interface OneClickRouteDeps { mintSource?: MintSource; renderPdf?: (cards: CardRow[], baseUrl?: string) => Promise<Buffer> }
interface Helpers {
  fail: (res: Response, event: string, err: unknown, message: string) => void;
  noStore: (res: Response) => void;
  adminIdOf: (req: Request) => string | null;
}
const idParam = z.object({ id: z.string().uuid() }).strict();

export function addFlyerOneClickRoutes(router: Router, base: string, d: FlyerDeps & OneClickRouteDeps, h: Helpers): void {
  const guard = [withCorrelationId, requireAdmin, requireSection('synapse_connect'), requireConnectOperator];
  router.get(`${base}/options`, ...guard, (_req: Request, res: Response) => {
    sendValidated(res, OptionsResponse, { towns: TOWNS.map((t) => t[0]), place_types: PLACE_TYPES.map(([key, label]) => ({ key, label })), max_boards: MAX_BOARDS }, 'flyer_job_options');
  });

  router.post(`${base}/one-click`, ...guard, async (req: Request, res: Response) => {
    const body = OneClickBody.safeParse(req.body);
    if (!body.success) { res.status(400).json({ error: body.error.issues[0]?.message || 'Check the job details.' }); return; }
    try {
      const out = await createOneClickJob(body.data, h.adminIdOf(req), d);
      const existing = 'existing' in out;
      h.noStore(res);
      res.status(existing ? 200 : 201);
      sendValidated(res, OneClickResponse, out, 'flyer_job_one_click');
      logConnect({ level: 'info', event: 'flyer_job_one_click', correlationId: correlationIdOf(res), outcome: 'success', context: { job_id: out.job.id, existing } });
    } catch (err) { h.fail(res, 'flyer_job_one_click_failed', err, 'The job could not be created. Click again: nothing is made twice.'); }
  });

  router.post(`${base}/:id/new-link`, ...guard, async (req: Request, res: Response) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) { res.status(400).json({ error: 'Invalid job id.' }); return; }
    try {
      const out = await newJobLink(p.data.id, d);
      if (!out) {
        const known = await d.store.getJob(p.data.id);
        res.status(known ? 409 : 404).json({ error: known ? 'This job is paid, so its link stays closed.' : 'That job does not exist.' });
        return;
      }
      h.noStore(res);
      sendValidated(res, CreateJobResponse, out, 'flyer_job_new_link');
      logConnect({ level: 'info', event: 'flyer_job_link_replaced', correlationId: correlationIdOf(res), outcome: 'success', context: { job_id: out.job.id } });
    } catch (err) { h.fail(res, 'flyer_job_new_link_failed', err, 'The new link could not be made. Try again.'); }
  });

  router.put(`${base}/:id/stops`, ...guard, async (req: Request, res: Response) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) { res.status(400).json({ error: 'Invalid job id.' }); return; }
    const body = StopsBody.safeParse(req.body);
    if (!body.success) { res.status(400).json({ error: body.error.issues[0]?.message || 'Check the stops.' }); return; }
    try {
      const out = await d.store.setStops(p.data.id, body.data.stops);
      if (out === 'no_job') { res.status(404).json({ error: 'That job does not exist.' }); return; }
      if (out === 'paid') { res.status(409).json({ error: 'This job is paid, so its stops cannot change.' }); return; }
      if (out === 'too_many') { res.status(400).json({ error: 'There are more stops than cards in this job.' }); return; }
      h.noStore(res);
      res.json({ saved: body.data.stops.length });
      logConnect({ level: 'info', event: 'flyer_job_stops_saved', correlationId: correlationIdOf(res), outcome: 'success', context: { job_id: p.data.id, stops: body.data.stops.length } });
    } catch (err) { h.fail(res, 'flyer_job_stops_failed', err, 'The stops could not be saved. Try again.'); }
  });

  router.get(`${base}/:id/flyers.pdf`, ...guard, async (req: Request, res: Response) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) { res.status(400).json({ error: 'Invalid job id.' }); return; }
    try {
      const job = await d.store.getJob(p.data.id);
      if (!job) { res.status(404).json({ error: 'That job does not exist.' }); return; }
      const pdf = await (d.renderPdf ?? renderFlyerPdf)(await d.store.cards(job.id), d.baseUrl);
      h.noStore(res);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="flyers-${job.id.slice(0, 8)}.pdf"`);
      res.send(pdf);
    } catch (err) { h.fail(res, 'flyer_job_pdf_failed', err, 'The print file could not be made. Try again.'); }
  });
}
