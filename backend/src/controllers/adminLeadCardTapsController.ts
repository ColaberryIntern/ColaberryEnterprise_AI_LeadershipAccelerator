import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { sendValidated } from '../routes/campusRoutes';
import { connectLeadViewsOn } from './adminLeadFieldSourceController';
import { cardVisitsForLead, sequelizeTapStore, type TapStore } from '../services/synapseConnect/connectEvents';

/**
 * Admin leads: "Explored on the card" (SC8.2, R5_DESIGN_NOTE.md D3).
 * GET /api/admin/leads/:id/card-taps: every card visit linked to the lead (connect_sessions.lead_id), newest visit first,
 * each with its taps in order (at most 500 taps in all). Read only; the lead page's own guard (requireSalesOrAdmin).
 * Each visit is `confirmed: false` until the SC8.3 claim: before it, a typed email linked the visit, not a sign-in.
 * Behind ENABLE_SYNAPSE_CONNECT like the field-source view: off answers 404 and the lead page shows nothing.
 */
const Visit = z.object({
  session_id: z.string(),
  started_at: z.string(),
  confirmed: z.boolean(),
  taps: z.array(z.object({ name: z.string(), label: z.string(), target: z.string().nullable(), at: z.string() }).strict()),
}).strict();
const Response_ = z.object({ visits: z.array(Visit) }).strict();
const idParam = z.coerce.number().int().positive();

export function cardTapHandlers(store: TapStore = sequelizeTapStore, on: () => boolean = connectLeadViewsOn) {
  return {
    async one(req: Request, res: Response, next: NextFunction): Promise<void> {
      if (!on()) { res.status(404).json({ error: 'Not found' }); return; }
      const id = idParam.safeParse(req.params.id);
      if (!id.success) { res.status(400).json({ error: 'Invalid lead ID' }); return; }
      try {
        sendValidated(res, Response_, { visits: await cardVisitsForLead(id.data, store) }, 'admin_lead_card_taps');
      } catch (err) { next(err); }
    },
  };
}

export const handleAdminGetLeadCardTaps = cardTapHandlers().one;
