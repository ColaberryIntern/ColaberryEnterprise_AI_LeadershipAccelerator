import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin, requireSection } from '../../middlewares/authMiddleware';
import { buildAdmissions } from '../../services/admissionsOps/admissions/admissionsOverview';
import { buildOpenHouseRegistrants } from '../../services/admissionsOps/admissions/openHouseRegistrants';
import { SystemId } from '../../services/admissionsOps/todaySchema';
import { logFailure, sendValidated } from '../campusRoutes';

/**
 * The Admissions screen (AO6.1), under /api/admin/admissions-ops (mgmtSectionGate maps it; requireSection on the route).
 *   GET /admissions   counts with source and pull time, the lifecycle (each stage naming its system), the platform
 *                     pipeline, today's admissions exceptions, follow-ups due (last contact first), Open House, and what
 *                     is not read. Read only; the Leads and Pipeline pages are linked, never changed.
 */
const Iso = z.string().datetime({ offset: true });
const Count = z.object({ key: z.string(), label: z.string(), value: z.number().int().nonnegative(), source: SystemId, pulled_at: Iso, link: z.string().nullable() });
const Payload = z.object({
  generated_at: Iso,
  period: z.object({ label: z.string(), starts_on: z.string(), ends_on: z.string(), from_target: z.boolean() }),
  counts: z.array(Count),
  lifecycle: z.array(z.object({ stage: z.string(), system: SystemId, value: z.number().int().nonnegative().nullable(), pulled_at: Iso.nullable(), note: z.string().nullable() })),
  pipeline: z.object({ source: SystemId, pulled_at: Iso, link: z.string(), note: z.string(), stages: z.array(z.object({ stage: z.string(), label: z.string(), n: z.number().int().nonnegative() })) }),
  ghl_pipeline: z.object({ source: SystemId, pulled_at: Iso.nullable(), pipeline: z.string(), total: z.number().int().nonnegative().nullable(),
    stages: z.array(z.object({ stage: z.string(), n: z.number().int().nonnegative() })), unread: z.string().nullable() }),
  exceptions: z.array(z.object({ id: z.string(), trigger: z.string(), subject: z.string(), reason: z.string() })),
  follow_ups: z.array(z.object({ appointment_id: z.string(), lead_id: z.number().int(), name: z.string(), due_at: Iso, title: z.string().nullable(),
    last_contact: z.object({ at: Iso, channel: z.string(), gist: z.string().nullable() }).nullable(), link: z.string() })),
  open_house: z.object({ source: SystemId, pulled_at: Iso, events: z.array(z.object({ event_id: z.string(), first_registered: Iso, registered: z.number().int(), linked: z.number().int(), paid_after: z.number().int() })) }),
  not_read: z.array(z.object({ what: z.string(), why: z.string(), needs: z.string() })),
  sources: z.object({ app_colaberry: Iso.nullable() }),
});

export async function getAdmissions(_req: Request, res: Response): Promise<void> {
  try { sendValidated(res, Payload, await buildAdmissions(new Date()), 'admissions_ops_admissions'); }
  catch (err) { logFailure('admissions_ops_admissions_failed', err); res.status(500).json({ error: 'Admissions did not load.' }); }
}

/**
 *   GET /open-house/registrants   everyone registered for the current Open House (both rosters) with name, email and
 *                     phone, for staff to contact (board request a7cc9323). Real contact details, so it needs the admin
 *                     role AND the admissions_ops section, and is never cached. Read only.
 */
const Registrants = z.object({
  generated_at: Iso,
  event: z.object({ event_id: z.string(), name: z.string(), starts_at: z.string().nullable() }).nullable(),
  eventbrite_status: z.enum(['ok', 'unavailable', 'not_configured']),
  phones_status: z.enum(['ok', 'unavailable']),
  registrants: z.array(z.object({ name: z.string().nullable(), email: z.string(), phone: z.string().nullable(),
    registered_via: z.enum(['our_form', 'eventbrite', 'both']), registered_at: z.string().nullable() })),
});

export async function getOpenHouseRegistrants(_req: Request, res: Response): Promise<void> {
  res.set('Cache-Control', 'no-store');
  try { sendValidated(res, Registrants, await buildOpenHouseRegistrants(new Date()), 'admissions_ops_open_house_registrants'); }
  catch (err) { logFailure('admissions_ops_open_house_registrants_failed', err); res.status(500).json({ error: 'The registrant list did not load.' }); }
}

const router = Router();
router.get('/api/admin/admissions-ops/admissions', requireSection('admissions_ops'), getAdmissions);
router.get('/api/admin/admissions-ops/open-house/registrants', requireAdmin, requireSection('admissions_ops'), getOpenHouseRegistrants);

export default router;
