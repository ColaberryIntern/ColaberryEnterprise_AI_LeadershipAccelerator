import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import Lead from '../models/Lead';
import { sendValidated } from '../routes/campusRoutes';
import {
  fieldSourceForLead, listFieldSourceOptions, type FieldSourceReader, sequelizeFieldSourceReader,
} from '../services/synapseConnect/leadFieldSource';

/**
 * Admin leads: where Ali met a lead (SC2.3). Kept out of adminLeadController.ts, which is over the size ceiling.
 * GET /api/admin/leads/field-sources: the options for the leads list's "Where Ali met them" filter.
 * GET /api/admin/leads/:id/field-source: the source name, kind, date and arrival for one lead, or null.
 * Both are read only and use the leads list's own guard (requireSalesOrAdmin, routes/admin/leadRoutes.ts).
 */
const Option = z.object({ slug: z.string(), name: z.string(), kind: z.string(), starts_on: z.string().nullable() }).strict();
const OptionsResponse = z.object({ field_sources: z.array(Option) }).strict();
const OneResponse = z.object({
  field_source: Option.extend({ arrival: z.string(), known: z.boolean() }).strict().nullable(),
}).strict();
const idParam = z.coerce.number().int().positive();

export function fieldSourceHandlers(reader: FieldSourceReader = sequelizeFieldSourceReader, findLead = (id: number) => Lead.findByPk(id, { attributes: ['id', 'source', 'utm_campaign', 'form_type'] })) {
  return {
    async list(_req: Request, res: Response, next: NextFunction): Promise<void> {
      try {
        sendValidated(res, OptionsResponse, { field_sources: await listFieldSourceOptions(reader) }, 'admin_lead_field_sources');
      } catch (err) { next(err); }
    },
    async one(req: Request, res: Response, next: NextFunction): Promise<void> {
      const id = idParam.safeParse(req.params.id);
      if (!id.success) { res.status(400).json({ error: 'Invalid lead ID' }); return; }
      try {
        const lead = await findLead(id.data);
        if (!lead) { res.status(404).json({ error: 'Lead not found' }); return; }
        const plain = (lead as unknown as { get?: (o: { plain: true }) => Record<string, string | null> }).get?.({ plain: true }) ?? (lead as unknown as Record<string, string | null>);
        sendValidated(res, OneResponse, { field_source: await fieldSourceForLead(plain, reader) }, 'admin_lead_field_source');
      } catch (err) { next(err); }
    },
  };
}

const defaults = fieldSourceHandlers();
export const handleAdminListFieldSources = defaults.list;
export const handleAdminGetLeadFieldSource = defaults.one;
