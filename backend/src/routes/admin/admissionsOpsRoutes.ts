import { Router, type Request, type Response } from 'express';
import { requireSection } from '../../middlewares/authMiddleware';
import { buildTodaySample } from '../../services/admissionsOps/todayFixture';
import { TodayPayload } from '../../services/admissionsOps/todaySchema';
import { buildManifest, ManifestResponse } from '../../services/admissionsOps/agentManifest';
import { logFailure, sendValidated } from '../campusRoutes';
import agentRoutes from './admissionsOpsAgentRoutes';
import identityRoutes from './admissionsOpsIdentityRoutes';
import systemsRoutes from './admissionsOpsSystemsRoutes';
import studentsRoutes from './admissionsOpsStudentsRoutes';
import { readSystems } from '../../services/admissionsOps/sources/freshnessService';

/**
 * Admissions & Ops Command Center admin API (AO2.1 onward). Every route sits under /api/admin/admissions-ops, which
 * mgmtSectionGate maps to 'admissions_ops'; each route also carries requireSection('admissions_ops') so the file is
 * guarded on its own (route-auth lint) and a legacy token without the section is refused.
 *
 * GET /today: the Today payload. The systems card is live (AO3.4); the rest is still the invented sample (`sample: true`), validated against the Zod
 * contract at the boundary (fail loud in development, log and continue in production). No external call is made,
 * so there is nothing to time out or retry; a builder failure is logged with its error class and returns 500.
 */
export async function getToday(_req: Request, res: Response): Promise<void> {
  try {
    const now = new Date();
    // AO3.4: the connected-systems card reads the same stored state as Setup.
    const systems = (await readSystems(now)).map(({ id, name, record_for, status, synced_at }) => ({ id, name, record_for, status, synced_at }));
    sendValidated(res, TodayPayload, buildTodaySample(now, systems), 'admissions_ops_today');
  } catch (err) {
    logFailure('admissions_ops_today_failed', err);
    res.status(500).json({ error: 'Could not load Today.' });
  }
}

/** GET /agent/manifest (AO2.2): all 16 screens and their declared actions, so an agent can plan before a screen opens. */
export function getManifest(_req: Request, res: Response): void {
  try {
    sendValidated(res, ManifestResponse, { screens: buildManifest() }, 'admissions_ops_manifest');
  } catch (err) {
    logFailure('admissions_ops_manifest_failed', err);
    res.status(500).json({ error: 'Could not load the agent manifest.' });
  }
}

const router = Router();
router.get('/api/admin/admissions-ops/today', requireSection('admissions_ops'), getToday);
router.get('/api/admin/admissions-ops/agent/manifest', requireSection('admissions_ops'), getManifest);
// AO2.3: intents, the person's decision on what was prepared, and the open-approval count (own file, own guards).
router.use(agentRoutes);
// AO3.3: identity links (resolve, the possible-duplicates queue, a person's decision).
router.use(identityRoutes);
// AO3.4: every system's freshness for Setup, and a person's Check now.
router.use(systemsRoutes);
// AO4.1: Students, universal search and saved views.
router.use(studentsRoutes);

export default router;
