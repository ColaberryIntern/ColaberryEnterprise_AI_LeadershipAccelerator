import { Router, type Request, type Response } from 'express';
import { requireSection } from '../../middlewares/authMiddleware';
import { getTodayPayload } from '../../services/admissionsOps/today/todaySource';
import { TodayPayload } from '../../services/admissionsOps/todaySchema';
import { buildManifest, ManifestResponse } from '../../services/admissionsOps/agentManifest';
import { logFailure, sendValidated } from '../campusRoutes';
import agentRoutes from './admissionsOpsAgentRoutes';
import identityRoutes from './admissionsOpsIdentityRoutes';
import systemsRoutes from './admissionsOpsSystemsRoutes';
import studentsRoutes from './admissionsOpsStudentsRoutes';
import targetsRoutes from './admissionsOpsTargetsRoutes';
import approvalsRoutes from './admissionsOpsApprovalsRoutes';
import knowledgeRoutes from './admissionsOpsKnowledgeRoutes';
import admissionsRoutes from './admissionsOpsAdmissionsRoutes';
import academicsRoutes from './admissionsOpsAcademicsRoutes';
import paymentsRoutes from './admissionsOpsPaymentsRoutes';
import tfcRoutes from './admissionsOpsTfcRoutes';
import supportRoutes from './admissionsOpsSupportRoutes';
import communicationsRoutes from './admissionsOpsCommunicationsRoutes';
import complianceRoutes from './admissionsOpsComplianceRoutes';
import bugReportRoutes from './admissionsOpsBugReportRoutes';
import reportsRoutes from './admissionsOpsReportsRoutes';
import weeklyReportRoutes from './admissionsOpsWeeklyReportRoutes';
import briefingRoutes from './admissionsOpsBriefingRoutes';
import guideRoutes from './admissionsOpsGuideRoutes';
import workspaceRoutes from './admissionsOpsWorkspaceRoutes';

/**
 * Admissions & Ops Command Center admin API (AO2.1 onward). Every route sits under /api/admin/admissions-ops, which
 * mgmtSectionGate maps to 'admissions_ops'; each route also carries requireSection('admissions_ops') so the file is
 * guarded on its own (route-auth lint) and a legacy token without the section is refused.
 *
 * GET /today: the Today payload (AO5.2): live in production (today's alerts, the current target, the four period
 * counts, system freshness); the labelled sample elsewhere unless ADMISSIONS_OPS_TODAY_LIVE=true (today/todaySource.ts).
 * Validated against the Zod contract at the boundary (fail loud in development, log and continue in production). It
 * reads this platform's database only, so there is nothing to retry; a builder failure is logged with its class and is a 500.
 */
export async function getToday(_req: Request, res: Response): Promise<void> {
  try {
    sendValidated(res, TodayPayload, await getTodayPayload(new Date()), 'admissions_ops_today');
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
// AO5.2: enrollment targets (leadership sets them; append-only).
router.use(targetsRoutes);
// AO5.3: the Approvals queue (deciding stays in the agent routes).
router.use(approvalsRoutes);
// AO5.4: versioned knowledge and saved findings.
router.use(knowledgeRoutes);
// AO6.1: the Admissions screen.
router.use(admissionsRoutes);
// AO6.2: the Academics screen.
router.use(academicsRoutes);
// AO6.3: the Payments screen.
router.use(paymentsRoutes);
// AO6.4: the TFC audit (CSV upload snapshots).
router.use(tfcRoutes);
// AO7.1: the Support screen.
router.use(supportRoutes);
// AO7.2: Communications.
router.use(communicationsRoutes);
// AO7.3: Compliance (documents and letters for named staff only).
router.use(complianceRoutes);
// Report a problem, on every Admissions & Ops screen (Ali 2026-11-29).
router.use(bugReportRoutes);
// AO8.1: Reports and report runs.
// AO8.2: the Weekly Opportunity Report, mounted before reports so its fixed path is never read as a report id.
router.use(weeklyReportRoutes);
router.use(reportsRoutes);
// AO8.3: the morning briefing, alert thresholds and the briefing schedule.
router.use(briefingRoutes);
// AO9.1: Guide mode, the stream, Stop and the global switch.
router.use(guideRoutes);
// AO9.2: the Ask AURA workspace.
router.use(workspaceRoutes);

export default router;
