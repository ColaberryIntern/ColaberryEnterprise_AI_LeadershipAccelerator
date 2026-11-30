import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { checkNow, readSystems } from '../../services/admissionsOps/sources/freshnessService';
import { IsoTime, SourceStatus, SystemId } from '../../services/admissionsOps/todaySchema';
import { logFailure, sendValidated } from '../campusRoutes';

/**
 * Connected systems (AO3.4), under /api/admin/admissions-ops (mgmtSectionGate maps it; requireSection on each route).
 *   GET  /systems         all eight systems as stored in admissions_ops_source_sync_state: what each is the record
 *                         for, how it connects, what the agent can read, last sync, status, and what a
 *                         not-connected one needs. Returns at once; a due check runs in the background.
 *   POST /systems/check   run the health check now and return the result. Read-only against every system, so the
 *                         agent may ask for it too; a check already running is joined, never doubled.
 */
const SystemFreshness = z.object({
  id: SystemId, name: z.string().min(1), record_for: z.string().min(1), connection: z.enum(['live', 'fixture']),
  connects_via: z.string().min(1), agent_reads: z.string().min(1), needed: z.string().min(1).nullable(),
  status: SourceStatus, synced_at: IsoTime.nullable(), last_checked_at: IsoTime.nullable(), error_class: z.string().nullable(),
  stale_after_min: z.number().int().positive(),
});
export const SystemsPayload = z.object({ generated_at: IsoTime, systems: z.array(SystemFreshness).length(8) });

export async function getSystems(_req: Request, res: Response): Promise<void> {
  try {
    const now = new Date();
    sendValidated(res, SystemsPayload, { generated_at: now.toISOString(), systems: await readSystems(now) }, 'admissions_ops_systems');
  } catch (err) { logFailure('admissions_ops_systems_failed', err); res.status(500).json({ error: 'Connected systems did not load. Nothing here is current until it does.' }); }
}

export async function postCheck(_req: Request, res: Response): Promise<void> {
  try {
    const systems = await checkNow();
    sendValidated(res, SystemsPayload, { generated_at: new Date().toISOString(), systems }, 'admissions_ops_systems_check');
  } catch (err) { logFailure('admissions_ops_systems_check_failed', err); res.status(500).json({ error: 'The check did not finish. The last stored state still stands.' }); }
}

const router = Router();
router.get('/api/admin/admissions-ops/systems', requireSection('admissions_ops'), getSystems);
router.post('/api/admin/admissions-ops/systems/check', requireSection('admissions_ops'), postCheck);

export default router;
