import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { sendValidated } from '../routes/campusRoutes';
import { connectLeadViewsOn } from './adminLeadFieldSourceController';
import { cardVisitsForLead, sequelizeTapStore, type TapStore } from '../services/synapseConnect/connectEvents';
import { correlationIdFrom, logConnect } from '../services/synapseConnect/connectLog';
import { leadStages, STAGE_KEYS, type Stage } from '../services/synapseConnect/connectStages';

/**
 * Admin leads: "Explored on the card" (SC8.2, R5_DESIGN_NOTE.md D3).
 * GET /api/admin/leads/:id/card-taps: every card visit linked to the lead (connect_sessions.lead_id), newest visit first,
 * each with its taps in order (at most 500 taps in all). Read only; the lead page's own guard (requireSalesOrAdmin).
 * Each visit is `confirmed: false` until the SC8.3 claim: before it, a typed email linked the visit, not a sign-in.
 * Behind ENABLE_SYNAPSE_CONNECT like the field-source view: off answers 404 and the lead page shows nothing.
 * SC9.3: also `stages`, where the contact stands (opened the card, signed up, intake n of N, demo started; connectStages.ts).
 */
const Visit = z.object({
  session_id: z.string(),
  started_at: z.string(),
  confirmed: z.boolean(),
  taps: z.array(z.object({ name: z.string(), label: z.string(), target: z.string().nullable(), at: z.string() }).strict()),
}).strict();
const StageView = z.object({ key: z.enum(STAGE_KEYS), label: z.string(), done: z.boolean() }).strict();
const Response_ = z.object({ visits: z.array(Visit), stages: z.array(StageView) }).strict();
const idParam = z.coerce.number().int().positive();

export function cardTapHandlers(store: TapStore = sequelizeTapStore, on: () => boolean = connectLeadViewsOn, stagesOf: (leadId: number) => Promise<Stage[]> = leadStages) {
  return {
    async one(req: Request, res: Response, next: NextFunction): Promise<void> {
      if (!on()) { res.status(404).json({ error: 'Not found' }); return; }
      const id = idParam.safeParse(req.params.id);
      if (!id.success) { res.status(400).json({ error: 'Invalid lead ID' }); return; }
      // NF-6 (SC8.5): one line per read, carrying the caller's X-Correlation-ID or a minted one (echoed).
      const correlationId = correlationIdFrom(req.header('x-correlation-id'));
      res.setHeader('X-Correlation-ID', correlationId);
      const started = Date.now();
      try {
        const [visits, stages] = await Promise.all([cardVisitsForLead(id.data, store), stagesOf(id.data)]);
        logConnect({ level: 'info', event: 'synapse_connect_admin_card_taps_read', correlationId, outcome: 'success', durationMs: Date.now() - started, context: { lead_id: id.data, visits: visits.length } });
        sendValidated(res, Response_, { visits, stages }, 'admin_lead_card_taps');
      } catch (err) {
        logConnect({ level: 'error', event: 'synapse_connect_admin_card_taps_failed', correlationId, outcome: 'failure', durationMs: Date.now() - started, errorClass: (err as Error)?.name || 'UnknownError', context: { lead_id: id.data } });
        next(err);
      }
    },
  };
}

export const handleAdminGetLeadCardTaps = cardTapHandlers().one;
