import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { sequelizeProgramStore, type ProgramView } from '../services/brandContent/programStore';
import { mintProfileLink, TrackedLinkError, type MintedLink } from '../services/brandContent/trackedLinks';
import { listBrandLeads, type LeadContentView } from '../services/brandContent/contentAttribution';
import { HEARD_FROM } from '../services/brandContent/contentTouches';
import type { QueueAccess } from './brandContentQueueRouter';
import { logFailure, sendValidated } from './campusRoutes';

/**
 * The brand's profile link (BE7.1, BCE-25): the one tracked link Ali puts in his LinkedIn profile's featured section.
 *
 *   POST <base>/profile?brandId=  {}  -> { url, destination, clicks }
 *
 *   GET  <brand-content>/leads?brandId=&limit=  -> { leads: [{ lead_id, name, email, tracked: { label, first, last }, self_reported }] } (BE7.2)
 *
 * A POST because the first call makes the link; every later call returns the same one (idempotent by its derived id).
 * Same approver rule as the queue. 400 bad brandId, 401 no sign-in, 403 not the approver, 404 no program, 409 the
 * landing address is not on a registered brand domain, 500 logged with nothing leaked.
 */

const Query = z.object({ brandId: z.string().uuid() }).strict();
const Out = z.object({ url: z.string(), destination: z.string(), clicks: z.number().int().nonnegative() }).strict();

const LeadsQuery = z.object({ brandId: z.string().uuid(), limit: z.coerce.number().int().min(1).max(500).default(100) }).strict();
const Item = z.object({ content_item_id: z.string().nullable(), title: z.string(), kind: z.string(), at: z.string() }).strict().nullable();
const LeadsOut = z.object({ leads: z.array(z.object({
  lead_id: z.number().int(), name: z.string(), email: z.string(), created_at: z.string(),
  tracked: z.object({ source: z.enum(['content', 'profile', 'direct_or_unknown']), label: z.string(), first: Item, last: Item }).strict(),
  self_reported: z.object({ answer: z.enum(HEARD_FROM), form: z.string().nullable(), at: z.string() }).strict().nullable(),
}).strict()) }).strict();

export interface LinksDeps {
  leads?: (brandId: string, limit: number) => Promise<LeadContentView[]>;
  programFor?: (brandId: string) => Promise<ProgramView | null>;
  mint?: (p: { tenantId: string; brandId: string }) => Promise<MintedLink>;
}

export function makeLinksRouter(base: string, guard: RequestHandler, access: QueueAccess, deps: LinksDeps = {}): Router {
  const router = Router();
  const programFor = deps.programFor ?? ((b: string) => sequelizeProgramStore.getByBrand(b));
  const leads = deps.leads ?? listBrandLeads;
  const leadsBase = base.replace(/\/links$/, '/leads');
  const mint = deps.mint ?? ((p) => mintProfileLink(p));

  router.post(`${base}/profile`, guard, async (req, res) => {
    try {
      const q = Query.safeParse(req.query);
      if (!q.success) { res.status(400).json({ error: 'brandId must be a UUID' }); return; }
      const program = await programFor(q.data.brandId);
      if (!program) { res.status(404).json({ error: 'This brand has no content program', error_class: 'NoProgram' }); return; }
      if (!(await access.actorFor(req, program))) { res.status(403).json({ error: 'Only the approver of this brand can use its links' }); return; }
      const link = await mint({ tenantId: program.tenant_id, brandId: program.brand_id });
      sendValidated(res, Out, { url: link.url, destination: link.destination, clicks: link.clicks }, 'brand_links_profile');
    } catch (err) {
      if (err instanceof TrackedLinkError) { res.status(409).json({ error: err.message, error_class: err.name }); return; }
      logFailure('brand_links_profile_failed', err);
      if (!res.headersSent) res.status(500).json({ error: 'Could not get the profile link. Try again.' });
    }
  });
  // BE7.2: who came, and through which post or video first and last.
  router.get(leadsBase, guard, async (req, res) => {
    try {
      const q = LeadsQuery.safeParse(req.query);
      if (!q.success) { res.status(400).json({ error: 'brandId must be a UUID and limit 1 to 500' }); return; }
      const program = await programFor(q.data.brandId);
      if (!program) { res.status(404).json({ error: 'This brand has no content program', error_class: 'NoProgram' }); return; }
      if (!(await access.actorFor(req, program))) { res.status(403).json({ error: 'Only the approver of this brand can see its leads' }); return; }
      sendValidated(res, LeadsOut, { leads: await leads(program.brand_id, q.data.limit) }, 'brand_leads');
    } catch (err) {
      logFailure('brand_leads_failed', err);
      if (!res.headersSent) res.status(500).json({ error: 'Could not load the leads. Try again.' });
    }
  });
  return router;
}
