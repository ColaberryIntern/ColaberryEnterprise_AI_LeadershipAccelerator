import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin, requireSection } from '../../middlewares/authMiddleware';
import { requireConnectOperator } from '../../services/synapseConnect/connectAccess';
import { correlationIdOf, logConnect, withCorrelationId } from '../../services/synapseConnect/connectLog';
import {
  ContactError, attachToContact, confirmContact, editContact, findDuplicates, saveCapture, type ContactDeps, type ContactRow,
} from '../../services/synapseConnect/contactService';
import { sequelizeContactDeps } from '../../services/synapseConnect/contactStore';
import { sendValidated } from '../campusRoutes';

/**
 * Synapse Connect contacts API (SC5.4). Same guard as the sources API: requireAdmin (401/403), requireSection
 * ('synapse_connect') (403), requireConnectOperator (403). Attached inside createConnectAdminRouter, so it exists only
 * when ENABLE_SYNAPSE_CONNECT is on.
 *
 *   POST  /api/admin/connect/contacts                 save a capture (201 new, 200 the same capture_id again)
 *   GET   /api/admin/connect/contacts/:id             the contact and its possible duplicates
 *   PATCH /api/admin/connect/contacts/:id             edit fields (409 when the email is another contact's in this source)
 *   POST  /api/admin/connect/contacts/:id/attach      { existing_id }: this capture is the same person as an existing contact
 *   POST  /api/admin/connect/contacts/:id/confirm     confirm; with an email it becomes (or matches) one lead
 *
 * The private note is returned to this admin API only (it never reaches the lead, the bridge passes message '').
 */
const BASE = '/api/admin/connect/contacts';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idParam = z.object({ id: z.string().regex(UUID) }).strict();
const attachBody = z.object({ existing_id: z.string().regex(UUID) }).strict();

const n = z.string().nullable();
const ContactView = z.object({
  id: z.string(), capture_id: z.string(), method: z.string(), name: n, title: n, company: n, email: n, phone: n, website: n, city: n,
  status: z.string(), lead_id: z.number().int().nullable(), cannot_be_lead_reason: n, duplicate_of: n, private_note: n,
}).strict();
const Match = z.object({ id: z.union([z.string(), z.number()]), name: n, email: n, company: n }).strict();
const DuplicatesView = z.object({ key: z.enum(['email', 'phone', 'name_company']).nullable(), leads: z.array(Match), contacts: z.array(Match) }).strict();
const LeadView = z.union([
  z.object({ outcome: z.literal('created'), leadId: z.number() }).strict(),
  z.object({ outcome: z.literal('attached'), leadId: z.number(), matchedBy: z.enum(['email', 'phone', 'create_race']) }).strict(),
  z.object({ outcome: z.literal('refused'), reason: z.string() }).strict(),
]).nullable();
const SaveResponse = z.object({ contact: ContactView, created: z.boolean(), duplicates: DuplicatesView }).strict();
const WithDuplicates = z.object({ contact: ContactView, duplicates: DuplicatesView }).strict();
const OnlyContact = z.object({ contact: ContactView }).strict();
const ConfirmResponse = z.object({ contact: ContactView, lead: LeadView }).strict();

const adminIdOf = (req: Request): string | null => (req.admin?.sub && UUID.test(req.admin.sub) ? req.admin.sub : null);

function view(c: ContactRow) {
  return {
    id: c.id, capture_id: c.capture_id, method: c.capture_method, name: c.name, title: c.title, company: c.company, email: c.email,
    phone: c.phone, website: c.website, city: c.city, status: c.status, lead_id: c.lead_id,
    cannot_be_lead_reason: c.lead_id ? null : c.lead_refused_reason, duplicate_of: c.duplicate_of, private_note: c.private_note,
  };
}

function fail(res: Response, event: string, err: unknown): void {
  if (err instanceof ContactError) {
    res.status(err.status).json({ error: err.message, error_class: err.errorClass });
    return;
  }
  logConnect({ level: 'error', event, correlationId: correlationIdOf(res), outcome: 'failure', errorClass: (err as Error)?.name || 'UnknownError',
    context: { message: (err as Error)?.message?.slice(0, 200) } });
  res.status(500).json({ error: 'Something went wrong. Try again.' });
}

function idOf(req: Request): string {
  const r = idParam.safeParse(req.params);
  if (!r.success) throw new ContactError(404, 'NotFound', 'No such contact.');
  return r.data.id;
}

export function createConnectContactRouter(deps: ContactDeps = sequelizeContactDeps): Router {
  const router = Router();
  const guard = [withCorrelationId, requireAdmin, requireSection('synapse_connect'), requireConnectOperator];

  router.post(BASE, ...guard, async (req: Request, res: Response) => {
    try {
      const r = await saveCapture(req.body, adminIdOf(req), deps);
      res.status(r.created ? 201 : 200);
      sendValidated(res, SaveResponse, { contact: view(r.contact), created: r.created, duplicates: r.duplicates }, 'synapse_connect_contact_save');
    } catch (err) { fail(res, 'synapse_connect_contact_save_failed', err); }
  });

  router.get(`${BASE}/:id`, ...guard, async (req: Request, res: Response) => {
    try {
      const c = await deps.byId(idOf(req));
      if (!c) throw new ContactError(404, 'NotFound', 'No such contact.');
      sendValidated(res, WithDuplicates, { contact: view(c), duplicates: await findDuplicates(c, deps) }, 'synapse_connect_contact_get');
    } catch (err) { fail(res, 'synapse_connect_contact_get_failed', err); }
  });

  router.patch(`${BASE}/:id`, ...guard, async (req: Request, res: Response) => {
    try {
      const r = await editContact(idOf(req), req.body, deps);
      sendValidated(res, WithDuplicates, { contact: view(r.contact), duplicates: r.duplicates }, 'synapse_connect_contact_edit');
    } catch (err) { fail(res, 'synapse_connect_contact_edit_failed', err); }
  });

  router.post(`${BASE}/:id/attach`, ...guard, async (req: Request, res: Response) => {
    try {
      const body = attachBody.safeParse(req.body);
      if (!body.success) throw new ContactError(400, 'ValidationError', 'existing_id must be a contact id.');
      sendValidated(res, OnlyContact, { contact: view(await attachToContact(idOf(req), body.data.existing_id, deps)) }, 'synapse_connect_contact_attach');
    } catch (err) { fail(res, 'synapse_connect_contact_attach_failed', err); }
  });

  router.post(`${BASE}/:id/confirm`, ...guard, async (req: Request, res: Response) => {
    try {
      const r = await confirmContact(idOf(req), deps);
      sendValidated(res, ConfirmResponse, { contact: view(r.contact), lead: r.lead }, 'synapse_connect_contact_confirm');
    } catch (err) { fail(res, 'synapse_connect_contact_confirm_failed', err); }
  });

  return router;
}
