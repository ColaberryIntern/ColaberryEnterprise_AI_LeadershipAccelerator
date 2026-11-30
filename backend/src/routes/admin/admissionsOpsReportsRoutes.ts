import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { buildRun, listReports, runWithComparison } from '../../services/admissionsOps/reports/reportsOverview';
import { REPORT_IDS } from '../../services/admissionsOps/reports/reportCatalog';
import { CorruptRun } from '../../services/admissionsOps/reports/reportStore';
import { logFailure, sendValidated } from '../campusRoutes';
import { callerOf } from './admissionsOpsAgentRoutes';

/**
 * Reports (AO8.1), under /api/admin/admissions-ops (mgmtSectionGate maps it; requireSection on each route).
 *   GET  /reports                          the 13 reports with cadence, what an unconnected one needs, and the latest run
 *   POST /reports/:report/runs             build (or rebuild) a run: { cadence, period_key? }; one run per report and period;
 *                                          an approved run is never rebuilt over. A person only (the agent's buildReport is
 *                                          level 4 and not authorized on day one).
 *   GET  /reports/:report/runs/:periodKey  a run with each figure's source and the comparison with the period before
 */
const Iso = z.string().datetime({ offset: true });
const Figure = z.object({ key: z.string(), label: z.string(), value: z.number().nullable(), unit: z.enum(['count', 'usd', 'percent']), kind: z.enum(['period', 'now']),
  source: z.string().min(1), pulled_at: Iso, note: z.string().nullable() }).strict();
const Run = z.object({ id: z.string(), report: z.string(), period_key: z.string(), period_start: z.string(), period_end: z.string(), status: z.string(), figures: z.array(Figure),
  built_by: z.string(), built_at: Iso, approved_by: z.string().nullable(), approved_at: Iso.nullable() }).strict();
const Needs = z.object({ system: z.string(), what: z.string() }).strict().nullable();
const List = z.object({ reports: z.array(z.object({ id: z.string(), title: z.string(), cadences: z.array(z.string()), needs: Needs,
  latest: z.object({ period_key: z.string(), status: z.string(), built_at: Iso, approved_by: z.string().nullable() }).strict().nullable() }).strict()).length(13) }).strict();
const Built = z.object({ run: Run, created: z.boolean(), frozen: z.boolean() }).strict();
const Detail = z.object({ report: z.object({ id: z.string(), title: z.string(), needs: Needs }).strict(), run: Run,
  previous: z.object({ key: z.string(), label: z.string() }).strict(),
  comparison: z.array(z.object({ key: z.string(), label: z.string(), unit: z.string(), current: z.number().nullable(), previous: z.number().nullable(), change: z.number().nullable(), basis: z.string() }).strict()) }).strict();
const ReportP = z.object({ report: z.enum(REPORT_IDS) });
const RunP = ReportP.extend({ periodKey: z.string().regex(/^(D\d{4}-\d{2}-\d{2}|W\d{4}-\d{2}-\d{2}|M\d{4}-\d{2})$/) });
const BuildBody = z.object({ cadence: z.enum(['daily', 'weekly', 'monthly']), period_key: z.string().max(16).optional() }).strict();
const REASON: Record<string, string> = { unknown_report: 'No such report.', cadence_not_offered: 'This report is not built at that cadence.', bad_period: 'That period does not exist or does not match the cadence.' };

export async function getReports(_req: Request, res: Response): Promise<void> {
  try { sendValidated(res, List, { reports: await listReports() }, 'admissions_ops_reports'); }
  catch (err) { logFailure('admissions_ops_reports_failed', err); res.status(500).json({ error: err instanceof CorruptRun ? 'A stored report run is damaged; rebuild it.' : 'Reports did not load.' }); }
}

export async function postRun(req: Request, res: Response): Promise<void> {
  const caller = callerOf(req);
  if (caller.actor === 'agent') { res.status(403).json({ error: 'A report is built by a person (building is level 4).' }); return; }
  const p = ReportP.safeParse(req.params); const b = BuildBody.safeParse(req.body);
  if (!p.success) { res.status(404).json({ error: 'No such report.' }); return; }
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? 'Send a cadence.' }); return; }
  try {
    const r = await buildRun(p.data.report, b.data.cadence, b.data.period_key ?? null, caller.onBehalfOf, new Date());
    if (!r.ok) { res.status(400).json({ error: REASON[r.reason] }); return; }
    sendValidated(res, Built, { run: r.run, created: r.created, frozen: r.frozen }, 'admissions_ops_report_build');
  } catch (err) { logFailure('admissions_ops_report_build_failed', err); res.status(500).json({ error: 'The report was not built.' }); }
}

export async function getRun(req: Request, res: Response): Promise<void> {
  const p = RunP.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Malformed report or period.' }); return; }
  try {
    const r = await runWithComparison(p.data.report, p.data.periodKey, new Date());
    if (!r) { res.status(404).json({ error: 'No run for that report and period yet. Build it first.' }); return; }
    sendValidated(res, Detail, { report: { id: r.def.id, title: r.def.title, needs: r.def.needs }, run: r.run, previous: { key: r.previous.key, label: r.previous.label }, comparison: r.comparison }, 'admissions_ops_report_run');
  } catch (err) { logFailure('admissions_ops_report_run_failed', err); res.status(500).json({ error: err instanceof CorruptRun ? 'This run is damaged; rebuild it.' : 'The report did not load.' }); }
}

const router = Router();
const gate = requireSection('admissions_ops');
router.get('/api/admin/admissions-ops/reports', gate, getReports);
router.post('/api/admin/admissions-ops/reports/:report/runs', gate, postRun);
router.get('/api/admin/admissions-ops/reports/:report/runs/:periodKey', gate, getRun);

export default router;
